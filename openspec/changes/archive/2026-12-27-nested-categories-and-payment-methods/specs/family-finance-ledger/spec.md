# Spec Delta

## ADDED Requirements

### Requirement: Modalità di pagamento dei movimenti
Il sistema SHALL consentire di associare a un movimento una modalità di pagamento opzionale scelta da un elenco predefinito.

#### Scenario: Assegnazione di una modalità di pagamento
- **WHEN** l'utente registra o modifica un movimento scegliendo una modalità di pagamento
- **THEN** il movimento conserva la modalità scelta e la mostra nella sua consultazione

#### Scenario: Movimento senza modalità di pagamento
- **WHEN** l'utente registra un movimento senza scegliere una modalità di pagamento
- **THEN** il movimento è salvato senza modalità di pagamento

## MODIFIED Requirements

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
