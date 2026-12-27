# family-finance-ledger Specification

## Purpose

Consente alla famiglia di registrare e classificare i movimenti dei propri conti, attribuirli alle persone e agli ambiti corretti e seguire trasferimenti e somme anticipate.

## Requirements

### Requirement: Gestione di membri e conti familiari
Il sistema SHALL consentire di registrare membri della famiglia e conti bancari, associando a ciascun conto uno o più intestatari.

#### Scenario: Registrazione dei conti familiari
- **WHEN** l'utente configura i conti ING Direct, Fineco e IsyBank
- **THEN** il sistema consente di associare ING Direct all'utente e a Chiara, Fineco all'utente e IsyBank a Daniele

### Requirement: Gestione web dei conti familiari
Il sistema SHALL consentire di creare, modificare, archiviare e riattivare i conti dalla pagina web dedicata, gestendo nome, banca, valuta, saldo iniziale e uno o più intestatari scelti tra i membri.

#### Scenario: Creazione di un conto con intestatari
- **WHEN** l'utente crea un conto con nome, banca, valuta, saldo iniziale e uno o più membri come intestatari
- **THEN** il sistema salva il conto, i suoi intestatari e il saldo iniziale e lo rende selezionabile nei movimenti

#### Scenario: Modifica e archiviazione di un conto
- **WHEN** l'utente modifica i dati di un conto o lo archivia
- **THEN** i movimenti e i giroconti già collegati restano invariati e il conto archiviato non è più selezionabile per nuovi movimenti, ma può essere riattivato

#### Scenario: Nome o valuta non validi
- **WHEN** l'utente tenta di salvare un nome già usato, una valuta non valida o una modifica di valuta su un conto con movimenti registrati
- **THEN** il sistema rifiuta la modifica e mostra un messaggio di errore

### Requirement: Registrazione e attribuzione dei movimenti
Il sistema SHALL registrare entrate e uscite associate a un conto, una data e un importo, consentendo di attribuirle a un membro e a un ambito familiare o professionale.

#### Scenario: Attribuzione di entrate da lavoro
- **WHEN** l'utente registra o categorizza un'entrata da lavoro
- **THEN** può attribuirla al proprio lavoro di consulente, al lavoro di Chiara o alle entrate di Daniele

#### Scenario: Registrazione di una spesa familiare
- **WHEN** l'utente registra una spesa sostenuta da un conto cointestato
- **THEN** può attribuirla all'ambito familiare e al membro o ai membri pertinenti

### Requirement: Gestione delle categorie
Il sistema SHALL consentire all'utente di creare, modificare e disattivare categorie riutilizzabili per classificare entrate e uscite e SHALL consentire di organizzarle in una gerarchia annidata tramite categorie padre.

#### Scenario: Modifica delle categorie disponibili
- **WHEN** l'utente aggiunge o modifica una categoria
- **THEN** la categoria può essere selezionata per classificare i movimenti senza alterare le classificazioni già assegnate

#### Scenario: Creazione di una sottocategoria
- **WHEN** l'utente crea una categoria scegliendo una categoria padre
- **THEN** la nuova categoria è collegata al padre e può essere selezionata per classificare i movimenti

#### Scenario: Spostamento di una categoria nella gerarchia
- **WHEN** l'utente assegna a una categoria esistente un nuovo padre
- **THEN** la categoria è ricollocata nella gerarchia senza alterare le classificazioni già assegnate ai movimenti

### Requirement: Gestione web delle modalità di pagamento
Il sistema SHALL consentire di creare, modificare, archiviare e riattivare le modalità di pagamento dalla pagina web dedicata, assegnando a ciascuna un conto di riferimento.

#### Scenario: Creazione di una modalità con conto di riferimento
- **WHEN** l'utente crea una modalità di pagamento scegliendo un conto attivo come riferimento
- **THEN** il sistema salva la modalità associata a quel conto e la rende selezionabile nei movimenti

#### Scenario: Modalità esistente priva di conto
- **WHEN** l'utente modifica una modalità creata prima dell'introduzione del conto di riferimento
- **THEN** il sistema richiede di scegliere un conto attivo prima di salvare la modifica

#### Scenario: Cambio del conto di riferimento
- **WHEN** l'utente assegna a una modalità un conto diverso da quello attuale
- **THEN** il sistema accetta il cambio solo se non rende non valido alcun giroconto già collegato tra modalità dello stesso conto e non altera i movimenti già registrati

#### Scenario: Archiviazione di una modalità
- **WHEN** l'utente archivia una modalità di pagamento
- **THEN** la modalità non è più selezionabile per nuovi movimenti, resta visibile sui movimenti storici e può essere riattivata

### Requirement: Modalità di pagamento dei movimenti
Il sistema SHALL consentire di associare a un movimento una modalità di pagamento opzionale scelta da un elenco gestito dall'utente.

