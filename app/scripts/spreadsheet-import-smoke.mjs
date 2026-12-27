import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import ExcelJS from 'exceljs';
import sql from 'mssql';
import { SPESE_CASA_LOG_HEADERS } from '../shared/spese-casa-workbook.mjs';

const baseUrl = process.env.AUTH_TEST_URL ?? 'http://app:4321';
const origin = new URL(baseUrl).origin;
const username = process.env.APP_INITIAL_USERNAME;
const password = process.env.APP_INITIAL_PASSWORD;
if (!username || !password) {
  throw new Error(
    'APP_INITIAL_USERNAME and APP_INITIAL_PASSWORD are required for the spreadsheet import smoke test.'
  );
}

const pool = await new sql.ConnectionPool({
  server: process.env.DB_SERVER,
  port: Number(process.env.DB_PORT),
  database: process.env.DB_NAME,
  user: process.env.DB_USER ?? 'bilancio_app',
  password: process.env.DB_PASSWORD ?? process.env.APP_DB_PASSWORD,
  options: {
    encrypt: false,
    trustServerCertificate: true
  }
}).connect();

const suffix = randomUUID().slice(0, 8);
const keepData = process.env.KEEP_SPREADSHEET_SMOKE_DATA === '1';
const macroExp = `MacroExp ${suffix}`;
const catExp = `CatExp ${suffix}`;
const subExp = `SubExp ${suffix}`;
const macroInc = `MacroInc ${suffix}`;
const catInc = `CatInc ${suffix}`;
const subInc = `SubInc ${suffix}`;
const macroGiro = `MacroGiro ${suffix}`;
const catGiro = `CatGiro ${suffix}`;
const subGiro = `SubGiro ${suffix}`;
const macroExcl = `MacroExcl ${suffix}`;
const catExcl = `CatExcl ${suffix}`;
const subExcl = `SubExcl ${suffix}`;

const smokeAccountName = `Spese casa conto ${suffix}`;
const smokeMethodAName = `Spese casa metodo A ${suffix}`;
const smokeMethodBName = `Spese casa metodo B ${suffix}`;
const descriptions = {
  expense: `Spesa test ${suffix}`,
  income: `Entrata test ${suffix}`,
  transfer: `Giroconto test ${suffix}`,
  sameAccountTransfer: `Giroconto stesso conto test ${suffix}`,
  invalidSameAccountTransfer: `Giroconto stesso conto non valido ${suffix}`,
  excluded: `Da escludere ${suffix}`
};
let smokeAccountId = null;
const smokePaymentMethodIds = [];

let cookie;
const importIds = [];
const preExistingContanti = await pool
  .request()
  .query("SELECT COUNT(*) AS Count FROM dbo.Accounts WHERE Name = N'Contanti';");
const shouldCleanupContanti = preExistingContanti.recordset[0].Count === 0;

const addSetup = (workbook) => {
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
  const addRow = (values) => {
    const row = setup.addRow([]);
    for (const [column, value] of Object.entries(values)) {
      row.getCell(Number(column)).value = value;
    }
  };
  addRow({ 1: 'ING', 2: 'ING Direct' });
  addRow({ 1: 'CON', 2: 'Contanti' });
  addRow({ 4: 'CDA', 5: 'Carta di debito ING Alberto', 6: 'ING', 7: 'ING Direct' });
  addRow({ 4: 'CON', 5: 'Contanti', 6: 'CON', 7: 'Contanti' });
  if (smokeAccountId !== null) {
    addRow({ 1: 'SMK', 2: smokeAccountName });
    addRow({ 4: 'SMA', 5: smokeMethodAName, 6: 'SMK', 7: smokeAccountName });
    addRow({ 4: 'SMB', 5: smokeMethodBName, 6: 'SMK', 7: smokeAccountName });
  }
  addRow({ 9: subExp, 10: catExp, 11: macroExp });
  addRow({ 9: subInc, 10: catInc, 11: macroInc });
  addRow({ 9: subGiro, 10: catGiro, 11: macroGiro });
  addRow({ 9: subExcl, 10: catExcl, 11: macroExcl });
};

