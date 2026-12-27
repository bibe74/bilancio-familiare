# Design

## Context

Vedi `proposal.md` per motivazione e `specs/` per i requisiti. Oggi `dbo.Accounts` e `dbo.AccountHolders` esistono solo tramite seed e import; `dbo.PaymentMethods` è un elenco seed senza legame con i conti; `dbo.InternalTransfers` è validato dal trigger `TR_InternalTransfers_ValidateMovements`, che richiede conti diversi e stessa valuta. Le pagine sono Astro server-rendered con form POST verso endpoint in `src/pages/api`, protetti da `isSameOriginRequest` e con gestione transazionale `SERIALIZABLE` per le operazioni multi-riga (vedi `api/categories.ts`).

## Goals / Non-Goals

**Goals:**

- Gestione web completa di conti (inclusi intestatari, valuta e saldo iniziale) e modalità di pagamento (incluso conto di riferimento), seguendo i pattern esistenti di pagine e API.
- Rendere esplicita e verificabile la regola dei giroconti tra modalità dello stesso conto, sia nel registro sia nell'import Spese casa.
- Preservare i dati esistenti: nessuna modalità o conto viene cancellato o ricollegato automaticamente; i dati storici restano validi.

**Non-Goals:**

- Calcolo o visualizzazione di saldi correnti dei conti, riconciliazione bancaria o conversione tra valute.
- Modifica in blocco dei movimenti storici quando cambia il conto di riferimento di una modalità.
- Rinomina versionata delle modalità di pagamento (a differenza delle categorie).

## Decisions

### Conto di riferimento nullable solo per i dati storici

`dbo.PaymentMethods.AccountId` è una FK nullable verso `dbo.Accounts`; la migrazione non assegna conti automaticamente. L'API `/api/payment-methods` richiede un conto attivo per `create` e `update`; le modalità esistenti senza conto restano selezionabili nei movimenti finché non vengono modificate. La pagina modalità evidenzia "Senza conto di riferimento". Alternativa scartata: backfill automatico dal foglio Setup, perché avrebbe attribuito conti non verificati (es. PayPal, Contanti) senza conferma dell'utente.

### Saldo iniziale e valuta dei conti

La migrazione aggiunge `dbo.Accounts.OpeningBalance decimal(19,2) NOT NULL DEFAULT 0` (ammesso negativo). Il saldo iniziale è informativo e non entra nei totali di cassa esistenti, che restano basati sui movimenti. La valuta è modificabile solo se il conto non ha movimenti, perché cambiarla invaliderebbe i controlli di valuta dei giroconti e gli import EUR. La modifica di nome/banca/saldo resta sempre possibile.

### Intestatari gestiti atomicamente

L'API `/api/accounts` riceve gli ID dei membri selezionati e l'eventuale intestatario principale; valida almeno un intestatario e che il principale sia tra essi, poi in transazione sostituisce le righe `AccountHolders`. Il conto è archiviato con `IsActive = 0`, mai cancellato. I conti creati dall'import senza intestatari restano modificabili dalla pagina.

### Regola unica per i giroconti, condivisa tra UI, API e DB

Un giroconto è valido se:

1. direzioni opposte (`Expense`/`Income`);
2. conti diversi: stessa valuta (regola attuale); oppure
3. stesso conto: entrambi i movimenti hanno `PaymentMethodId` valorizzato, le due modalità sono diverse e ciascuna ha `AccountId` uguale al conto comune.

La regola è implementata in un modulo puro condiviso (usato da pagina Movimenti per i candidati e da `api/transfers`), oltre che nei trigger SQL. Il trigger `TR_InternalTransfers_ValidateMovements` viene sostituito con la nuova condizione; un nuovo trigger su `dbo.PaymentMethods` impedisce di cambiare `AccountId` se invaliderebbe un giroconto già collegato sullo stesso conto. In `api/payment-methods` il controllo restituisce un errore leggibile prima del trigger; il trigger resta la garanzia finale.

### Coerenza movimento ↔ modalità

In `api/movements`, se la modalità selezionata ha un conto di riferimento, il conto del movimento deve coincidere; altrimenti si risponde 400. Nel form Movimenti il selettore mostra solo modalità attive il cui conto di riferimento è attivo o assente e, tramite filtro client-side, evidenzia/limita quelle compatibili con il conto scelto. I movimenti esistenti non vengono modificati retroattivamente se si cambia il conto di riferimento di una modalità; per questo il cambio conto è consentito ma segnalato nella UI.

### Import Spese casa allineato al riferimento delle modalità

In upload (`api/spreadsheet-imports/index.ts`), per ogni lato con modalità riconosciuta e `AccountId` impostato si usa quel conto (verificandone attivo e EUR); altrimenti si ricade sul nome conto del foglio `Setup`. Il nome conto effettivo viene salvato nella riga di staging. Per i giroconti sullo stesso conto la riga resta `Pending` solo se le due modalità sono risolte, diverse e entrambe riferite a quel conto; altrimenti `NeedsReview` con messaggio esplicito. Alla conferma le stesse condizioni sono riverificate e, se non più valide, la conferma viene rifiutata (409) invece di creare movimenti incoerenti.

### UI e API coerenti con il resto dell'app

Nuove pagine `/accounts` e `/payment-methods` con form server-rendered e azioni POST (`create`, `update`, `activate`, `deactivate`), stessi controlli di sicurezza e messaggi di successo via query string delle pagine esistenti. La navigazione principale viene aggiornata in tutte le pagine. Le modifiche sugli intestatari e sul conto di riferimento usano transazioni `SERIALIZABLE` con `UPDLOCK/HOLDLOCK` come `api/categories.ts`; le violazioni di unicità rispondono 409.

## Risks / Trade-offs

- [Modalità seed senza conto non possono partecipare a giroconti sullo stesso conto] → la pagina Modalità le evidenzia e l'API richiede un conto alla prima modifica; fino ad allora i movimenti restano validi.
- [Cambio del conto di riferimento con movimenti storici su conti diversi] → ammesso per non bloccare la riorganizzazione; i movimenti passati restano dove sono e i nuovi vengono validati. I giroconti esistenti sullo stesso conto sono protetti dal trigger.
- [Saldo iniziale frainteso come totale di cassa] → etichetta esplicita nella UI e nella documentazione.
- [Rinomina modalità visibile sui movimenti storici] → comportamento documentato; se in futuro servirà lo storico del nome si adotterà la versionata delle categorie.
- [Modifica concorrente di conto di riferimento e collegamento giroconto] → transazioni `SERIALIZABLE` più trigger DB come ultima barriera.

## Migration Plan

1. Backup del database secondo il README.
2. Nuova migrazione `app/migrations/013_add_account_details_and_payment_method_accounts.sql`: aggiunge `OpeningBalance` (default 0), `AccountId` nullable con FK e indice, sostituisce il trigger di validazione dei giroconti e aggiunge il trigger di protezione su `PaymentMethods`.
3. Avvio con `docker compose up --build -d` (migrazioni all'avvio). Assegnare i conti di riferimento dalla pagina Modalità.
4. Rollback: ripristino del backup precedente alla migrazione. La migrazione è additiva salvo la sostituzione di un trigger; i dati esistenti non vengono cancellati.
