# Design

## Context

L'applicazione è un'app Astro server-side con persistenza su SQL Server e migrazioni SQL versionate (`app/migrations/001`–`010`). La motivazione del cambiamento è in `proposal.md`.

Stato attuale rilevante:

- `dbo.Categories` è un elenco piatto: `CategoryId`, `Name`, `Direction` (`Income`/`Expense`), `IsActive`, con vincolo univoco `UQ_Categories_Name_Direction (Name, Direction)`. La rinomina crea una nuova categoria e disattiva la vecchia per preservare le classificazioni storiche.
- `dbo.Movements` non ha alcun campo relativo al metodo di pagamento. I movimenti vengono creati sia dall'importazione sia dalla registrazione manuale (`POST /api/movements`).
- `dbo.StatementImportRows` conserva i valori estratti e confermati di ciascuna riga ma non ha categoria né metodo di pagamento. Alla conferma, `POST /api/statement-imports/:id` crea i `Movements` senza allocazioni.
- La classificazione dei movimenti avviene tramite `dbo.MovementAllocations` (`CategoryId`, `MemberId` nullable, `ScopeId` non nullo, `Amount`), con trigger che impongono la coerenza di `Direction` tra movimento e categoria.

## Goals / Non-Goals

**Goals:**

- Rendere le categorie annidabili senza riscrivere le classificazioni storiche.
- Consentire di scegliere categoria e modalità di pagamento già durante la revisione dell'importazione.
- Introdurre le modalità di pagamento come riferimento riutilizzabile sui movimenti.

**Non-Goals:**