const addLog = (workbook) => {
  const log = workbook.addWorksheet('Log');
  log.addRow(SPESE_CASA_LOG_HEADERS);
  const addRow = (values) => {
    const row = log.addRow([]);
    for (const [column, value] of Object.entries(values)) {
      row.getCell(Number(column)).value = value;
    }
  };
  const date = (day) => new Date(Date.UTC(2099, 11, day));
  addRow({
    1: date(28),
    2: date(28),
    3: descriptions.expense,
    4: 12.34,
    5: 'CDA',
    6: 'Carta di debito ING Alberto',
    9: subExp,
    10: catExp,
    11: macroExp,
    12: 12.34
  });
  addRow({
    1: date(29),
    2: date(29),
    3: descriptions.income,
    4: 234.56,
    7: 'CON',
    8: 'Contanti',
    9: subInc,
    10: catInc,
    11: macroInc,
    13: 234.56
  });
  addRow({
    1: date(30),
    2: date(30),
    3: descriptions.transfer,
    4: 55.55,
    5: 'CDA',
    6: 'Carta di debito ING Alberto',
    7: 'CON',
    8: 'Contanti',
    9: subGiro,
    10: catGiro,
    11: macroGiro,
    12: 55.55,
    13: 55.55
  });
  if (smokeAccountId !== null) {
    addRow({
      1: date(30),
      2: date(30),
      3: descriptions.sameAccountTransfer,
      4: 77.77,
      5: 'SMA',
      6: smokeMethodAName,
      7: 'SMB',
      8: smokeMethodBName,
      9: subGiro,
      10: catGiro,
      11: macroGiro,
      12: 77.77,
      13: 77.77
    });
  }
  addRow({
    1: date(31),
    2: date(31),
    3: descriptions.excluded,
    4: 7.77,
    5: 'CDA',
    6: 'Carta di debito ING Alberto',
    9: subExcl,
    10: catExcl,
    11: macroExcl,
    12: 7.77
  });
};

const buildWorkbook = async () => {
  const workbook = new ExcelJS.Workbook();
  addSetup(workbook);
  addLog(workbook);
  return new Uint8Array(await workbook.xlsx.writeBuffer());
};

const postForm = (url, form) =>
  fetch(url, {
    method: 'POST',
    redirect: 'manual',
    headers: { cookie, origin },
    body: form
  });

