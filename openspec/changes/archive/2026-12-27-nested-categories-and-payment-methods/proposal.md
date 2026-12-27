# Proposal

## Why

Oggi le categorie sono un elenco piatto e i movimenti importati vengono registrati senza categoria né indicazione del metodo di pagamento: l'utente deve riclassificarli uno a uno in un secondo momento e non può distinguere i pagamenti effettuati con strumenti digitali o contanti. Introdurre categorie annidate, l'assegnazione della categoria durante l'importazione e le modalità di pagamento consente di classificare correttamente i movimenti già nella fase di revisione dell'estratto.

## What Changes

- Rendere le categorie annidabili, consentendo a una categoria di avere una categoria padre, senza alterare le classificazioni già assegnate ai movimenti storici.
- Consentire di assegnare a ogni movimento importato una categoria di appartenenza durante la revisione dell'estratto, applicandola al movimento creato alla conferma.
- Introdurre le modalità di pagamento come tabella di riferimento e un campo opzionale sul movimento, selezionabile durante l'importazione e nella gestione manuale.
- Predisporre le modalità di pagamento iniziali: PayPal, Saldo PayPal, Satispay, Saldo Satispay, Saldo Amazon, Contanti.

## Capabilities

### New Capabilities

Nessuna: le modifiche rientrano in capability esistenti.

### Modified Capabilities

- `family-finance-ledger`: le categorie diventano annidabili e i movimenti acquisiscono una modalità di pagamento opzionale.
- `statement-import`: ogni movimento importato può ricevere una categoria e una modalità di pagamento durante la revisione.

## Impact

- Schema SQL Server: nuove colonne su `Categories` (riferimento al padre), nuova tabella `PaymentMethods`, colonna opzionale `PaymentMethodId` su `Movements`, colonne opzionali su `StatementImportRows` per categoria e modalità di pagamento da applicare alla conferma.
- Interfaccia: pagina categorie con selezione del padre; revisione estratto con selettori di categoria e modalità di pagamento per riga; gestione movimenti con selezione della modalità di pagamento.
- API: endpoint categorie estesi per il padre; flusso di conferma importazione esteso per applicare categoria e modalità di pagamento; endpoint movimenti esteso per la modalità di pagamento.
