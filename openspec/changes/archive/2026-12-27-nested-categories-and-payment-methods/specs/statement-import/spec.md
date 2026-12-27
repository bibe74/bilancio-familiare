# Spec Delta

## ADDED Requirements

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
