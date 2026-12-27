import assert from 'node:assert/strict';
import test from 'node:test';
import ExcelJS from 'exceljs';
import {
  parseSpeseCasaWorkbook,
  SPESE_CASA_LOG_HEADERS,
  UnsupportedSpeseCasaWorkbookError
} from '../shared/spese-casa-workbook.mjs';

const addSetupSheet = (workbook) => {
  const setup = workbook.addWorksheet('Setup');
  setup.addRow([
    'AccountID',
    'AccountName',
    '',
    'PaymentModeID',
    'PaymentMode',
    'AccountID',
    'AccountName',
    '',
    'Subcategory',
    'Category',
    'MacroCategory'
  ]);
  const addAccounts = (id, name) => {
    const row = setup.addRow([]);
    row.getCell(1).value = id;
    row.getCell(2).value = name;
  };
  const addPaymentMode = (id, name, accountId, accountName) => {
    const row = setup.addRow([]);
    row.getCell(4).value = id;
    row.getCell(5).value = name;
    row.getCell(6).value = accountId;
    row.getCell(7).value = accountName;
  };
  const addCategory = (subcategory, category, macroCategory) => {
    const row = setup.addRow([]);
    row.getCell(9).value = subcategory;
    row.getCell(10).value = category;
    row.getCell(11).value = macroCategory;
  };

  addAccounts('ING', 'ING Direct');
  addAccounts('PPL', 'PayPal');
  addAccounts('AMA', 'Amazon');
  addPaymentMode('CDA', 'Carta di debito ING Alberto', 'ING', 'ING Direct');
  addPaymentMode('CA', 'Conto Arancio', 'ING', 'ING Direct');
  addPaymentMode('BING', 'Bonifico ING Direct', 'ING', 'ING Direct');
  addPaymentMode('PPL', 'PayPal', 'PPL', 'PayPal');
  addPaymentMode('SAMA', 'Saldo Amazon', 'AMA', 'Amazon');
  addCategory('Cinema', 'Intrattenimento', 'Spese personali');
  addCategory('Esselunga', 'Alimentazione e pulizia casa', 'Spese casa');
  addCategory('Stipendio', 'Stipendio', 'Entrate');
  addCategory('Giroconto', 'Giroconto', 'Giroconto');
};

const addLogSheet = (workbook) => {
  const log = workbook.addWorksheet('Log');
  log.addRow(SPESE_CASA_LOG_HEADERS);

  const expenseRow = log.addRow([]);
  expenseRow.getCell(1).value = new Date(Date.UTC(2026, 0, 1));
  expenseRow.getCell(2).value = { formula: 'A2', result: '2026-01-01' };
  expenseRow.getCell(3).value = 'Cinema';
  expenseRow.getCell(4).value = 38.5;
  expenseRow.getCell(5).value = 'CDA';
  expenseRow.getCell(6).value = {
    formula: 'XLOOKUP(...)',
    result: 'Carta di debito ING Alberto'
  };
  expenseRow.getCell(9).value = 'Cinema';
  expenseRow.getCell(10).value = {
    formula: 'XLOOKUP(...)',
    result: 'Intrattenimento'
  };
  expenseRow.getCell(11).value = {
    formula: 'XLOOKUP(...)',
    result: 'Spese personali'
  };
  expenseRow.getCell(12).value = { formula: 'ExpenseAmount', result: 38.5 };
  expenseRow.getCell(13).value = { formula: 'IncomeAmount' };

  const incomeRow = log.addRow([]);
  incomeRow.getCell(1).value = new Date(Date.UTC(2026, 0, 5));
  incomeRow.getCell(3).value = 'Stipendio';
  incomeRow.getCell(4).value = 1000;
  incomeRow.getCell(7).value = 'PPL';
  incomeRow.getCell(8).value = 'PayPal';
  incomeRow.getCell(9).value = 'Stipendio';
  incomeRow.getCell(12).value = { formula: 'ExpenseAmount' };
  incomeRow.getCell(13).value = { formula: 'IncomeAmount', result: 1000 };

  const transferRow = log.addRow([]);
  transferRow.getCell(1).value = new Date(Date.UTC(2026, 0, 8));
  transferRow.getCell(3).value = 'Giroconto';
  transferRow.getCell(4).value = 50;
  transferRow.getCell(5).value = 'CDA';
  transferRow.getCell(6).value = 'Carta di debito ING Alberto';
  transferRow.getCell(7).value = 'PPL';
  transferRow.getCell(8).value = 'PayPal';
  transferRow.getCell(9).value = 'Giroconto';
  transferRow.getCell(12).value = { formula: 'ExpenseAmount', result: 50 };
  transferRow.getCell(13).value = { formula: 'IncomeAmount', result: 50 };

  const unresolvedRow = log.addRow([]);
  unresolvedRow.getCell(1).value = new Date(Date.UTC(2026, 0, 9));
  unresolvedRow.getCell(3).value = 'Spesa senza modalità';
  unresolvedRow.getCell(4).value = 12;
  unresolvedRow.getCell(9).value = 'Esselunga';
  unresolvedRow.getCell(12).value = { formula: 'ExpenseAmount', result: 12 };

  const sameAccountTransfer = log.addRow([]);
  sameAccountTransfer.getCell(1).value = new Date(Date.UTC(2026, 0, 10));
  sameAccountTransfer.getCell(3).value = 'Giroconto stesso istituto';
  sameAccountTransfer.getCell(4).value = 20;
  sameAccountTransfer.getCell(5).value = 'CDA';
  sameAccountTransfer.getCell(6).value = 'Carta di debito ING Alberto';
  sameAccountTransfer.getCell(7).value = 'CA';
  sameAccountTransfer.getCell(8).value = 'Conto Arancio';
  sameAccountTransfer.getCell(9).value = 'Giroconto';
  sameAccountTransfer.getCell(12).value = { formula: 'ExpenseAmount', result: 20 };
  sameAccountTransfer.getCell(13).value = { formula: 'IncomeAmount', result: 20 };
};

