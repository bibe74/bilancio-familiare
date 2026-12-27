# Design

## Context

Il repository contiene i sei estratti trimestrali PDF ING Direct e Fineco, ma nessun codice applicativo, schema dati o campione Excel. Il testo e la struttura dei PDF non sono ancora stati verificati; gli estratti IsyBank non sono disponibili. I requisiti funzionali sono definiti in `specs/family-finance-ledger/spec.md`, `specs/statement-import/spec.md` e `specs/household-access/spec.md`.

## Goals / Non-Goals

**Goals:**
- Realizzare un'applicazione domestica semplice da avviare e mantenere tramite Docker.
- Conservare in modo relazionale e durevole i movimenti, le ripartizioni, i trasferimenti, gli anticipi e gli abbinamenti.
- Rendere verificabile ogni importazione e limitare duplicati e classificazioni accidentali.
- Proteggere credenziali e dati finanziari senza esporre l'applicazione a Internet.

**Non-Goals:**
- Sincronizzazione diretta con le banche o acquisizione automatica delle credenziali bancarie.
- OCR dei PDF scansionati, importazione IsyBank prima di avere un estratto di esempio o riconciliazione Excel senza verifica dell'utente.
- Accesso multiutente con ruoli distinti, applicazione mobile o hosting pubblico nella prima versione.
- Regole automatiche di classificazione o reportistica fiscale/professionale certificata.

## Decisions

### Applicazione web e database

- Usare Astro in modalità server con runtime Node.js, includendo nello stesso servizio le pagine web e gli endpoint applicativi. Mantenere regole di dominio e accesso ai dati in moduli separati dagli endpoint.
- Eseguire il servizio Astro e SQL Server in contenitori distinti orchestrati da Docker Compose; SQL Server resta accessibile solo sulla rete interna dei contenitori. Un volume nominato conserva i dati fra riavvii.
- Usare migrazioni SQL versionate per creare e aggiornare lo schema. L'importo monetario è conservato con precisione decimale e le ripartizioni sono validate nel servizio e nel database.

Questa soluzione mantiene leggero il front-end richiesto ed evita una seconda API separata. Un backend autonomo sarebbe preferibile solo se emergessero esigenze di integrazione o di più client non previste per l'uso domestico.

### Modello del registro

- Rappresentare membri, conti, intestatari, categorie e movimenti come entità distinte. Un movimento ha un conto e un importo; quote collegate ne descrivono categorie e attribuzioni senza duplicare il movimento bancario.
- Rappresentare un giroconto collegando i movimenti di uscita e di entrata; i riepiloghi lo escludono dai totali di reddito e spesa.
- Modellare anticipi e rimborsi con importi dovuti per ciascuna nonna e allocazioni tra rimborsi e anticipi. Ciò supporta un rimborso che copre più anticipi e consente di visualizzare il residuo.
- Trattare le categorie come configurazione modificabile dall'utente; le modifiche successive non riscrivono le classificazioni storiche.

### Importazioni e riconciliazione

- Separare gli adattatori per sorgente: un estratto bancario PDF ING Direct o Fineco è associato a un conto; un file Excel è un insieme di righe da mappare e confrontare con movimenti esistenti.
- Usare un flusso in due fasi: estrazione e anteprima modificabile, quindi conferma esplicita. Conservare per ciascun movimento importato i valori estratti originali e il riferimento all'importazione, così le correzioni rimangono tracciabili.
- Registrare impronta e metadati del file per riconoscere reimportazioni; segnalare possibili duplicati a livello di movimento usando conto, data, importo e descrizione, lasciando all'utente la decisione sui casi ambigui.
- Verificare per primi i sei PDF presenti e implementare solo l'estrazione supportata dai loro formati effettivi. Se un file non è leggibile, segnalarlo chiaramente; non simulare un'importazione riuscita. Aggiungere un adattatore IsyBank quando sarà disponibile un estratto di esempio.
- Per Excel, consentire la mappatura dei campi necessari e mostrare le corrispondenze candidate. Non inserire o collegare righe senza conferma. Il file originale non deve essere necessario per consultare i movimenti già confermati; conservare i valori di origine utili alla tracciabilità.

### Accesso e protezione dei dati

- La prima versione usa un solo account applicativo per il nucleo familiare; i membri registrati nel bilancio non sono account di accesso.
- Configurare l'account iniziale tramite variabili/segreti di deployment e conservare solo una password derivata con algoritmo di hashing appropriato. Usare sessioni revocabili e cookie `HttpOnly`, `SameSite` e `Secure` quando il traffico è servito via HTTPS.
- Non includere password o credenziali SQL nei file versionati. Limitare l'accesso di rete alla rete domestica e non pubblicare porte o servizi verso Internet; per usare l'app su una LAN con traffico non fidato, terminare TLS tramite un proxy locale.
- Validare gli input e usare query parametrizzate. Rendere disponibili istruzioni di backup e ripristino del volume SQL prima di modifiche allo schema o importazioni iniziali.

La scelta di un solo account riflette l'uso personale indicato; l'eventuale accesso separato per Chiara o Daniele richiederebbe requisiti di identità e autorizzazione aggiuntivi.

## Risks / Trade-offs

- [I PDF possono contenere testo non estraibile o cambiare struttura] → Verificare i campioni reali prima di implementare i parser; mostrare gli errori e consentire un flusso alternativo tramite dati Excel o correzione manuale, senza registrazioni parziali non confermate.
- [Il rilevamento dei duplicati può segnalare movimenti legittimi simili] → Trattare la corrispondenza come suggerimento e richiedere una decisione esplicita per i potenziali duplicati.
- [Una distribuzione domestica può esporre dati o credenziali se la rete è configurata male] → Limitare le porte alla LAN, non pubblicare il database, proteggere i segreti e documentare HTTPS e backup.
- [Una singola utenza non separa le azioni dei membri] → Accettare questa limitazione nella prima versione e non presentare i membri del bilancio come account autenticati.

## Migration Plan

1. Aggiungere il servizio Astro, SQL Server, Docker Compose e le migrazioni iniziali; creare la configurazione iniziale di accesso senza inserire segreti nel repository.
2. Implementare il registro e verificare categorie, quote, giroconti e rimborsi con dati di prova.
3. Analizzare i sei PDF, sviluppare e testare gli adattatori supportati, quindi importare i movimenti solo dopo revisione e conferma dell'utente.
4. Aggiungere la riconciliazione Excel e la configurazione di backup/ripristino; integrare IsyBank quando ne sarà disponibile un estratto.

Non è prevista una migrazione da un sistema applicativo esistente. Prima di ogni aggiornamento dello schema o importazione iniziale, eseguire un backup ripristinabile del database; in caso di errore, ripristinare il backup e ripetere l'operazione dopo aver corretto il problema.
