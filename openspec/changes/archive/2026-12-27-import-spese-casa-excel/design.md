# Design

## Context

Vedi `proposal.md` per la motivazione. L'app ha già un parser generico di riconciliazione Excel (`shared/excel-reconciliation.mjs`) che confronta righe con movimenti bancari esistenti, ma non sa importare un registro di spese autonomo. Questo design definisce l'importazione del formato "Spese casa".

### Struttura del file (rilevata da `inputs/Spese casa 2026.xlsx`)

Il workbook contiene sei fogli:

- **`Setup`** — tre tabelle di riferimento affiancate (riga 1 = intestazioni, righe successive = righe dati):
  1. `AccountID` → `AccountName` (colonne 1–2): Amazon, Bitcoin, Contanti, Fineco, ING Direct, Intesa SanPaolo, Poste Italiane.
  2. `PaymentModeID` → `PaymentMode` → `AccountID` → `AccountName` (colonne 4–7): ogni modalità di pagamento indica a quale conto appartiene (es. `CDA` "Carta di debito ING Alberto" → `ING`).
  3. `Subcategory` → `Category` → `MacroCategory` (colonne 9–11): gerarchia di categorie a tre livelli (13 macrocategorie, 44 categorie, 74 sottocategorie).
- **`Log`** — il registro transazionale (1382 righe dati). Intestazioni: `Date`, `ValueDate`, `Description`, `Amount`, `ExpensePaymentModeID`, `ExpensePaymentMode`, `IncomePaymentModeID`, `IncomePaymentMode`, `Subcategory`, `Category`, `MacroCategory`, `ExpenseAmount`, `IncomeAmount`, `Mese`, `Saldo`. Molte celle sono formule; il valore utile è il risultato memorizzato (cached), leggibile via `cell.text` o `formula.result`.
- **`Entrate`**, **`Uscite`**, **`Saldo`** — tabelle pivot derivate dal `Log` (non sono dati sorgente).
- **`1729`** — registro separato della società di consulenza (fuori ambito).

Classificazione delle righe del `Log` (su 1382 righe): 1171 solo uscita, 161 solo entrata, 50 con entrambi gli importi valorizzati (giroconti, sempre con macrocategoria "Giroconto"). Le modalità di pagamento usate sono 23.

## Goals / Non-Goals

**Goals:**
- Importare le righe del `Log` come movimenti classificati, riutilizzando l'anteprima/confirmazione esistente.
- Risolvere conto, categoria e modalità di pagamento dalle tabelle di `Setup`, creando i riferimenti mancanti senza richiedere interventi manuali per riga.

**Non-Goals:**
- Importare i fogli pivot (`Entrate`, `Uscite`, `Saldo`) o il foglio `1729`.
- Importare il saldo progressivo `Saldo` (derivato, ricalcolabile).
- Gestione UI delle modalità di pagamento e dei conti nuovi (restano dati di riferimento, come per la change precedente).

## Decisions

### Parser dedicato

- Nuovo modulo `shared/spese-casa-workbook.mjs` (con `.d.mts`) che usa `exceljs` e legge i valori **cached** delle formule (`cell.text`, con fallback su `value.result`), come già fa `cellValue` nel parser di riconciliazione.
- Il riconoscimento richiede un foglio `Log` le cui intestazioni corrispondano per nome e posizione alle attese; un workbook senza `Log` non è importabile.
- Il risultato del parser è un elenco di righe normalizzate: `{ rowNumber, date, valueDate, description, direction, amount, paymentModeId/Name, accountId/Name, subcategory, category, macroCategory, isTransfer }`, più le tabelle di riferimento lette da `Setup`.

**Alternativa considerata:** estendere `excel-reconciliation.mjs`. Scartata: quel flusso mappa colonne generiche e confronta con movimenti esistenti, mentre qui la struttura è fissa e auto-descrittiva.

### Da riga a movimento

