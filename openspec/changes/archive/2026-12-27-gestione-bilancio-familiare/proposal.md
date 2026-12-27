# Proposal

## Why

La famiglia usa conti diversi per spese comuni, attività professionale e spese di Daniele, ma non dispone di un modo coerente per classificare i movimenti, distinguere a chi appartengono entrate e spese e riconciliare gli anticipi. Un'applicazione domestica basata sugli estratti conto permetterà di ricostruire il bilancio familiare e professionale mantenendo tracciabili le rettifiche e i rimborsi.

## What Changes

- Introdurre un registro finanziario per i conti ING Direct cointestato, Fineco intestato all'utente e IsyBank intestato a Daniele, con movimenti, entrate, categorie e attribuzione alle persone o agli ambiti familiari/professionali.
- Permettere di suddividere un movimento in quote di importo per più categorie e di registrare i giroconti senza considerarli entrate o spese.
- Tracciare le spese anticipate per ciascuna nonna come importi da recuperare e abbinare ai relativi bonifici di rimborso, anche parziali.
- Importare gli estratti trimestrali PDF ING Direct e Fineco già disponibili, e consentire la riconciliazione di dati da file Excel con i movimenti bancari. IsyBank sarà registrabile fin dall'inizio; i suoi estratti potranno essere importati quando saranno disponibili.
- Rendere l'applicazione accessibile nella rete domestica tramite Docker, con accesso tramite nome utente e password e persistenza su SQL Server.

## Capabilities

### New Capabilities
- `family-finance-ledger`: Gestione di conti, persone, entrate e spese, categorie e movimenti ripartiti, giroconti e anticipi/rimborsi delle nonne.
- `statement-import`: Importazione controllata degli estratti bancari e riconciliazione di dati da Excel, preservando la possibilità di verificare e correggere i movimenti importati.
- `household-access`: Accesso autenticato all'applicazione familiare.

### Modified Capabilities

Nessuna: il progetto non contiene specifiche di capability esistenti.

## Impact

Il repository non contiene ancora codice applicativo: la modifica introduce l'applicazione, l'interfaccia web, il modello dati e i flussi di importazione. Il design dovrà definire lo stack web leggero (Astro come candidato), la persistenza SQL Server, l'esecuzione Docker e la protezione dell'accesso in rete domestica. I PDF presenti sono campioni ING Direct e Fineco; il formato di estrazione dei loro movimenti dovrà essere verificato durante l'implementazione. Gli estratti IsyBank non sono ancora disponibili.
