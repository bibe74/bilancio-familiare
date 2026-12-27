# Tasks

## 1. Migrazione dello schema

- [x] 1.1 Creare `app/migrations/011_add_nested_categories_and_payment_methods.sql` che aggiunge `ParentCategoryId` (FK auto-riferita + `CHECK ParentCategoryId <> CategoryId`) a `Categories`, sostituisce `UQ_Categories_Name_Direction` con `UQ_Categories_Parent_Name_Direction`, crea `PaymentMethods` con seed (PayPal, Saldo PayPal, Satispay, Saldo Satispay, Saldo Amazon, Contanti), aggiunge `PaymentMethodId` a `Movements` e `CategoryId`/`PaymentMethodId` a `StatementImportRows`. Verifica: `npm run db:migrate` in ambiente Docker completa senza errori e lo schema risultante contiene colonne, tabella e vincoli attesi; la riapplicazione è idempotente.

## 2. Categorie annidate

- [x] 2.1 Estendere `src/pages/api/categories.ts` per accettare `parentCategoryId` opzionale su creazione e spostamento, validando che il padre sia attivo, della stessa direzione e non crei cicli; nella rinomina copiare `ParentCategoryId` sulla nuova categoria. Verifica: unit test che creano una sottocategoria, spostano una categoria e rifiutano direzione incoerente, auto-paternità e ciclo, eseguiti con `npm test`.
- [x] 2.2 Aggiornare `src/pages/categories.astro` con selettore del padre (filtrato per direzione), visualizzazione ad albero con indentazione e azione per cambiare padre. Verifica: creando una sottocategoria e spostandola, la pagina riflette la gerarchia corretta e non altera le classificazioni già assegnate.
- [x] 2.3 Aggiornare il selettore categorie in `src/pages/index.astro` (modulo allocazioni) per mostrare la gerarchia indentata. Verifica: le categorie figlie compaiono indentate e sono selezionabili per la direzione del movimento.
- [x] 2.4 Aggiungere test di dominio per nidificazione, unicità tra sorelle e rinomina con padre in `tests/`. Verifica: `npm test` passa.

## 3. Modalità di pagamento

- [x] 3.1 Estendere `src/pages/api/movements/index.ts` per accettare `paymentMethodId` opzionale e salvarlo sul movimento, e aggiungere il selettore al modulo di creazione in `src/pages/index.astro`. Verifica: creando un movimento con e senza modalità di pagamento, il valore persiste e compare nell'elenco movimenti.
- [x] 3.2 Verificare che il seed delle sei modalità sia presente e che il campo resti opzionale (movimento senza metodo valido). Verifica: test/verifica su database che il seed esista e che un movimento senza `PaymentMethodId` sia registrabile.

## 4. Importazione con categoria e modalità di pagamento

- [x] 4.1 Aggiornare `src/pages/imports/[statementImportId].astro` aggiungendo per riga i selettori opzionali di categoria (filtrata per direzione, gerarchica) e di modalità di pagamento. Verifica: il modulo di revisione espone i selettori e i valori vengono inviati con il form.
- [x] 4.2 Estendere `src/pages/api/statement-imports/[statementImportId].ts` per validare categoria attiva e coerente con la direzione e modalità di pagamento valida; alla conferma copiare `PaymentMethodId` sul movimento e creare, se c'è categoria, una `MovementAllocations` a importo pieno con scope Familiare e membro nullo. Verifica: smoke test di importazione con categoria+metodo, solo categoria, solo metodo e nessuno dei due; i movimenti risultano correttamente allocati/etichettati.

## 5. Verifica integrata

- [x] 5.1 Eseguire una verifica end-to-end in Docker: migrazione pulita, creazione di una sottocategoria, registrazione manuale con modalità di pagamento, importazione con categoria e modalità di pagamento, controllo dell'allocazione a importo pieno con scope Familiare e persistenza dei dati dopo il riavvio dei contenitori.

## Workflow follow-up

- Archiviare la change dopo il superamento dei requisiti di revisione del progetto.
- Verificare l'esito dell'archiviazione.