- `ExpenseAmount` valorizzato e `IncomeAmount` vuoto → un movimento di uscita con importo `ExpenseAmount`.
- `IncomeAmount` valorizzato e `ExpenseAmount` vuoto → un movimento di entrata.
- Entrambi valorizzati → **giroconto**: un movimento di uscita (conto della `ExpensePaymentMode`) e uno di entrata (conto della `IncomePaymentMode`), collegati tramite `InternalTransfers` alla conferma.
- Data da `Date` (fallback `ValueDate`); descrizione da `Description`; il segno/importo da `ExpenseAmount`/`IncomeAmount` (l'importo `Amount` è solo informativo).

### Conto, categoria e modalità di pagamento

- **Conto**: dalla modalità di pagamento applicabile, tramite la mappatura `PaymentMode → AccountName` in `Setup`; il nome viene normalizzato e confrontato con `dbo.Accounts`. I conti mancanti (Intesa SanPaolo, Poste Italiane, Contanti, Amazon, Bitcoin) vengono creati come `Accounts` con `BankName` derivato. Se la mappatura non risolve, la riga resta in revisione.
- **Categoria**: la gerarchia `MacroCategory > Category > Subcategory` è tradotta in categorie annidate con direzione. Poiché `dbo.Categories` è orientata per direzione, per ogni cammino usato si creano (se mancanti) i nodi nella direzione del movimento; l'importo pieno è ripartito sulla foglia `Subcategory`. Lo stesso nome può esistere nei due alberi (vincolo di unicità già scoped per direzione).
- **Modalità di pagamento**: le 23 modalità del file sono confrontate con `dbo.PaymentMethods`; quelle mancanti sono aggiunte con una migrazione di seed (bonifici, carte, SEPA, saldi, ecc.). Non si creano modalità a runtime.

### Fase di importazione e revisione

- Nuova area di staging `SpreadsheetImports` / `SpreadsheetImportRows` (analoga a `StatementImports`/`StatementImportRows` ma senza vincoli PDF), con hash del file per rilevare le reimportazioni e stato per riga (`Pending`, `NeedsReview`, `DuplicateAccepted`, `Excluded`, `Imported`).
- Nuova pagina e endpoint di importazione accanto a quella PDF, che riusano l'anteprima: l'utente corregge, esclude e conferma; le righe di giroconto sono mostrate come coppie collegate.
- Alla conferma, in transazione: creazione movimenti, ripartizione a importo pieno sulla foglia, collegamento giroconti, marcatura righe. Il rilevamento duplicati a livello di movimento riusa conto/data/tipo/importo.

**Alternativa considerata:** riusare `StatementImports` generalizzando `BankName`. Scartata: introdurrebbe vincoli incoerenti (page count, banche) in un flusso che non è un estratto bancario.

## Risks / Trade-offs

- [Le formule senza risultato cached restituiscono celle vuote] → il parser segnala la riga come non leggibile invece di importarla parzialmente.
- [I conti "Contanti", "Amazon", "Bitcoin" non sono conti bancari] → accettati come `Accounts` per fedeltà al registro; documentato nella pagina di importazione.
- [Lo stesso nome di sottocategoria può apparire sotto macro diverse] → la foglia è sempre identificata dal cammino completo, non dal solo nome.
- [Le righe di giroconto dipendono dalla corretta mappatura conto↔modalità] → se un conto non è risolvibile, la coppia resta in revisione e non viene registrata.

## Migration Plan

1. Nuova migrazione `012_...`: seed delle modalità di pagamento mancanti e creazione delle tabelle di staging `SpreadsheetImports` / `SpreadsheetImportRows`.
2. Aggiungere il parser `spese-casa-workbook.mjs` con test unitari su un workbook sintetico.
3. Aggiungere endpoint/pagina di importazione e conferma, con creazione di movimenti, ripartizioni, giroconti e conti mancanti.
4. Smoke test end-to-end con un workbook sintetico e verifica di idempotenza (hash file).

Rollback: le migrazioni sono additive (seed e nuove tabelle); un rollback rimuove le tabelle di staging e i seed aggiunti senza toccare i dati esistenti. Backup ripristinabile prima dell'applicazione, come da procedura documentata.

## Open Questions

- Se il foglio `1729` debba in futuro essere importato con una struttura analoga (registro fiscale separato): non incide su questa change e può essere deciso dopo.
