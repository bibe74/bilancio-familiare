# Spec Delta

## ADDED Requirements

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
Il sistema SHALL attribuire a ogni movimento importato il conto ricavato dalla modalità di pagamento, la categoria foglia della gerarchia e la modalità di pagamento, usando le tabelle del foglio `Setup`.

#### Scenario: Attribuzione di un'uscita categorizzata
- **WHEN** una riga del `Log` ha una modalità di pagamento, una sottocategoria e il relativo importo di uscita
- **THEN** il movimento proposto ha il conto della modalità, la categoria foglia come ripartizione a importo pieno e la modalità di pagamento indicata

#### Scenario: Categoria o modalità non riconosciuta
- **WHEN** la modalità di pagamento o la categoria di una riga non è presente nel foglio `Setup`
- **THEN** il sistema segnala la riga per la revisione e non la registra senza conferma

### Requirement: Giroconti nel registro importato
Il sistema SHALL riconoscere le righe con importo di uscita e di entrata valorizzati come giroconti e SHALL proporle come un'uscita e un'entrata collegate.

#### Scenario: Riga di giroconto
- **WHEN** una riga del `Log` ha valorizzati sia l'importo di uscita sia quello di entrata
- **THEN** il sistema propone un'uscita e un'entrata collegate come giroconto, escluse dai totali

#### Scenario: Giroconto confermato
- **WHEN** l'utente conferma una riga di giroconto
- **THEN** i due movimenti collegati sono registrati senza essere conteggiati come entrate o uscite
