# Tasks

## 1. Migrazione e regole condivise

- [x] 1.1 Creare `app/migrations/013_add_account_details_and_payment_method_accounts.sql` con `Accounts.OpeningBalance`, `PaymentMethods.AccountId` nullable con FK/indice, il nuovo trigger di validazione dei giroconti (conti diversi o stesso conto con due modalità distinte riferite a quel conto) e il trigger su `PaymentMethods` che protegge i giroconti esistenti; verificare applicando le migrazioni con `docker compose up --build -d` e controllando colonne e trigger via query su `sys.columns`/`sys.triggers`.
- [x] 1.2 Creare il modulo condiviso `app/shared/payment-methods.mjs` (con `.d.mts`) per la compatibilità movimento/modalità e la validità dei giroconti, e i relativi test unitari in `app/tests/payment-methods.test.mjs`; verificare con `npm test` nella cartella `app`.

## 2. Gestione web dei conti

- [x] 2.1 Implementare `app/src/pages/api/accounts.ts` con azioni `create`, `update`, `activate`, `deactivate`: validazione nome/banca/valuta/saldo iniziale, almeno un intestatario con principale incluso, sostituzione transazionale degli intestatari, blocco cambio valuta con movimenti e gestione conflitti di nome; verificare con `npm run build` e con i casi coperti dallo smoke test 2.3.
- [x] 2.2 Creare la pagina `app/src/pages/accounts.astro` con elenco conti (valuta, saldo iniziale, intestatari, stato), form di creazione/modifica con selezione intestatari e azioni di archiviazione/riattivazione, collegandola alla navigazione; aggiungere la sezione Conti al `README.md`; verificare con `npm run build` e con lo smoke test 2.3.
- [x] 2.3 Creare `app/scripts/reference-data-smoke.mjs` per i conti (creazione con intestatari, modifica saldo, rifiuto nome duplicato e cambio valuta con movimento, archiviazione/riattivazione, pagina `/accounts` raggiungibile) e aggiungere `test:reference-data` in `app/package.json`; verificare eseguendo lo smoke test.
- [x] 2.4 Aggiornare la navigazione principale delle pagine esistenti con il link ai Conti; verificare che tutte le pagine compilate includano il link con `npm run build` e controllo del markup generato.

## 3. Gestione web delle modalità di pagamento

- [x] 3.1 Implementare `app/src/pages/api/payment-methods.ts` con azioni `create`, `update`, `activate`, `deactivate`: nome univoco, conto attivo obbligatorio per creazione e modifica, verifica transazionale che il cambio di conto non invalidi giroconti sullo stesso conto e mappatura degli errori del trigger; verificare con `npm run build` e con lo smoke test 3.3.
- [x] 3.2 Creare la pagina `app/src/pages/payment-methods.astro` con elenco modalità, conto di riferimento o indicazione "Senza conto di riferimento", form di creazione/modifica e archiviazione/riattivazione, aggiungendo il link nella navigazione; documentare la gestione nel `README.md`; verificare con `npm run build` e con lo smoke test 3.3.
- [x] 3.3 Estendere `app/scripts/reference-data-smoke.mjs` con creazione/modifica/cambio conto di riferimento/archiviazione/riattivazione delle modalità, rifiuto di modifica di una modalità legacy senza conto e pagina `/payment-methods`; verificare eseguendo `npm run test:reference-data`.

## 4. Movimenti e giroconti con conto di riferimento

- [x] 4.1 Aggiornare `app/src/pages/api/movements/index.ts` affinché rifiuti un movimento il cui conto non coincide con il conto di riferimento della modalità quando impostato, e aggiornare il form Movimenti in `app/src/pages/index.astro` per mostrare solo modalità compatibili con il conto selezionato; aggiornare il `README.md`; verificare con `npm run build` e con i casi aggiunti allo smoke test 4.3.
- [x] 4.2 Aggiornare `app/src/pages/api/transfers.ts` e il calcolo dei candidati giroconto in `app/src/pages/index.astro` usando la regola condivisa: restano validi i giroconti tra conti diversi nella stessa valuta e si aggiungono quelli sullo stesso conto con due modalità distinte riferite a quel conto; includere la modalità di pagamento nell'etichetta dell'altro movimento e aggiornare il `README.md`; verificare con `npm run build`.
- [x] 4.3 Aggiornare `app/scripts/transfer-smoke.mjs` per creare due modalità riferite allo stesso conto, collegare due movimenti sullo stesso conto con modalità diverse, rifiutare il collegamento con modalità mancante/uguale/non riferita e pulire i dati creati; verificare eseguendo `npm run test:transfers`.

## 5. Allineamento dell'import Spese casa

- [x] 5.1 Aggiornare `app/src/pages/api/spreadsheet-imports/index.ts` per usare il conto di riferimento della modalità quando presente (con controllo conto attivo/EUR e fallback al foglio `Setup`), salvare il nome conto effettivo nella riga di staging e accettare i giroconti sullo stesso conto solo con due modalità distinte entrambe riferite a quel conto; aggiornare il `README.md`; verificare con `npm run build` e con lo smoke test 5.3.
- [x] 5.2 Aggiornare `app/src/pages/api/spreadsheet-imports/[spreadsheetImportId].ts` per riverificare alla conferma il conto effettivo e la validità dei giroconti sullo stesso conto, rifiutando con 409 le righe non più valide; verificare con `npm run build` e con lo smoke test 5.3.
- [x] 5.3 Estendere `app/scripts/spreadsheet-import-smoke.mjs` con un giroconto sullo stesso conto tra due modalità riferite al conto (importabile) e un giroconto sullo stesso conto con modalità non valide (da verificare); verificare eseguendo `npm run test:spreadsheet-import`.

## 6. Verifica di integrazione

- [x] 6.1 Eseguire `npm test`, `npm run build` e gli smoke test `test:reference-data`, `test:transfers`, `test:spreadsheet-import` con i servizi Docker attivi e controllare che documentazione e navigazione siano coerenti; registrare l'esito.
