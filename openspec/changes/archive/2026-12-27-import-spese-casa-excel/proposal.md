# Proposal

## Why

L'applicazione oggi sa riconciliare righe Excel con movimenti bancari già presenti, ma non sa importare il registro di spese che la famiglia tiene in proprio: `inputs/Spese casa 2026.xlsx` contiene l'intero log 2026 già categorizzato (sottocategoria, categoria, macrocategoria), con modalità di pagamento e conti, e re-inserirlo a mano sarebbe duplicazione di lavoro. Serve un'importazione che riconosca la struttura di questo workbook e la trasformi in movimenti classificati.

## What Changes

- Riconoscere il formato del workbook "Spese casa" dal foglio `Log` con le intestazioni attese, e leggere dal foglio `Setup` le tabelle di riferimento (modalità di pagamento, conti, gerarchia di categorie a tre livelli).
- Trasformare ogni riga del `Log` in uno o due movimenti: un'uscita quando è valorizzato `ExpenseAmount`, un'entrata quando è valorizzato `IncomeAmount`, e — quando entrambi sono valorizzati (righe di giroconto) — un'uscita e un'entrata collegate come giroconto.
- Attribuire a ogni movimento: conto ricavato dalla modalità di pagamento (tramite la mappatura in `Setup`), categoria foglia della gerarchia (con ripartizione a importo pieno) e modalità di pagamento.
- Riutilizzare il flusso di revisione esistente (anteprima, correzione, esclusione, conferma, rilevamento duplicati) prima di registrare i movimenti.
- Ignorare i fogli derivati `Entrate`, `Uscite` e `Saldo` (tabelle pivot) e il foglio `1729` (registro separato della società di consulenza), che restano fuori ambito.

## Capabilities

### New Capabilities

Nessuna: l'importazione rientra nella capability esistente dedicata all'acquisizione di movimenti da dati esterni.

### Modified Capabilities

- `statement-import`: aggiunta della capacità di importare un registro di spese strutturato da un workbook Excel con categorie, modalità di pagamento e conti propri.

## Impact

- Nuovo parser condiviso per il workbook "Spese casa" (lettura di `Log` e `Setup`), distinto dal parser di riconciliazione Excel esistente.
- Schema: eventuali nuove modalità di pagamento (bonifici, carte, SEPA, saldi) e conti non ancora presenti, ricavati da `Setup`, aggiunti come dati di riferimento o creati durante l'importazione.
- API e pagine: nuova via di importazione accanto a quella esistente, con riuso dell'anteprima e della conferma; le righe di giroconto producono movimenti collegati.
- Nessuna modifica alle importazioni PDF esistenti né alla riconciliazione Excel attuale.
