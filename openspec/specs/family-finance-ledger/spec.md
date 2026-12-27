# family-finance-ledger Specification

## Purpose

Consente alla famiglia di registrare e classificare i movimenti dei propri conti, attribuirli alle persone e agli ambiti corretti e seguire trasferimenti e somme anticipate.

## Requirements

### Requirement: Gestione di membri e conti familiari
Il sistema SHALL consentire di registrare membri della famiglia e conti bancari, associando a ciascun conto uno o più intestatari.

#### Scenario: Registrazione dei conti familiari
- **WHEN** l'utente configura i conti ING Direct, Fineco e IsyBank
- **THEN** il sistema consente di associare ING Direct all'utente e a Chiara, Fineco all'utente e IsyBank a Daniele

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

### Requirement: Modalità di pagamento dei movimenti
Il sistema SHALL consentire di associare a un movimento una modalità di pagamento opzionale scelta da un elenco predefinito.

#### Scenario: Assegnazione di una modalità di pagamento
- **WHEN** l'utente registra o modifica un movimento scegliendo una modalità di pagamento
- **THEN** il movimento conserva la modalità scelta e la mostra nella sua consultazione

#### Scenario: Movimento senza modalità di pagamento
- **WHEN** l'utente registra un movimento senza scegliere una modalità di pagamento
- **THEN** il movimento è salvato senza modalità di pagamento

### Requirement: Ripartizione di un movimento
Il sistema SHALL consentire di ripartire l'importo di un movimento in quote assegnate a più categorie e SHALL verificare che le quote sommate corrispondano all'importo del movimento.

#### Scenario: Ripartizione completa
- **WHEN** l'utente assegna a un movimento quote per più categorie la cui somma coincide con l'importo
- **THEN** il sistema salva tutte le quote e le relative categorie

#### Scenario: Ripartizione incompleta o eccedente
- **WHEN** le quote assegnate non corrispondono all'importo del movimento
- **THEN** il sistema segnala la differenza e non considera completa la classificazione

### Requirement: Registrazione dei giroconti
Il sistema SHALL consentire di collegare i movimenti di addebito e accredito che rappresentano un trasferimento tra conti della famiglia, senza conteggiarli come entrate o uscite nel bilancio.

#### Scenario: Trasferimento tra conti
- **WHEN** l'utente collega l'addebito su un conto all'accredito corrispondente su un altro conto
- **THEN** il sistema li registra come un unico giroconto escluso dai totali di entrate e uscite

### Requirement: Tracciamento degli anticipi per le nonne
Il sistema SHALL consentire di attribuire a ciascuna nonna una spesa anticipata e di collegare uno o più rimborsi, mantenendo visibile l'importo ancora da recuperare.

#### Scenario: Rimborso parziale di una spesa anticipata
- **WHEN** l'utente collega un bonifico di rimborso parziale a una o più spese anticipate per la stessa nonna
- **THEN** il sistema aggiorna l'importo rimborsato e mostra il residuo ancora da recuperare

#### Scenario: Distinzione tra le nonne
- **WHEN** l'utente registra anticipi per la propria madre e per la madre di Chiara
- **THEN** il sistema mantiene separati i relativi saldi e consente di abbinare ciascun rimborso alla nonna corretta