const buildWorkbook = async ({ withSetup = true, withLog = true } = {}) => {
  const workbook = new ExcelJS.Workbook();
  if (withSetup) {
    addSetupSheet(workbook);
  }
  if (withLog) {
    addLogSheet(workbook);
  }
  return new Uint8Array(await workbook.xlsx.writeBuffer());
};

test('recognizes the Spese casa workbook and normalizes rows', async () => {
  const parsed = await parseSpeseCasaWorkbook(await buildWorkbook());
  assert.ok(parsed.accounts.includes('ING Direct'));
  assert.ok(parsed.paymentModes.some((mode) => mode.id === 'CDA'));
  assert.ok(
    parsed.categories.some((category) => category.subcategory === 'Cinema')
  );
  assert.equal(parsed.rows.length, 5);

  const expense = parsed.rows.find((row) => row.description === 'Cinema');
  assert.ok(expense);
  assert.equal(expense.status, 'Pending');
  assert.equal(expense.direction, 'Expense');
  assert.equal(expense.expenseAmount, '38.50');
  assert.equal(expense.incomeAmount, null);
  assert.equal(expense.expensePaymentModeName, 'Carta di debito ING Alberto');
  assert.equal(expense.expenseAccountName, 'ING Direct');
  assert.equal(expense.macroCategory, 'Spese personali');
  assert.equal(expense.categoryName, 'Intrattenimento');
  assert.equal(expense.subcategoryName, 'Cinema');
  assert.equal(expense.transactionDate, '2026-01-01');

  const income = parsed.rows.find((row) => row.description === 'Stipendio');
  assert.ok(income);
  assert.equal(income.status, 'Pending');
  assert.equal(income.direction, 'Income');
  assert.equal(income.incomeAmount, '1000.00');
  assert.equal(income.incomeAccountName, 'PayPal');
  assert.equal(income.incomePaymentModeName, 'PayPal');
});

test('recognizes transfer rows as linked expense and income legs', async () => {
  const parsed = await parseSpeseCasaWorkbook(await buildWorkbook());
  const transfer = parsed.rows.find((row) => row.description === 'Giroconto');
  assert.ok(transfer);
  assert.equal(transfer.status, 'Pending');
  assert.equal(transfer.isTransfer, true);
  assert.equal(transfer.direction, null);
  assert.equal(transfer.expenseAmount, '50.00');
  assert.equal(transfer.incomeAmount, '50.00');
  assert.equal(transfer.expenseAccountName, 'ING Direct');
  assert.equal(transfer.incomeAccountName, 'PayPal');
  assert.equal(transfer.subcategoryName, 'Giroconto');
});

test('flags unresolved rows for review', async () => {
  const parsed = await parseSpeseCasaWorkbook(await buildWorkbook());
  const unresolved = parsed.rows.find(
    (row) => row.description === 'Spesa senza modalità'
  );
  assert.ok(unresolved);
  assert.equal(unresolved.status, 'NeedsReview');
  assert.ok(
    unresolved.issues.includes('Modalità di pagamento uscita non riconosciuta')
  );

  const sameAccount = parsed.rows.find(
    (row) => row.description === 'Giroconto stesso istituto'
  );
  assert.ok(sameAccount);
  // The parser keeps same-account transfers pending; the upload validates
  // that both payment methods are distinct and reference the shared account.
  assert.equal(sameAccount.status, 'Pending');
  assert.ok(!sameAccount.issues.includes('Giroconto tra conti dello stesso istituto non collegabile'));
});

test('rejects workbooks without Log, Setup, or expected headers', async () => {
  await assert.rejects(
    parseSpeseCasaWorkbook(await buildWorkbook({ withLog: false })),
    UnsupportedSpeseCasaWorkbookError
  );
  await assert.rejects(
    parseSpeseCasaWorkbook(await buildWorkbook({ withSetup: false })),
    UnsupportedSpeseCasaWorkbookError
  );

  const workbook = new ExcelJS.Workbook();
  addSetupSheet(workbook);
  const log = workbook.addWorksheet('Log');
  log.addRow(['Wrong', 'Headers']);
  await assert.rejects(
    parseSpeseCasaWorkbook(new Uint8Array(await workbook.xlsx.writeBuffer())),
    UnsupportedSpeseCasaWorkbookError
  );
});
