# Tasks

## 1. Schema e dati di riferimento

- [x] 1.1 Creare `app/migrations/012_add_spese_casa_import.sql` che aggiunge il seed delle modalità di pagamento mancanti (bonifici, carte, SEPA, saldi, ecc. rilevate da `Setup`) e crea le tabelle di staging `SpreadsheetImports` e `SpreadsheetImportRows` (hash file, righe con valori estratti e risolti, stato, riferimento ai movimenti e alle coppie di giroconto). Verifica: `npm run db:migrate` completa senza errori e lo schema contiene le nuove tabelle e i seed; riapplicazione idempotente.

## 2. Parser del workbook

- [x] 2.1 Aggiungere `app/shared/spese-casa-workbook.mjs` (e `.d.mts`) che riconosce il foglio `Log` per intestazioni, legge `Setup` (modalità di pagamento, conti, gerarchia a tre livelli) e normalizza ogni riga in uscita/entrata/giroconto con i valori cached delle formule. Verifica: unit test su un workbook sintetico che coprono riconoscimento, uscita, entrata, giroconto e riga non leggibile, eseguiti con `npm test`.
- [x] 2.2 Aggiungere test in `app/tests/` per il parser (workbook sintetico generato a runtime, senza versionare `inputs/`). Verifica: `npm test` passa.

## 3. Importazione e revisione

- [x] 3.1 Aggiungere l'endpoint di caricamento che salva il workbook in staging, rileva la reimportazione tramite hash e risolve conto/categoria/modalità di pagamento, marcando le righe non risolvibili come da verificare. Verifica: smoke test che carica un workbook sintetico, verifica l'anteprima e il rifiuto di un workbook non riconosciuto.
- [x] 3.2 Aggiungere la pagina di revisione (`src/pages/...`) con correzione, esclusione e conferma, mostrando le righe di giroconto come coppie. Verifica: la pagina espone le righe e i selettori attesi e i valori vengono inviati con il form.
- [x] 3.3 Implementare la conferma in transazione: creazione movimenti, ripartizione a importo pieno sulla foglia, collegamento giroconti, creazione dei conti mancanti, marcatura righe e rilevamento duplicati. Verifica: smoke test che conferma i quattro casi (solo uscita, solo entrata, giroconto, riga esclusa) e verifica movimenti, ripartizioni e giroconti risultanti.

## 4. Verifica integrata

- [x] 4.1 Eseguire una verifica end-to-end in Docker: migrazione pulita, caricamento di un workbook sintetico, revisione e conferma, controllo di movimenti/ripartizioni/giroconti e persistenza dopo il riavvio dei contenitori. Verifica: dati presenti e coerenti dopo il riavvio.

## Workflow follow-up

- Archiviare la change dopo il superamento dei requisiti di revisione del progetto.
- Verificare l'esito dell'archiviazione.
