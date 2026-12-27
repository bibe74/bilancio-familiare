# Tasks

## 1. Avvio e fondamenta sicure

- [x] 1.1 Creare il progetto Astro server-side e la configurazione Docker Compose per app e SQL Server, con health check e rete interna del database; verificare l'avvio pulito e la connessione applicazione-database.
- [x] 1.2 Aggiungere migrazioni SQL versionate per membri, conti, intestatari e categorie, predisponendo i tre conti iniziali e le associazioni richieste; verificare applicazione e riapplicazione sicura delle migrazioni.
- [x] 1.3 Implementare configurazione iniziale delle credenziali, hash password e sessioni protette; verificare accesso valido, rifiuto di credenziali errate, logout, scadenza sessione e assenza di password in chiaro.
- [x] 1.4 Documentare configurazione locale, segreti richiesti e backup/ripristino SQL Server; verificare le istruzioni con un avvio e un ripristino di prova senza credenziali versionate.

## 2. Registro e classificazione

- [x] 2.1 Modellare e migrare movimenti, entrate/uscite, ambiti e quote di attribuzione per persona e categoria; verificare con test che le quote valide coincidano con l'importo e che gli scostamenti siano segnalati.
- [x] 2.2 Implementare schermate e operazioni per consultare i movimenti e gestire categorie, attribuzioni e ripartizioni; verificare creazione, modifica e disattivazione delle categorie senza alterare le classificazioni storiche.
- [x] 2.3 Implementare il collegamento dei giroconti e l'esclusione dai totali di entrate e uscite; verificare con test un trasferimento tra conti familiari.
- [x] 2.4 Implementare anticipi per ciascuna nonna e allocazioni tra anticipi e rimborsi; verificare rimborsi parziali, un rimborso su più anticipi e residui separati per nonna.
- [x] 2.5 Documentare l'uso del registro e le definizioni dei totali; verificare la guida seguendo i flussi di registrazione, ripartizione e rimborso.

## 3. Importazione e riconciliazione

- [x] 3.1 Analizzare i sei PDF ING Direct e Fineco e realizzare parser specifici solo per i formati effettivamente leggibili; verificare date, importi e descrizioni confrontando estrazioni locali con i documenti, senza versionare estratti o dati personali nei test.
- [x] 3.2 Implementare importazione in anteprima con correzione, esclusione, conferma e tracciabilità dei valori estratti; verificare con fixture sintetiche i flussi riusciti e i file o le righe non supportati.
- [x] 3.3 Implementare rilevamento e revisione dei duplicati a livello di file e movimento; verificare che la reimportazione non duplichi silenziosamente movimenti e che corrispondenze ambigue richiedano conferma.
- [x] 3.4 Implementare importazione Excel con mappatura delle colonne e riconciliazione assistita; verificare con workbook sintetici corrispondenze confermate, righe ambigue e righe senza corrispondenza.
- [x] 3.5 Documentare sorgenti e procedura di importazione, inclusi gli errori attesi e la futura aggiunta di IsyBank; verificare le istruzioni con i PDF disponibili e un workbook sintetico.

## 4. Verifica integrata

- [x] 4.1 Eseguire una verifica end-to-end nell'ambiente Docker: autenticazione, registrazione e classificazione di movimenti, giroconto, rimborso parziale, importazione verificata e riconciliazione Excel; confermare che i dati persistano dopo il riavvio dei contenitori.
