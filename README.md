# Bilancio familiare

Applicazione domestica per il bilancio familiare e professionale. Lo stack usa Astro, SQL Server 2022 Developer e Docker Compose; SQL Server non pubblica porte sull'host. L'edizione Developer è destinata a sviluppo e test, non a uso produttivo.

## Avvio locale

Da PowerShell, nella cartella del repository:

```powershell
Copy-Item .env.example .env
```

Modifica `.env` prima del primo avvio:

- `MSSQL_SA_PASSWORD`: password robusta per l'amministratore SQL Server.
- `APP_DB_PASSWORD`: password distinta, di almeno 16 caratteri, per l'utente SQL limitato usato dall'app.
- `APP_INITIAL_USERNAME` e `APP_INITIAL_PASSWORD`: credenziali per il primo accesso; la password deve contenere almeno 12 caratteri.
- `APP_BIND_ADDRESS`: usa `127.0.0.1` per il solo computer locale oppure `0.0.0.0` per consentire l'accesso dalla LAN. In quest'ultimo caso limita la porta nel firewall alla rete domestica.
- `APP_PORT`: porta HTTP pubblicata sull'host. Imposta `COOKIE_SECURE=true` solo se l'app è servita tramite HTTPS.

Avvia i servizi e controlla lo stato:

```powershell
docker compose up --build -d
docker compose ps
```

Apri `http://localhost:<APP_PORT>/login` (per esempio `http://localhost:4321/login`). Le migrazioni sono eseguite all'avvio. Dopo aver verificato il primo accesso, puoi rimuovere `APP_INITIAL_PASSWORD` da `.env`; il bootstrap non cambia un account già creato. Per arrestare l'app senza cancellare i dati:

```powershell
docker compose down
```

I segreti locali sono esclusi dal controllo versione tramite `.gitignore`: non condividere né versionare `.env`. Conserva le password in un gestore di segreti. Il volume `sqlserver-data` contiene il database e non va rimosso per un normale aggiornamento o arresto.

## Backup SQL Server

Il volume Docker conserva i dati, ma non sostituisce un backup. Crea una copia SQL Server e trasferiscila fuori dal volume:

```powershell
New-Item -ItemType Directory -Force -Path .\backups | Out-Null
docker compose exec -T database mkdir -p /var/opt/mssql/backup
docker compose exec -T database sh -c '/opt/mssql-tools18/bin/sqlcmd -S localhost -U sa -P "$MSSQL_SA_PASSWORD" -C -b -Q "BACKUP DATABASE [BilancioFamiliare] TO DISK = N''/var/opt/mssql/backup/BilancioFamiliare.bak'' WITH INIT, CHECKSUM;"'
docker compose cp database:/var/opt/mssql/backup/BilancioFamiliare.bak .\backups\BilancioFamiliare-$(Get-Date -Format yyyyMMdd-HHmmss).bak
```

La cartella locale `backups/` è esclusa da Git. Conserva le copie anche su un supporto separato e protetto; il backup contiene dati finanziari.

## Verifica e ripristino

Per provare un ripristino senza sovrascrivere il database in uso, copia un backup nel contenitore e ripristinalo con un nome separato:

```powershell
docker compose cp .\backups\<nome-backup>.bak database:/var/opt/mssql/backup/restore-test.bak
docker compose exec -T database sh -c '/opt/mssql-tools18/bin/sqlcmd -S localhost -U sa -P "$MSSQL_SA_PASSWORD" -C -b -Q "RESTORE DATABASE [BilancioFamiliare_RestoreTest] FROM DISK = N''/var/opt/mssql/backup/restore-test.bak'' WITH MOVE N''BilancioFamiliare'' TO N''/var/opt/mssql/data/BilancioFamiliare_RestoreTest.mdf'', MOVE N''BilancioFamiliare_log'' TO N''/var/opt/mssql/data/BilancioFamiliare_RestoreTest_log.ldf'', RECOVERY, CHECKSUM; SELECT COUNT(*) AS RestoredMigrations FROM [BilancioFamiliare_RestoreTest].dbo.SchemaMigrations;"'
```

Controlla che il comando termini senza errori e che `RestoredMigrations` riporti le migrazioni applicate. Poi elimina solo il database temporaneo:

```powershell
docker compose exec -T database sh -c '/opt/mssql-tools18/bin/sqlcmd -S localhost -U sa -P "$MSSQL_SA_PASSWORD" -C -b -Q "DROP DATABASE [BilancioFamiliare_RestoreTest];"'
```

Per ripristinare il database operativo, prima ferma l'app, copia il backup scelto nel contenitore e conferma esplicitamente la sostituzione:

