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

### Requirement: Importazione di un registro di spese strutturato
Il sistema SHALL riconoscere il workbook "Spese casa" dal foglio `Log` con le intestazioni attese e SHALL trasformare ogni riga in movimenti da presentare per la revisione prima della registrazione.

#### Scenario: Riconoscimento del workbook
- **WHEN** l'utente carica un workbook con un foglio `Log` le cui intestazioni corrispondono al formato atteso
- **THEN** il sistema estrae le righe e le presenta per la verifica senza registrare movimenti

#### Scenario: Workbook non riconosciuto
- **WHEN** il workbook non contiene il foglio `Log` con le intestazioni attese o non è leggibile
- **THEN** il sistema informa l'utente e non registra movimenti

#### Scenario: Righe del log trasformate in movimenti
- **WHEN** una riga del `Log` contiene una data, una descrizione e un importo di uscita o di entrata
- **THEN** il sistema la propone come movimento di uscita o di entrata con i dati corrispondenti

### Requirement: Attribuzione di conto, categoria e modalità di pagamento
Il sistema SHALL attribuire a ogni movimento importato il conto di riferimento della modalità di pagamento quando assegnato (altrimenti il conto ricavato dal foglio `Setup`), la categoria foglia della gerarchia e la modalità di pagamento, usando le tabelle del foglio `Setup`.

#### Scenario: Attribuzione di un'uscita categorizzata
- **WHEN** una riga del `Log` ha una modalità di pagamento, una sottocategoria e il relativo importo di uscita
- **THEN** il movimento proposto ha il conto della modalità, la categoria foglia come ripartizione a importo pieno e la modalità di pagamento indicata

#### Scenario: Categoria o modalità non riconosciuta
- **WHEN** la modalità di pagamento o la categoria di una riga non è presente nel foglio `Setup`
- **THEN** il sistema segnala la riga per la revisione e non la registra senza conferma

#### Scenario: Modalità con conto di riferimento
- **WHEN** una riga del `Log` usa una modalità di pagamento che nel database ha un conto di riferimento
- **THEN** il movimento proposto viene attribuito a quel conto

#### Scenario: Modalità senza conto di riferimento
- **WHEN** una riga del `Log` usa una modalità di pagamento senza conto di riferimento
- **THEN** il conto del movimento proposto viene ricavato dalle tabelle del foglio `Setup`

### Requirement: Giroconti nel registro importato
Il sistema SHALL riconoscere le righe con importo di uscita e di entrata valorizzati come giroconti e SHALL proporle come un'uscita e un'entrata collegate, ammettendo anche lo stesso conto quando le due modalità di pagamento sono diverse e riferite a quel conto.

#### Scenario: Riga di giroconto
- **WHEN** una riga del `Log` ha valorizzati sia l'importo di uscita sia quello di entrata
- **THEN** il sistema propone un'uscita e un'entrata collegate come giroconto, escluse dai totali

#### Scenario: Giroconto confermato
- **WHEN** l'utente conferma una riga di giroconto
- **THEN** i due movimenti collegati sono registrati senza essere conteggiati come entrate o uscite

#### Scenario: Giroconto tra modalità dello stesso conto
- **WHEN** una riga di giroconto usa due modalità di pagamento diverse che fanno riferimento allo stesso conto
- **THEN** il sistema propone la riga come giroconto collegabile sullo stesso conto e la conferma come movimento escluso dai totali

#### Scenario: Giroconto sullo stesso conto non valido
- **WHEN** una riga di giroconto ha lo stesso conto ma modalità mancanti, uguali o non entrambe riferite a quel conto
- **THEN** il sistema segnala la riga da verificare e rifiuta la conferma finché non viene esclusa o corretta a monte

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
