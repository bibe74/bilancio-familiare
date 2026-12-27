# Proposal

## Why

Conti e modalità di pagamento esistono solo come dati seed nel database: non c'è modo di crearli, correggerli o archiviarli dall'interfaccia web, e le modalità di pagamento non indicano il conto di riferimento. Inoltre i giroconti sono ammessi solo tra conti diversi, quindi non è possibile rappresentare il passaggio tra due modalità dello stesso conto, come da Conto corrente Arancio a Conto Arancio sull'unico conto cointestato ING Direct.

## What Changes

- Nuova pagina web **Conti** con API dedicata per creare, modificare, archiviare e riattivare i conti, gestendo nome, banca, valuta, saldo iniziale e intestatari scelti tra i membri esistenti.
- Nuova pagina web **Modalità di pagamento** con API dedicata per creare, modificare, archiviare e riattivare le modalità e per assegnare o cambiare il conto di riferimento.
- Il conto di riferimento diventa obbligatorio per le modalità create o modificate dalla web; le modalità esistenti senza conto restano utilizzabili finché non vengono assegnate. Quando una modalità ha un conto di riferimento, i nuovi movimenti che la usano devono appartenere a quel conto.
- I giroconti sono ammessi sia tra conti diversi nella stessa valuta (regola attuale) sia tra due movimenti dello stesso conto collegati a due modalità di pagamento diverse che fanno riferimento a quel conto.
- L'importazione Spese casa usa il conto di riferimento della modalità quando presente e accetta i giroconti sullo stesso conto quando le due modalità soddisfano la nuova regola.
- Nuova migrazione per saldo iniziale dei conti e conto di riferimento delle modalità, aggiornamento dei trigger di integrità dei giroconti, navigazione, documentazione e smoke test.

## Capabilities

### New Capabilities

Nessuna nuova capability.

### Modified Capabilities

- `family-finance-ledger`: gestione web di conti, intestatari e modalità di pagamento; conto di riferimento delle modalità; regola estesa dei giroconti.
- `statement-import`: attribuzione del conto tramite la modalità di pagamento e accettazione dei giroconti tra modalità dello stesso conto nel registro Spese casa.

## Impact

- Database: nuova migrazione (saldo iniziale e valuta dei conti, `AccountId` nullable su `PaymentMethods`, validazione dei giroconti e dei cambi di conto di riferimento).
- API e pagine Astro: nuovi endpoint `/api/accounts` e `/api/payment-methods`, nuove pagine `/accounts` e `/payment-methods`, aggiornamenti a Movimenti, `api/movements`, `api/transfers`, import Spese casa.
- Test: unit test sulle regole di compatibilità e smoke test end-to-end per gestione conti/modalità e giroconti sullo stesso conto.
