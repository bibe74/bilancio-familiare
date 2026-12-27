# Spec Delta

## MODIFIED Requirements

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
