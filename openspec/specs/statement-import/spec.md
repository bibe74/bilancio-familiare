# statement-import Specification

## Purpose

Consente di acquisire movimenti dagli estratti bancari e confrontarli con dati esterni, lasciando all'utente il controllo sulle corrispondenze e sulle rettifiche.

## Requirements

### Requirement: Importazione degli estratti bancari
Il sistema SHALL consentire di selezionare il conto di destinazione e importare i movimenti dagli estratti trimestrali PDF ING Direct e Fineco disponibili.

#### Scenario: Importazione di un estratto supportato
- **WHEN** l'utente seleziona un conto e un estratto PDF supportato
- **THEN** il sistema estrae i movimenti riconosciuti e li presenta per la verifica prima di inserirli nel registro

#### Scenario: Estratto non leggibile o non supportato
- **WHEN** il sistema non riesce a leggere il file o il formato dell'estratto
- **THEN** informa l'utente del problema e non registra il file come importato con successo

### Requirement: Revisione prima della registrazione
Il sistema SHALL presentare i movimenti estratti con i dati disponibili e consentire all'utente di correggerli o escluderli prima della conferma dell'importazione.

#### Scenario: Correzione dei dati estratti
- **WHEN** l'utente corregge un movimento nel riepilogo di importazione
- **THEN** il registro riceve i dati confermati e l'esito conserva la tracciabilità del valore originariamente estratto

#### Scenario: Esclusione di un movimento
- **WHEN** l'utente esclude un movimento durante la revisione
- **THEN** il movimento escluso non viene aggiunto al registro

### Requirement: Rilevamento delle reimportazioni
Il sistema SHALL rilevare i file già importati e i movimenti che risultano già presenti, mostrando i potenziali duplicati prima di aggiungerli.

#### Scenario: Reimportazione dello stesso estratto
- **WHEN** l'utente tenta di importare nuovamente un estratto già acquisito
- **THEN** il sistema segnala la reimportazione e impedisce l'inserimento silenzioso di movimenti duplicati

#### Scenario: Movimento simile già presente
- **WHEN** un movimento estratto corrisponde a un movimento già registrato
- **THEN** il sistema lo evidenzia come possibile duplicato e consente all'utente di decidere come procedere

### Requirement: Classificazione dei movimenti importati
Il sistema SHALL consentire di assegnare a ogni movimento estratto una categoria di appartenenza e una modalità di pagamento durante la revisione e SHALL applicarle al movimento registrato alla conferma dell'importazione.

#### Scenario: Assegnazione della categoria durante la revisione
- **WHEN** l'utente assegna una categoria a un movimento nel riepilogo di importazione e conferma
- **THEN** il movimento registrato riceve la classificazione nella categoria scelta

#### Scenario: Assegnazione della modalità di pagamento durante la revisione
- **WHEN** l'utente assegna una modalità di pagamento a un movimento nel riepilogo di importazione e conferma
- **THEN** il movimento registrato conserva la modalità di pagamento scelta

#### Scenario: Movimento importato senza classificazione
- **WHEN** l'utente conferma un movimento senza assegnare categoria o modalità di pagamento
- **THEN** il movimento è registrato senza categoria né modalità di pagamento

### Requirement: Riconciliazione di dati da Excel
Il sistema SHALL consentire di confrontare righe da file Excel con movimenti bancari esistenti senza creare o abbinare automaticamente transazioni non confermate.

#### Scenario: Conferma di una corrispondenza
- **WHEN** l'utente verifica una riga Excel proposta come corrispondente a un movimento bancario
- **THEN** può confermare il collegamento tra i due elementi

#### Scenario: Corrispondenza incerta o assente
- **WHEN** una riga Excel non ha una corrispondenza certa tra i movimenti bancari
- **THEN** il sistema la evidenzia per la revisione manuale e non modifica i movimenti senza conferma

### Requirement: Segnalazione degli errori di importazione
Il sistema SHALL segnalare i file o le righe che non può elaborare e SHALL distinguere gli elementi importati correttamente da quelli che richiedono intervento.

#### Scenario: Riga con dati insufficienti
- **WHEN** una riga non contiene dati sufficienti per identificare un movimento
- **THEN** il sistema la segnala e la esclude dai movimenti confermati finché l'utente non la corregge