#### Scenario: Assegnazione di una modalità di pagamento
- **WHEN** l'utente registra o modifica un movimento scegliendo una modalità di pagamento attiva
- **THEN** il movimento conserva la modalità scelta e la mostra nella sua consultazione

#### Scenario: Movimento senza modalità di pagamento
- **WHEN** l'utente registra un movimento senza scegliere una modalità di pagamento
- **THEN** il movimento è salvato senza modalità di pagamento

#### Scenario: Modalità archiviata
- **WHEN** l'utente consulta un movimento che usa una modalità successivamente archiviata
- **THEN** il movimento continua a mostrare quella modalità

### Requirement: Coerenza tra movimento e conto di riferimento
Il sistema SHALL verificare che il conto di un nuovo movimento coincida con il conto di riferimento della modalità di pagamento scelta, quando tale conto è impostato.

#### Scenario: Movimento coerente con la modalità
- **WHEN** l'utente registra un movimento sul conto di riferimento della modalità selezionata
- **THEN** il movimento viene salvato con quella modalità e quel conto

#### Scenario: Movimento su conto diverso dal riferimento
- **WHEN** l'utente registra un movimento su un conto diverso dal conto di riferimento della modalità selezionata
- **THEN** il sistema rifiuta il movimento e indica l'incoerenza

#### Scenario: Modalità senza conto di riferimento
- **WHEN** l'utente registra un movimento con una modalità che non ha ancora un conto di riferimento
- **THEN** il movimento è accettato su un conto attivo qualsiasi

### Requirement: Ripartizione di un movimento
Il sistema SHALL consentire di ripartire l'importo di un movimento in quote assegnate a più categorie e SHALL verificare che le quote sommate corrispondano all'importo del movimento.

#### Scenario: Ripartizione completa
- **WHEN** l'utente assegna a un movimento quote per più categorie la cui somma coincide con l'importo
- **THEN** il sistema salva tutte le quote e le relative categorie

#### Scenario: Ripartizione incompleta o eccedente
- **WHEN** le quote assegnate non corrispondono all'importo del movimento
- **THEN** il sistema segnala la differenza e non considera completa la classificazione

### Requirement: Giroconti tra modalità dello stesso conto
Il sistema SHALL consentire di collegare come giroconto un'uscita e un'entrata registrate sullo stesso conto quando usano due modalità di pagamento diverse che fanno riferimento a quel conto.

#### Scenario: Trasferimento tra modalità dello stesso conto
- **WHEN** l'utente collega un'uscita con modalità Conto corrente Arancio e un'entrata con modalità Conto Arancio, entrambe riferite al conto cointestato ING Direct
- **THEN** il sistema le registra come un unico giroconto escluso dai totali

#### Scenario: Collegamento non ammesso sullo stesso conto
- **WHEN** i due movimenti sono sullo stesso conto ma manca la modalità di pagamento, le modalità sono uguali o almeno una non fa riferimento a quel conto
- **THEN** il sistema rifiuta il collegamento

### Requirement: Registrazione dei giroconti
Il sistema SHALL consentire di collegare i movimenti di addebito e accredito che rappresentano un trasferimento tra conti della famiglia o tra modalità dello stesso conto, senza conteggiarli come entrate o uscite nel bilancio.

#### Scenario: Trasferimento tra conti
- **WHEN** l'utente collega l'addebito su un conto all'accredito corrispondente su un altro conto nella stessa valuta
- **THEN** il sistema li registra come un unico giroconto escluso dai totali di entrate e uscite

#### Scenario: Trasferimento tra modalità dello stesso conto
- **WHEN** l'utente collega un'uscita e un'entrata sullo stesso conto con due modalità di pagamento diverse che fanno riferimento a quel conto
- **THEN** il sistema li registra come un unico giroconto escluso dai totali di entrate e uscite

#### Scenario: Collegamento non valido
- **WHEN** l'utente tenta di collegare movimenti con la stessa direzione, valute diverse o modalità non compatibili con il conto comune
- **THEN** il sistema rifiuta il collegamento e non modifica i totali

### Requirement: Tracciamento degli anticipi per le nonne
Il sistema SHALL consentire di attribuire a ciascuna nonna una spesa anticipata e di collegare uno o più rimborsi, mantenendo visibile l'importo ancora da recuperare.

#### Scenario: Rimborso parziale di una spesa anticipata
- **WHEN** l'utente collega un bonifico di rimborso parziale a una o più spese anticipate per la stessa nonna
- **THEN** il sistema aggiorna l'importo rimborsato e mostra il residuo ancora da recuperare

#### Scenario: Distinzione tra le nonne
- **WHEN** l'utente registra anticipi per la propria madre e per la madre di Chiara
- **THEN** il sistema mantiene separati i relativi saldi e consente di abbinare ciascun rimborso alla nonna corretta