try {
  const login = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    redirect: 'manual',
    headers: {
      origin,
      'content-type': 'application/x-www-form-urlencoded'
    },
    body: new URLSearchParams({ username, password })
  });
  assert.equal(login.status, 303);
  const sessionCookie = login
    .headers
    .getSetCookie()
    .find((value) => value.startsWith('bilancio_session='));
  assert.ok(sessionCookie);
  cookie = sessionCookie.split(';', 1)[0];

  const member = await pool
    .request()
    .query('SELECT TOP (1) MemberId FROM dbo.Members ORDER BY MemberId;');
  const memberId = member.recordset[0].MemberId;
  const accountResponse = await postForm(
    `${baseUrl}/api/accounts`,
    new URLSearchParams({
      action: 'create',
      name: smokeAccountName,
      bankName: 'Banca smoke',
      currencyCode: 'EUR',
      openingBalance: '0',
      holderMemberIds: String(memberId),
      primaryHolderMemberId: String(memberId)
    })
  );
  assert.equal(accountResponse.status, 303, await accountResponse.text());
  const smokeAccountResult = await pool
    .request()
    .input('name', sql.NVarChar(120), smokeAccountName)
    .query('SELECT AccountId FROM dbo.Accounts WHERE Name = @name;');
  smokeAccountId = smokeAccountResult.recordset[0]?.AccountId;
  assert.ok(smokeAccountId);
  for (const methodName of [smokeMethodAName, smokeMethodBName]) {
    const methodResponse = await postForm(
      `${baseUrl}/api/payment-methods`,
      new URLSearchParams({
        action: 'create',
        name: methodName,
        accountId: String(smokeAccountId)
      })
    );
    assert.equal(methodResponse.status, 303, await methodResponse.text());
    const methodResult = await pool
      .request()
      .input('name', sql.NVarChar(80), methodName)
      .query(
        'SELECT PaymentMethodId FROM dbo.PaymentMethods WHERE Name = @name;'
      );
    smokePaymentMethodIds.push(methodResult.recordset[0].PaymentMethodId);
  }

  const workbookBytes = await buildWorkbook();
  const fileName = `spese-casa-${suffix}.xlsx`;
  const upload = new FormData();
  upload.append(
    'file',
    new Blob([workbookBytes], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    }),
    fileName
  );
  const uploaded = await postForm(`${baseUrl}/api/spreadsheet-imports`, upload);
  assert.equal(uploaded.status, 303);
  const previewPath = new URL(uploaded.headers.get('location'), baseUrl).pathname;
  const importId = previewPath.split('/').at(-1);
  assert.match(importId, /^\d+$/);
  importIds.push(importId);

  const duplicateUpload = new FormData();
  duplicateUpload.append(
    'file',
    new Blob([workbookBytes], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    }),
    `duplicate-${fileName}`
  );
  const duplicateResponse = await postForm(
    `${baseUrl}/api/spreadsheet-imports`,
    duplicateUpload
  );
  assert.equal(duplicateResponse.status, 303);
  const duplicateLocation = new URL(
    duplicateResponse.headers.get('location'),
    baseUrl
  );
  assert.equal(duplicateLocation.pathname, '/imports');
  assert.equal(
    duplicateLocation.searchParams.get('spreadsheetDuplicate'),
    importId
  );
  const duplicateNotice = await fetch(duplicateLocation, {
    headers: { cookie }
  });
  assert.equal(duplicateNotice.status, 200);
  assert.match(await duplicateNotice.text(), /già stato caricato/);

  const preview = await fetch(`${baseUrl}${previewPath}`, {
    headers: { cookie }
  });
  assert.equal(preview.status, 200);
  const previewHtml = await preview.text();
  assert.match(previewHtml, new RegExp(descriptions.expense));
  assert.match(previewHtml, /Giroconto/);
  assert.match(previewHtml, /Escludi/);

  const rowsResult = await pool
    .request()
    .input('spreadsheetImportId', sql.BigInt, importId)
    .query(`
      SELECT
        SpreadsheetImportRowId,
        CONVERT(char(10), TransactionDate, 23) AS TransactionDate,
        Description,
        Status,
        IsTransfer,
        CONVERT(varchar(50), ExpenseAmount) AS ExpenseAmount,
        CONVERT(varchar(50), IncomeAmount) AS IncomeAmount,
        ExpenseAccountName,
        IncomeAccountName,
        MacroCategory,
        CategoryName,
        SubcategoryName,
        ReviewMessage
      FROM dbo.SpreadsheetImportRows
      WHERE SpreadsheetImportId = @spreadsheetImportId
      ORDER BY RowNumber;
    `);
  assert.equal(rowsResult.recordset.length, 5);
  for (const row of rowsResult.recordset) {
    assert.equal(row.Status, 'Pending', row.ReviewMessage ?? '');
  }
  const stagedSameAccountRow = rowsResult.recordset.find(
    (row) => row.Description === descriptions.sameAccountTransfer
  );
  assert.ok(stagedSameAccountRow);
  assert.equal(stagedSameAccountRow.ExpenseAccountName, smokeAccountName);
  assert.equal(stagedSameAccountRow.IncomeAccountName, smokeAccountName);

  const reviewForm = new FormData();
  reviewForm.append('action', 'confirm');
  for (const row of rowsResult.recordset) {
    reviewForm.append('rowId', String(row.SpreadsheetImportRowId));
    reviewForm.append('transactionDate', row.TransactionDate);
    reviewForm.append('description', row.Description);
    reviewForm.append(
      'rowStatus',
      row.Description === descriptions.excluded ? 'Excluded' : 'Pending'
    );
  }
  const confirmed = await postForm(
    `${baseUrl}/api/spreadsheet-imports/${importId}`,
    reviewForm
  );
  assert.equal(confirmed.status, 303);

  const confirmedResult = await pool
    .request()
    .input('spreadsheetImportId', sql.BigInt, importId)
    .query(`
      SELECT
        statementImport.Status AS ImportStatus,
        rowRow.Status AS RowStatus,
        rowRow.Description,
        rowRow.IsTransfer,
        rowRow.ExpenseMovementId,
        rowRow.IncomeMovementId
      FROM dbo.SpreadsheetImports AS statementImport
      INNER JOIN dbo.SpreadsheetImportRows AS rowRow
        ON rowRow.SpreadsheetImportId = statementImport.SpreadsheetImportId
      WHERE statementImport.SpreadsheetImportId = @spreadsheetImportId
      ORDER BY rowRow.RowNumber;
    `);
  assert.equal(confirmedResult.recordset.length, 5);
  assert.equal(confirmedResult.recordset[0].ImportStatus, 'Confirmed');
  const byDescription = new Map(
    confirmedResult.recordset.map((row) => [row.Description, row])
  );
  const expenseRow = byDescription.get(descriptions.expense);
  const incomeRow = byDescription.get(descriptions.income);
  const transferRow = byDescription.get(descriptions.transfer);
  const sameAccountTransferRow = byDescription.get(
    descriptions.sameAccountTransfer
  );
  const excludedRow = byDescription.get(descriptions.excluded);
  assert.ok(expenseRow.ExpenseMovementId);
  assert.equal(expenseRow.IncomeMovementId, null);
  assert.ok(incomeRow.IncomeMovementId);
  assert.equal(incomeRow.ExpenseMovementId, null);
  assert.ok(transferRow.ExpenseMovementId);
  assert.ok(transferRow.IncomeMovementId);
  assert.ok(sameAccountTransferRow.ExpenseMovementId);
  assert.ok(sameAccountTransferRow.IncomeMovementId);
  assert.equal(excludedRow.RowStatus, 'Excluded');
  assert.equal(excludedRow.ExpenseMovementId, null);
  assert.equal(excludedRow.IncomeMovementId, null);

  const movementResult = await pool
    .request()
    .input('spreadsheetImportId', sql.BigInt, importId)
    .query(`
      SELECT
        movement.MovementId,
        movement.Direction,
        CONVERT(varchar(50), movement.Amount) AS Amount,
        movement.Description,
        account.Name AS AccountName,
        allocation.CategoryId,
        allocation.ScopeId,
        CONVERT(varchar(50), allocation.Amount) AS AllocatedAmount,
        category.Name AS CategoryName,
        category.Direction AS CategoryDirection
      FROM dbo.SpreadsheetImportRows AS rowRow
      INNER JOIN dbo.Movements AS movement
        ON movement.MovementId = rowRow.ExpenseMovementId
        OR movement.MovementId = rowRow.IncomeMovementId
      INNER JOIN dbo.Accounts AS account
        ON account.AccountId = movement.AccountId
      LEFT JOIN dbo.MovementAllocations AS allocation
        ON allocation.MovementId = movement.MovementId
      LEFT JOIN dbo.Categories AS category
        ON category.CategoryId = allocation.CategoryId
      WHERE rowRow.SpreadsheetImportId = @spreadsheetImportId;
    `);
  assert.equal(movementResult.recordset.length, 6);
  for (const movement of movementResult.recordset) {
    assert.ok(movement.CategoryId, `Movement ${movement.MovementId} has no allocation`);
    assert.ok(movement.ScopeId, `Movement ${movement.MovementId} has no scope`);
    assert.equal(movement.Amount, movement.AllocatedAmount);
    assert.equal(movement.CategoryDirection, movement.Direction);
  }
  const expenseMovement = movementResult.recordset.find(
    (movement) => movement.Description === descriptions.expense
  );
  assert.equal(expenseMovement.Amount, '12.34');
  assert.equal(expenseMovement.CategoryName, subExp);

  const incomeMovement = movementResult.recordset.find(
    (movement) => movement.Description === descriptions.income
  );
  assert.equal(incomeMovement.Amount, '234.56');
  assert.equal(incomeMovement.AccountName, 'Contanti');

  const sameAccountMovements = movementResult.recordset.filter(
    (movement) => movement.Description === descriptions.sameAccountTransfer
  );
  assert.equal(sameAccountMovements.length, 2);
  for (const movement of sameAccountMovements) {
    assert.equal(movement.AccountName, smokeAccountName);
  }

  const transferCheck = await pool
    .request()
    .input('spreadsheetImportId', sql.BigInt, importId)
    .query(`
      SELECT
        COUNT(*) AS TransferCount,
        (SELECT COUNT(*)
         FROM dbo.InternalTransfers AS transfer
         INNER JOIN dbo.SpreadsheetImportRows AS rowRow
           ON rowRow.ExpenseMovementId = transfer.ExpenseMovementId
          AND rowRow.IncomeMovementId = transfer.IncomeMovementId
         INNER JOIN dbo.v_BudgetMovements AS budgetMovement
           ON budgetMovement.MovementId IN (
             transfer.ExpenseMovementId,
             transfer.IncomeMovementId
           )
         WHERE rowRow.SpreadsheetImportId = @spreadsheetImportId) AS BudgetCount
      FROM dbo.InternalTransfers AS transfer
      INNER JOIN dbo.SpreadsheetImportRows AS rowRow
        ON rowRow.ExpenseMovementId = transfer.ExpenseMovementId
       AND rowRow.IncomeMovementId = transfer.IncomeMovementId
      WHERE rowRow.SpreadsheetImportId = @spreadsheetImportId;
    `);
  assert.equal(transferCheck.recordset[0].TransferCount, 2);
  assert.equal(transferCheck.recordset[0].BudgetCount, 0);

  const duplicateWorkbook = new ExcelJS.Workbook();
  addSetup(duplicateWorkbook);
  const duplicateLog = duplicateWorkbook.addWorksheet('Log');
  duplicateLog.addRow(SPESE_CASA_LOG_HEADERS);
  const duplicateRow = duplicateLog.addRow([]);
  duplicateRow.getCell(1).value = new Date(Date.UTC(2099, 11, 28));
  duplicateRow.getCell(3).value = `Duplicato test ${suffix}`;
  duplicateRow.getCell(4).value = 12.34;
  duplicateRow.getCell(5).value = 'CDA';
  duplicateRow.getCell(6).value = 'Carta di debito ING Alberto';
  duplicateRow.getCell(9).value = subExp;
  duplicateRow.getCell(10).value = catExp;
  duplicateRow.getCell(11).value = macroExp;
  duplicateRow.getCell(12).value = 12.34;
  const duplicateCandidateForm = new FormData();
  duplicateCandidateForm.append(
    'file',
    new Blob([new Uint8Array(await duplicateWorkbook.xlsx.writeBuffer())], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    }),
    `duplicato-${suffix}.xlsx`
  );
  const duplicateCandidateResponse = await postForm(
    `${baseUrl}/api/spreadsheet-imports`,
    duplicateCandidateForm
  );
  assert.equal(duplicateCandidateResponse.status, 303);
  const duplicateCandidatePath = new URL(
    duplicateCandidateResponse.headers.get('location'),
    baseUrl
  ).pathname;
  const duplicateCandidateImportId = duplicateCandidatePath.split('/').at(-1);
  assert.match(duplicateCandidateImportId, /^\d+$/);
  importIds.push(duplicateCandidateImportId);

  const duplicateRows = await pool
    .request()
    .input('spreadsheetImportId', sql.BigInt, duplicateCandidateImportId)
    .query(`
      SELECT
        SpreadsheetImportRowId,
        CONVERT(char(10), TransactionDate, 23) AS TransactionDate,
        Description,
        Status,
        ReviewMessage
      FROM dbo.SpreadsheetImportRows
      WHERE SpreadsheetImportId = @spreadsheetImportId;
    `);
  assert.equal(duplicateRows.recordset.length, 1);
  assert.equal(duplicateRows.recordset[0].Status, 'NeedsReview');
  assert.match(
    duplicateRows.recordset[0].ReviewMessage,
    /Possibile duplicato/
  );
  const duplicatePreview = await fetch(`${baseUrl}${duplicateCandidatePath}`, {
    headers: { cookie }
  });
  assert.equal(duplicatePreview.status, 200);
  assert.match(await duplicatePreview.text(), /Possibile duplicato/);

  const duplicateConfirmForm = (status) => {
    const form = new FormData();
    form.append('action', 'confirm');
    form.append('rowId', String(duplicateRows.recordset[0].SpreadsheetImportRowId));
    form.append('transactionDate', duplicateRows.recordset[0].TransactionDate);
    form.append('description', duplicateRows.recordset[0].Description);
    form.append('rowStatus', status);
    return form;
  };
  const unresolvedDuplicate = await postForm(
    `${baseUrl}/api/spreadsheet-imports/${duplicateCandidateImportId}`,
    duplicateConfirmForm('NeedsReview')
  );
  assert.equal(unresolvedDuplicate.status, 409);
  const pendingDuplicate = await postForm(
    `${baseUrl}/api/spreadsheet-imports/${duplicateCandidateImportId}`,
    duplicateConfirmForm('Pending')
  );
  assert.equal(pendingDuplicate.status, 409);

  const invalidSameAccountWorkbook = new ExcelJS.Workbook();
  addSetup(invalidSameAccountWorkbook);
  const invalidSameAccountLog =
    invalidSameAccountWorkbook.addWorksheet('Log');
  invalidSameAccountLog.addRow(SPESE_CASA_LOG_HEADERS);
  const invalidSameAccountRow = invalidSameAccountLog.addRow([]);
  invalidSameAccountRow.getCell(1).value = new Date(Date.UTC(2099, 11, 30));
  invalidSameAccountRow.getCell(2).value = new Date(Date.UTC(2099, 11, 30));
  invalidSameAccountRow.getCell(3).value =
    descriptions.invalidSameAccountTransfer;
  invalidSameAccountRow.getCell(4).value = 66.66;
  invalidSameAccountRow.getCell(5).value = 'SMA';
  invalidSameAccountRow.getCell(6).value = smokeMethodAName;
  invalidSameAccountRow.getCell(7).value = 'SMA';
  invalidSameAccountRow.getCell(8).value = smokeMethodAName;
  invalidSameAccountRow.getCell(9).value = subGiro;
  invalidSameAccountRow.getCell(10).value = catGiro;
  invalidSameAccountRow.getCell(11).value = macroGiro;
  invalidSameAccountRow.getCell(12).value = 66.66;
  invalidSameAccountRow.getCell(13).value = 66.66;
  const invalidSameAccountForm = new FormData();
  invalidSameAccountForm.append(
    'file',
    new Blob(
      [new Uint8Array(await invalidSameAccountWorkbook.xlsx.writeBuffer())],
      {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      }
    ),
    `invalid-same-account-${suffix}.xlsx`
  );
  const invalidSameAccountUpload = await postForm(
    `${baseUrl}/api/spreadsheet-imports`,
    invalidSameAccountForm
  );
  assert.equal(invalidSameAccountUpload.status, 303);
  const invalidSameAccountPath = new URL(
    invalidSameAccountUpload.headers.get('location'),
    baseUrl
  ).pathname;
  const invalidSameAccountImportId = invalidSameAccountPath
    .split('/')
    .at(-1);
  assert.match(invalidSameAccountImportId, /^\d+$/);
  importIds.push(invalidSameAccountImportId);
  const invalidSameAccountRows = await pool
    .request()
    .input(
      'spreadsheetImportId',
      sql.BigInt,
      invalidSameAccountImportId
    )
    .query(`
      SELECT
        SpreadsheetImportRowId,
        CONVERT(char(10), TransactionDate, 23) AS TransactionDate,
        Description,
        Status,
        ExpenseAccountName,
        IncomeAccountName,
        ReviewMessage
      FROM dbo.SpreadsheetImportRows
      WHERE SpreadsheetImportId = @spreadsheetImportId;
    `);
  assert.equal(invalidSameAccountRows.recordset.length, 1);
  const invalidSameAccountStaged = invalidSameAccountRows.recordset[0];
  assert.equal(invalidSameAccountStaged.Status, 'NeedsReview');
  assert.match(
    invalidSameAccountStaged.ReviewMessage,
    /Giroconto sullo stesso conto non collegabile/
  );
  assert.equal(invalidSameAccountStaged.ExpenseAccountName, smokeAccountName);
  assert.equal(invalidSameAccountStaged.IncomeAccountName, smokeAccountName);
  const invalidSameAccountPreview = await fetch(
    `${baseUrl}${invalidSameAccountPath}`,
    { headers: { cookie } }
  );
  assert.equal(invalidSameAccountPreview.status, 200);
  assert.match(
    await invalidSameAccountPreview.text(),
    /Giroconto sullo stesso conto non collegabile/
  );
  const invalidSameAccountConfirmForm = new FormData();
  invalidSameAccountConfirmForm.append('action', 'confirm');
  invalidSameAccountConfirmForm.append(
    'rowId',
    String(invalidSameAccountStaged.SpreadsheetImportRowId)
  );
  invalidSameAccountConfirmForm.append(
    'transactionDate',
    invalidSameAccountStaged.TransactionDate
  );
  invalidSameAccountConfirmForm.append(
    'description',
    invalidSameAccountStaged.Description
  );
  invalidSameAccountConfirmForm.append('rowStatus', 'Pending');
  const invalidSameAccountConfirm = await postForm(
    `${baseUrl}/api/spreadsheet-imports/${invalidSameAccountImportId}`,
    invalidSameAccountConfirmForm
  );
  assert.equal(invalidSameAccountConfirm.status, 409);

  const unsupportedWorkbook = new ExcelJS.Workbook();
  const unsupportedSheet = unsupportedWorkbook.addWorksheet('Altro');
  unsupportedSheet.addRow(['Colonna']);
  unsupportedSheet.addRow(['valore']);
  const unsupportedForm = new FormData();
  unsupportedForm.append(
    'file',
    new Blob([new Uint8Array(await unsupportedWorkbook.xlsx.writeBuffer())], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    }),
    `unsupported-${suffix}.xlsx`
  );
  const unsupported = await postForm(
    `${baseUrl}/api/spreadsheet-imports`,
    unsupportedForm
  );
  assert.equal(unsupported.status, 422);

  if (keepData) {
    console.log(
      `Kept spreadsheet test data: suffix=${suffix}, imports=${importIds.join(',')}`
    );
  }
  console.log('Spreadsheet import smoke test passed.');
} finally {
  if (
    !keepData &&
    (importIds.length > 0 ||
      smokePaymentMethodIds.length > 0 ||
      smokeAccountId !== null)
  ) {
    const transaction = new sql.Transaction(pool);
    await transaction.begin();
    try {
      for (const importId of importIds) {
        await transaction
          .request()
          .input('spreadsheetImportId', sql.BigInt, importId)
          .query(`
            DECLARE @movementIds TABLE (MovementId bigint NOT NULL);

            INSERT INTO @movementIds (MovementId)
            SELECT ExpenseMovementId
            FROM dbo.SpreadsheetImportRows
            WHERE SpreadsheetImportId = @spreadsheetImportId
              AND ExpenseMovementId IS NOT NULL;

            INSERT INTO @movementIds (MovementId)
            SELECT IncomeMovementId
            FROM dbo.SpreadsheetImportRows
            WHERE SpreadsheetImportId = @spreadsheetImportId
              AND IncomeMovementId IS NOT NULL;

            UPDATE dbo.SpreadsheetImportRows
            SET Status = 'Excluded',
                ExpenseMovementId = NULL,
                IncomeMovementId = NULL
            WHERE SpreadsheetImportId = @spreadsheetImportId
              AND (ExpenseMovementId IS NOT NULL
                OR IncomeMovementId IS NOT NULL);

            DELETE FROM dbo.InternalTransfers
            WHERE ExpenseMovementId IN (SELECT MovementId FROM @movementIds)
               OR IncomeMovementId IN (SELECT MovementId FROM @movementIds);

            DELETE FROM dbo.MovementAllocations
            WHERE MovementId IN (SELECT MovementId FROM @movementIds);

            DELETE FROM dbo.Movements
            WHERE MovementId IN (SELECT MovementId FROM @movementIds);

            DELETE FROM dbo.SpreadsheetImportRows
            WHERE SpreadsheetImportId = @spreadsheetImportId;
            DELETE FROM dbo.SpreadsheetImports
            WHERE SpreadsheetImportId = @spreadsheetImportId;
          `);
      }
      const categoryNames = [
        [subExp, subInc, subGiro, subExcl],
        [catExp, catInc, catGiro, catExcl],
        [macroExp, macroInc, macroGiro, macroExcl]
      ];
      for (const names of categoryNames) {
        for (const name of names) {
          await transaction
            .request()
            .input('name', sql.NVarChar(100), name)
            .query('DELETE FROM dbo.Categories WHERE Name = @name;');
        }
      }
      if (shouldCleanupContanti) {
        await transaction.request().query(`
          DELETE FROM dbo.Accounts
          WHERE Name = N'Contanti'
            AND NOT EXISTS (
              SELECT 1 FROM dbo.Movements
              WHERE Movements.AccountId = Accounts.AccountId
            );
        `);
      }
      for (const paymentMethodId of smokePaymentMethodIds) {
        await transaction
          .request()
          .input('paymentMethodId', sql.Int, paymentMethodId)
          .query(
            'DELETE FROM dbo.PaymentMethods WHERE PaymentMethodId = @paymentMethodId;'
          );
      }
      if (smokeAccountId !== null) {
        await transaction
          .request()
          .input('accountId', sql.Int, smokeAccountId)
          .query(`
            DELETE FROM dbo.AccountHolders
            WHERE AccountId = @accountId;
            DELETE FROM dbo.Accounts
            WHERE AccountId = @accountId
              AND NOT EXISTS (
                SELECT 1 FROM dbo.PaymentMethods
                WHERE AccountId = @accountId
              )
              AND NOT EXISTS (
                SELECT 1 FROM dbo.Movements
                WHERE AccountId = @accountId
              );
          `);
      }
      await transaction.commit();
    } catch (error) {
      await transaction.rollback();
      throw error;
    }
  }
  await pool.close();
}