```powershell
docker compose stop app
docker compose cp .\backups\<nome-backup>.bak database:/var/opt/mssql/backup/restore.bak
docker compose exec -T database sh -c '/opt/mssql-tools18/bin/sqlcmd -S localhost -U sa -P "$MSSQL_SA_PASSWORD" -C -b -Q "RESTORE DATABASE [BilancioFamiliare] FROM DISK = N''/var/opt/mssql/backup/restore.bak'' WITH REPLACE, RECOVERY, CHECKSUM;"'
docker compose up -d
```

Esegui backup prima delle migrazioni e delle importazioni. Se il ripristino segnala un errore, non cancellare il volume: conserva il backup e i messaggi restituiti da SQL Server per la diagnosi.

## Uso del registro

### Conti

Nella pagina **Conti** puoi creare e modificare i conti familiari indicando nome, banca, valuta, saldo iniziale e uno o più intestatari (con l'intestatario principale). Il saldo iniziale è informativo e non modifica i totali di cassa, che restano basati sui movimenti. La valuta si può cambiare solo su un conto senza movimenti. Un conto può essere archiviato (non è più selezionabile per nuovi movimenti) e successivamente riattivato; movimenti e giroconti storici restano invariati.

### Modalità di pagamento

Nella pagina **Modalità di pagamento** puoi creare e modificare le modalità indicando il nome e il conto di riferimento (obbligatorio per le modalità create o modificate dalla pagina). Le modalità esistenti prive di conto di riferimento restano selezionabili sui movimenti finché non vengono modificate, ma nella pagina sono evidenziate come "Senza conto di riferimento". Una modalità può essere archiviata e riattivata; resta visibile sui movimenti storici. Il cambio del conto di riferimento non modifica i movimenti già registrati e viene rifiutato se renderebbe non valido un giroconto già collegato tra modalità dello stesso conto.

Accedi alla pagina **Movimenti** per registrare una data, un conto, un'entrata o un'uscita, l'importo e la descrizione. L'elenco mostra i 100 movimenti più recenti; i totali in cima alla pagina comprendono invece tutti i movimenti registrati.

Il selettore della modalità di pagamento propone solo le modalità attive il cui conto di riferimento è attivo o assente e si filtra in base al conto scelto. Se una modalità ha un conto di riferimento, il movimento deve essere registrato su quel conto.

In **Categorie** puoi creare categorie di entrata o uscita. Una rinomina crea una nuova versione e archivia la precedente: le classificazioni storiche continuano a mostrare il nome originale. L'archiviazione non cancella i movimenti; una categoria archiviata può essere riattivata.

Per classificare un movimento, apri **Modifica ripartizione** e aggiungi una o più quote. Ogni quota ha una categoria, un ambito e un importo; la persona è facoltativa per una quota condivisa. Il residuo è la differenza tra l'importo bancario e la somma delle quote: la classificazione risulta completa solo quando il residuo è zero. Un residuo positivo indica una parte ancora da classificare; uno negativo indica quote eccedenti.

Per un giroconto, registra i due movimenti bancari e collegali dal modulo **Collega come giroconto**. Sono collegabili un'uscita e un'entrata di conti diversi nella stessa valuta oppure, sullo stesso conto, un'uscita e un'entrata con due modalità di pagamento diverse che fanno riferimento a quel conto (per esempio da Conto corrente Arancio a Conto Arancio sullo stesso conto ING Direct). Le etichette dei movimenti collegabili mostrano anche la modalità di pagamento. Il collegamento non cancella i movimenti: li esclude dai totali e può essere rimosso se errato.

In **Anticipi** seleziona un'uscita per registrare la quota anticipata per una delle due nonne. Quando arriva un bonifico, distribuisci l'intero importo tra uno o più anticipi della stessa nonna; ogni quota riduce il residuo di quell'anticipo. Un rimborso parziale lascia visibile il saldo ancora da recuperare, separato per nonna.

## Importazioni e riconciliazioni

Apri **Importazioni** per caricare estratti PDF ING Direct o Fineco oppure per confrontare un file Excel con un conto. L'importazione non partecipa alla sincronizzazione bancaria e richiede sempre una revisione esplicita.

### Estratti PDF ING Direct e Fineco

Seleziona il conto corrispondente e carica il PDF trimestrale. I parser sono stati verificati sui sei campioni locali ING Direct e Fineco in `inputs/`; i documenti non sono inclusi nei test né tracciati. Sono supportati i layout testuali verificati; i PDF devono contenere testo estraibile, avere al massimo 25 MB e 100 pagine. I documenti scansionati, i layout diversi o le righe non riconosciute vengono rifiutati invece di essere importati parzialmente.

La pagina di anteprima permette di correggere data, tipo, importo e descrizione oppure escludere una riga. L'hash del file impedisce di caricare di nuovo lo stesso estratto sullo stesso conto. Le righe che coincidono per conto, data, tipo e importo con un movimento già presente sono indicate come possibili duplicati: per ciascuna si deve scegliere esplicitamente se importarla comunque o escluderla prima della conferma.

Il PDF non viene conservato. I valori estratti e le correzioni rimangono nel database per documentare l'importazione; i movimenti vengono creati solo con **Conferma**.

### Registro Spese casa (.xlsx)

Nella pagina **Importazioni** puoi caricare una cartella di lavoro `.xlsx` con i fogli `Log` e `Setup` (fino a 5 MB). Il foglio `Log` contiene le righe del registro con data, descrizione, modalità di pagamento, sottocategoria, categoria, macrocategoria e gli importi di uscita e di entrata; il foglio `Setup` contiene le tabelle di riferimento di conti, modalità di pagamento e gerarchia delle categorie. Il file originale non viene conservato.

Per ogni riga con un solo importo viene proposto un movimento di uscita o di entrata; le righe con entrambi gli importi sono proposte come giroconti collegati. Categoria foglia (creata se mancante, con ripartizione a importo pieno sull'ambito **Familiare**) e modalità di pagamento vengono ricavate da `Setup`. Il conto è quello di riferimento della modalità di pagamento quando impostato e attivo in EUR, altrimenti viene ricavato da `Setup`; alla conferma vengono creati anche i conti mancanti. Un giroconto sullo stesso conto è accettato solo con due modalità di pagamento diverse riferite a quel conto. Le righe con modalità/categoria non riconosciute, giroconti sullo stesso conto non validi o possibili duplicati restano da verificare e devono essere escluse o risolte prima della conferma; caricare di nuovo lo stesso file non crea un secondo import.

### Riconciliazione Excel

La funzione accetta cartelle di lavoro `.xlsx` fino a 5 MB, con un massimo di 10 fogli visibili, 40 colonne e 3.000 righe complessive. La prima riga del foglio selezionato deve contenere le intestazioni. I file `.xls` e gli altri formati non sono supportati.

1. Seleziona il conto in EUR e carica la cartella di lavoro.
2. Scegli il foglio e mappa le colonne di data, importo e descrizione. La colonna del tipo è facoltativa se l'importo è firmato: positivo significa entrata, negativo uscita. Sono riconosciuti importi numerici o stringhe con separatori decimali italiani/internazionali e date Excel, ISO o `giorno/mese/anno`.
3. Per ogni riga valida, scegli un candidato oppure indica **Nessuna corrispondenza** o **Escludi riga**. I candidati precisi devono appartenere al conto selezionato e coincidere per data, tipo e importo; la descrizione è mostrata come aiuto, ma non decide l'abbinamento. Anche un candidato unico va confermato manualmente.
4. Conferma la riconciliazione. Questa operazione salva i collegamenti e l'esito delle righe, ma **non crea né modifica movimenti bancari**. Le righe con dati insufficienti possono solo essere escluse.

Il contenuto originale del file non viene conservato. Prima della mappatura sono mantenuti nel database i valori estratti dei fogli per permettere di scegliere la scheda e le colonne; dopo la mappatura i fogli e le colonne non selezionate vengono eliminati e restano solo i valori mappati utili alla tracciabilità.

### IsyBank e problemi attesi

IsyBank è già disponibile come conto, ma l'importazione automatica dei suoi estratti non è ancora implementata: verrà aggiunta quando sarà disponibile un esempio leggibile del formato. La riconciliazione Excel può confrontare dati con movimenti IsyBank già presenti nel registro.

Un PDF non leggibile o con un formato non supportato va verificato con la banca; non usare una scansione aspettandosi OCR. Per un file Excel non valido, troppo grande o con colonne non mappabili, controlla che sia `.xlsx`, che la prima riga contenga le intestazioni e che data, importo e descrizione siano disponibili. Una riga con dati insufficienti resta esclusa finché non viene corretta a monte; una riga senza candidato può essere marcata come non corrispondente senza cambiare il registro.

## Definizione dei totali

- **Entrate ordinarie**: movimenti di entrata esclusi giroconti e rimborsi delle nonne.
- **Uscite**: movimenti di uscita esclusi i giroconti; includono le spese anticipate per le nonne, perché rappresentano denaro effettivamente uscito.
- **Rimborsi delle nonne**: accrediti associati agli anticipi, mostrati separatamente e non trattati come reddito.
- **Saldo di cassa**: entrate ordinarie meno uscite più rimborsi delle nonne. I giroconti sono neutri.
- **Anticipi da recuperare**: somma degli importi anticipati meno i rimborsi assegnati, mantenuta separata per ciascuna nonna.

I totali descrivono i flussi di cassa registrati, anche se alcuni movimenti non sono ancora classificati; la ripartizione serve a descriverne la destinazione e non modifica i totali. Tutti i conti iniziali usano EUR: il saldo non converte valute diverse.
