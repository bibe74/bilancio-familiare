import assert from 'node:assert/strict';
import test from 'node:test';
import ExcelJS from 'exceljs';
import {
  mapExcelRows,
  parseExcelWorkbook,
  UnsupportedExcelWorkbookError
} from '../shared/excel-reconciliation.mjs';

const makeWorkbook = async (rows) => {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Movimenti');
  for (const row of rows) {
    sheet.addRow(row);
  }
  return new Uint8Array(await workbook.xlsx.writeBuffer());
};

test('XLSX rows map Italian dates, amounts, and directions without rounding', async () => {
  const workbook = await parseExcelWorkbook(
    await makeWorkbook([
      ['Data', 'Tipo', 'Importo', 'Descrizione'],
      ['02/03/2026', 'Uscita', '1.234,56', 'Spesa di casa'],
      ['2026-03-03', 'Entrata', 125.5, 'Compenso']
    ])
  );
  const mapped = mapExcelRows(workbook.sheets[0], {
    dateColumn: 0,
    directionColumn: 1,
    amountColumn: 2,
    descriptionColumn: 3
  });

  assert.deepEqual(
    mapped.map(({ transactionDate, direction, amount, status }) => ({
      transactionDate,
      direction,
      amount,
      status
    })),
    [
      {
        transactionDate: '2026-03-02',
        direction: 'Expense',
        amount: '1234.56',
        status: 'NeedsReview'
      },
      {
        transactionDate: '2026-03-03',
        direction: 'Income',
        amount: '125.50',
        status: 'NeedsReview'
      }
    ]
  );
});

test('signed amounts infer direction, and invalid rows remain reviewable', async () => {
  const workbook = await parseExcelWorkbook(
    await makeWorkbook([
      ['Data', 'Importo', 'Descrizione'],
      [new Date('2026-03-02T00:00:00.000Z'), -12.3, 'Uscita'],
      ['data ignota', 9, 'Riga non valida']
    ])
  );
  const mapped = mapExcelRows(workbook.sheets[0], {
    dateColumn: 0,
    directionColumn: null,
    amountColumn: 1,
    descriptionColumn: 2
  });

  assert.equal(mapped[0].direction, 'Expense');
  assert.equal(mapped[0].amount, '12.30');
  assert.equal(mapped[1].status, 'InvalidData');
  assert.equal(mapped[1].transactionDate, null);
});

test('invalid precision, amount-direction conflicts, and overlong descriptions are flagged', async () => {
  const workbook = await parseExcelWorkbook(
    await makeWorkbook([
      ['Data', 'Tipo', 'Importo', 'Descrizione'],
      ['02/03/2026', 'Entrata', '-12,30', 'Segno incoerente'],
      ['02/03/2026', 'Uscita', '0,001', 'Precisione non supportata'],
      ['02/03/2026', 'Uscita', '1,00', 'x'.repeat(501)]
    ])
  );
  const mapped = mapExcelRows(workbook.sheets[0], {
    dateColumn: 0,
    directionColumn: 1,
    amountColumn: 2,
    descriptionColumn: 3
  });

  assert.deepEqual(mapped.map((row) => row.status), [
    'InvalidData',
    'InvalidData',
    'InvalidData'
  ]);
  assert.equal(JSON.parse(mapped[2].originalValuesJson).description.length, 501);
});

test('invalid column mappings and unreadable files are rejected', async () => {
  const workbook = await parseExcelWorkbook(
    await makeWorkbook([
      ['Data', 'Tipo', 'Importo', 'Descrizione'],
      ['02/03/2026', 'Uscita', 12, 'Spesa']
    ])
  );

  assert.throws(
    () =>
      mapExcelRows(workbook.sheets[0], {
        dateColumn: 0,
        directionColumn: 0,
        amountColumn: 2,
        descriptionColumn: 3
      }),
    TypeError
  );
  await assert.rejects(
    () => parseExcelWorkbook(new Uint8Array([1, 2, 3])),
    UnsupportedExcelWorkbookError
  );
});