- Interfaccia di gestione (crea/rinomina/disattiva) delle modalità di pagamento: in questa modifica sono un elenco predefinito, non configurabile dall'utente.
- Modifica retroattiva della modalità di pagamento di un movimento già registrato (l'app non dispone di un editor dei campi del movimento).
- Selezione di membro o scope per riga durante l'importazione: resta una classificazione successiva sul registro.

## Decisions

### Categorie annidate

- Aggiungere `ParentCategoryId int NULL` a `dbo.Categories` con auto-riferimento (`FK_Categories_Parent_Categories`). Il valore `NULL` identifica una categoria radice.
- Sostituire `UQ_Categories_Name_Direction (Name, Direction)` con `UQ_Categories_Parent_Name_Direction (ParentCategoryId, Name, Direction)`: l'unicità del nome vale tra categorie sorelle (stesso padre, incluse le radici) e per direzione, così lo stesso nome può esistere in rami diversi.
- Imporre che padre e figlia condividano la stessa `Direction` (una sottocategoria di spesa sta sotto una categoria di spesa). La validazione avviene nell'API `POST /api/categories`.
- Impedire i cicli: `CHECK (ParentCategoryId <> CategoryId)` per l'auto-paternità diretta; per i cicli più profondi, l'API rifiuta di assegnare come padre la categoria stessa o un suo discendente, verificando l'albero prima dell'aggiornamento.

**Alternativa considerata:** un modello closure-table o adjacency list separata. Scartata perché un singolo `ParentCategoryId` basta per una gerarchia a profondità arbitraria e mantiene semplice la migrazione e le query con ricorsione CTE.

### Rinomina, archiviazione e gerarchia

- La rinomina continua a creare una nuova categoria e a disattivare la vecchia; ora copia anche `ParentCategoryId` sulla nuova categoria, preservando la posizione nella gerarchia.
- L'archiviazione (`IsActive = 0`) resta per singola categoria e non si propaga alle figlie; le categorie inattive restano visibili in grigio insieme alle figlie attive. Questo evita di nascondere o invalidare rami già usati.

### Modalità di pagamento

- Nuova tabella `dbo.PaymentMethods` (`PaymentMethodId`, `Name` univoco, `IsActive`), seminata con: PayPal, Saldo PayPal, Satispay, Saldo Satispay, Saldo Amazon, Contanti.
- `dbo.Movements.PaymentMethodId int NULL` con `FK_Movements_PaymentMethods`. Il campo resta opzionale: un movimento senza modalità di pagamento è valido (coerente con l'esistente, che non richiede classificazione al momento della creazione).
- Nessuna gestione UI delle modalità in questa modifica: l'elenco è di riferimento.

**Alternativa considerata:** un enum/varchar fisso sul movimento. Scartata perché una tabella di riferimento consente di estendere l'elenco e di applicare vincoli di integrità senza modificare lo schema per ogni nuova voce.

### Categoria e modalità di pagamento durante l'importazione

- `dbo.StatementImportRows` acquisisce `CategoryId int NULL` e `PaymentMethodId int NULL` con le relative FK.
- Nella pagina di revisione (`imports/[statementImportId].astro`) ogni riga espone un selettore di categoria (filtrato per `Direction` della riga e con visualizzazione gerarchica) e uno di modalità di pagamento, entrambi opzionali.
- Alla conferma, `POST /api/statement-imports/:id`:
  - copia `PaymentMethodId` sul nuovo `Movements`;
  - se è stata scelta una categoria, crea una `MovementAllocations` per l'intero importo con `MemberId = NULL` e scope predefinito **Familiare** (`Household`), e con la categoria scelta (già verificata attiva e coerente con la direzione).
- Lo scope predefinito **Familiare** è una scelta esplicita: l'importazione riguarda in prevalenza il conto cointestato e un movimento classificato all'importazione con scope sbagliato resta comunque correggibile dal registro; l'alternativa di dedurre lo scope dal conto è euristica e può introdurre errori silenziosi. La selezione di scope/membro per riga resta un passo manuale successivo.

**Alternativa considerata:** creare il movimento senza allocazione e limitarsi a memorizzare la categoria scelta. Scartata perché non realizzerebbe la richiesta ("il movimento importato ha la sua categoria") e costringerebbe a riclassificare comunque a posteriori.

### Registrazione manuale e visualizzazione

- `POST /api/movements` accetta un `paymentMethodId` opzionale e lo salva sul movimento.
- Il modulo di creazione movimento in `index.astro` espone il selettore della modalità di pagamento; l'elenco dei movimenti mostra la modalità assegnata accanto agli altri dati.

## Risks / Trade-offs

- [La gerarchia può produrre duplicati di nome tra rami diversi e confondere l'utente] → Mostrare sempre il percorso completo (o l'indentazione) nei selettori e nella pagina categorie.
- [Lo scope predefinito "Familiare" può classificare in modo impreciso movimenti professionali (Fineco)] → Mantenere lo scope correggibile dal registro e documentare il default nella pagina di revisione; il valore resta comunque più informativo dell'assenza totale di allocazione attuale.
- [La validazione dei cicli solo a livello applicativo può essere aggirata da scritture dirette sul DB] → Il vincolo `CHECK` copre l'auto-paternità; per i cicli profondi l'app è l'unico scrittore autorizzato (single-user domestico), accettabile in questa fase.
- [Rinominare una categoria con figlie crea una nuova radice orfana se non si copia il padre] → La copia di `ParentCategoryId` è parte esplicita del flusso di rinomina e va verificata con test.

## Migration Plan

1. Nuova migrazione `011_add_nested_categories_and_payment_methods.sql`:
   - `ALTER TABLE dbo.Categories ADD ParentCategoryId int NULL` + FK auto-riferita + `CHECK (ParentCategoryId <> CategoryId)`.
   - Rimozione di `UQ_Categories_Name_Direction`, aggiunta di `UQ_Categories_Parent_Name_Direction`.
   - Creazione di `dbo.PaymentMethods` e seed delle sei voci.
   - `ALTER TABLE dbo.Movements ADD PaymentMethodId int NULL` + FK.
   - `ALTER TABLE dbo.StatementImportRows ADD CategoryId int NULL, PaymentMethodId int NULL` + FK.
2. Adattare l'API categorie (padre opzionale, validazioni di direzione e cicli, rinomina con copia del padre) e la pagina categorie (selettore padre, visualizzazione ad albero).
3. Adattare la revisione importazione (selettori categoria/metodo per riga, conferma con allocazione e copia del metodo) e la registrazione manuale (selettore metodo).
4. Verificare con test: nidificazione, rinomina con padre, rifiuto di cicli e direzioni incoerenti, importazione con e senza categoria/metodo, allocazione a importo pieno con scope Familiare.

Rollback: la migrazione è additiva (nuove colonne nullable e nuova tabella); un rollback rimuove le colonne e la tabella, mentre le categorie e i movimenti esistenti restano invariati. Prima di applicare, eseguire un backup ripristinabile del database secondo la procedura già documentata.
