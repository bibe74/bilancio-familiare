import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import ExcelJS from 'exceljs';
import sql from 'mssql';

const baseUrl = process.env.AUTH_TEST_URL ?? 'http://app:4321';
const origin = new URL(baseUrl).origin;
const username = process.env.APP_INITIAL_USERNAME;
const password = process.env.APP_INITIAL_PASSWORD;
if (!username || !password) {
  throw new Error(
    'APP_INITIAL_USERNAME and APP_INITIAL_PASSWORD are required for the Excel reconciliation smoke test.'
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

const movementIds = [];
let reconciliationId;
let cookie;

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

  const accountResult = await pool.request().query(`
    SELECT TOP (1) AccountId
    FROM dbo.Accounts
    WHERE IsActive = 1 AND CurrencyCode = 'EUR'
    ORDER BY AccountId;
  `);
  const accountId = accountResult.recordset[0]?.AccountId;
  assert.ok(accountId, 'Expected an active EUR account.');

  const seed = Number.parseInt(randomUUID().slice(0, 4), 16);
  const baseCents = 5000 + (seed % 20000);
  const uniqueAmount = (baseCents / 100).toFixed(2);
  const ambiguousAmount = ((baseCents + 1) / 100).toFixed(2);
  const uniqueDate = '2099-12-10';
  const ambiguousDate = '2099-12-11';
  const unmatchedDate = '2099-12-12';
  const marker = randomUUID();

  const createMovement = async (date, amount, description) => {
    const result = await pool
      .request()
      .input('accountId', sql.Int, accountId)
      .input('transactionDate', sql.Date, new Date(`${date}T00:00:00.000Z`))
      .input('amount', sql.Decimal(19, 2), amount)
      .input('description', sql.NVarChar(500), description)
      .query(`
        INSERT INTO dbo.Movements
          (AccountId, TransactionDate, Direction, Amount, Description)
        OUTPUT INSERTED.MovementId
        VALUES (@accountId, @transactionDate, 'Expense', @amount, @description);
      `);
    const id = String(result.recordset[0].MovementId);
    movementIds.push(id);
    return id;
  };

  const uniqueMovementId = await createMovement(
    uniqueDate,
    uniqueAmount,
    `Excel smoke ${marker} unique`
  );
  const ambiguousMovementIds = [
    await createMovement(
      ambiguousDate,
      ambiguousAmount,
      `Excel smoke ${marker} candidate A`
    ),
    await createMovement(
      ambiguousDate,
      ambiguousAmount,
      `Excel smoke ${marker} candidate B`
    )
  ];

  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Spese');
  sheet.addRows([
    ['Data', 'Tipo', 'Importo', 'Descrizione'],
    [uniqueDate, 'Uscita', uniqueAmount, 'Riga con corrispondenza singola'],
    [ambiguousDate, 'Uscita', ambiguousAmount, 'Riga con candidati ambigui'],
    [unmatchedDate, 'Uscita', '999,99', 'Riga senza corrispondenza'],
    ['data non valida', 'Uscita', '1,00', 'Riga incompleta']
  ]);
  const workbookBytes = new Uint8Array(await workbook.xlsx.writeBuffer());
  const fileName = `synthetic-${marker}.xlsx`;
  const upload = new FormData();
  upload.append('accountId', String(accountId));
  upload.append(
    'file',
    new Blob([workbookBytes], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    }),
    fileName
  );
  const uploaded = await postForm(
    `${baseUrl}/api/excel-reconciliations`,
    upload
  );
  assert.equal(uploaded.status, 303);
  const mappingPath = new URL(uploaded.headers.get('location'), baseUrl).pathname;
  reconciliationId = mappingPath.split('/').at(-1);
  assert.match(reconciliationId, /^\d+$/);

  const mappingPage = await fetch(new URL(mappingPath, baseUrl), {
    headers: { cookie }
  });
  assert.equal(mappingPage.status, 200);
  assert.match(await mappingPage.text(), /Mappa le colonne/);

  const mappingForm = new FormData();
  mappingForm.append('action', 'map');
  mappingForm.append('sheetIndex', '0');
  mappingForm.append('dateColumn', '0');
  mappingForm.append('directionColumn', '1');
  mappingForm.append('amountColumn', '2');
  mappingForm.append('descriptionColumn', '3');
  const mapped = await postForm(
    `${baseUrl}/api/excel-reconciliations/${reconciliationId}`,
    mappingForm
  );
  assert.equal(mapped.status, 303);

  const rowsResult = await pool
    .request()
    .input('reconciliationId', sql.BigInt, reconciliationId)
    .query(`
      SELECT
        ExcelReconciliationRowId,
        RowNumber,
        Status,
        TransactionDate,
        Direction,
        Amount,
        Description
      FROM dbo.ExcelReconciliationRows
      WHERE ExcelReconciliationId = @reconciliationId
      ORDER BY RowNumber;
    `);
  const rows = rowsResult.recordset.map((row) => ({
    id: String(row.ExcelReconciliationRowId),
    rowNumber: row.RowNumber,
    status: row.Status
  }));
  assert.equal(rows.length, 4);
  assert.deepEqual(rows.map((row) => row.status), [
    'NeedsReview',
    'NeedsReview',
    'NeedsReview',
    'InvalidData'
  ]);

  const candidateResult = await pool
    .request()
    .input('accountId', sql.Int, accountId)
    .input('reconciliationId', sql.BigInt, reconciliationId)
    .query(`
      SELECT reconciliationRow.RowNumber, movement.MovementId
      FROM dbo.ExcelReconciliationRows AS reconciliationRow
      INNER JOIN dbo.Movements AS movement
        ON movement.AccountId = @accountId
       AND movement.TransactionDate = reconciliationRow.TransactionDate
       AND movement.Direction = reconciliationRow.Direction
       AND movement.Amount = reconciliationRow.Amount
      WHERE reconciliationRow.ExcelReconciliationId = @reconciliationId
        AND reconciliationRow.Status = 'NeedsReview'
      ORDER BY reconciliationRow.RowNumber, movement.MovementId;
    `);
  const candidatesByRow = new Map();
  for (const candidate of candidateResult.recordset) {
    const candidates = candidatesByRow.get(candidate.RowNumber) ?? [];
    candidates.push(String(candidate.MovementId));
    candidatesByRow.set(candidate.RowNumber, candidates);
  }
  assert.deepEqual(candidatesByRow.get(2), [uniqueMovementId]);
  assert.deepEqual(
    new Set(candidatesByRow.get(3)),
    new Set(ambiguousMovementIds)
  );
  assert.equal(candidatesByRow.has(4), false);

  const incompleteForm = new FormData();
  incompleteForm.append('action', 'confirm');
  for (const row of rows.slice(0, -1)) {
    incompleteForm.append('rowId', row.id);
    incompleteForm.append('decision', row.rowNumber === 2 ? `match:${uniqueMovementId}` : 'none');
  }
  const incompleteResponse = await postForm(
    `${baseUrl}/api/excel-reconciliations/${reconciliationId}`,
    incompleteForm
  );
  assert.equal(incompleteResponse.status, 409);

  const choices = new Map([
    [2, `match:${uniqueMovementId}`],
    [3, `match:${ambiguousMovementIds[1]}`],
    [4, 'none'],
    [5, 'exclude']
  ]);
  const confirmForm = new FormData();
  confirmForm.append('action', 'confirm');
  for (const row of rows) {
    confirmForm.append('rowId', row.id);
    confirmForm.append('decision', choices.get(row.rowNumber));
  }
  const confirmed = await postForm(
    `${baseUrl}/api/excel-reconciliations/${reconciliationId}`,
    confirmForm
  );
  assert.equal(confirmed.status, 303);

  const finalResult = await pool
    .request()
    .input('reconciliationId', sql.BigInt, reconciliationId)
    .query(`
      SELECT Status, MovementId
      FROM dbo.ExcelReconciliationRows
      WHERE ExcelReconciliationId = @reconciliationId
      ORDER BY RowNumber;
    `);
  assert.deepEqual(
    finalResult.recordset.map((row) => ({
      status: row.Status,
      movementId: row.MovementId === null ? null : String(row.MovementId)
    })),
    [
      { status: 'Matched', movementId: uniqueMovementId },
      { status: 'Matched', movementId: ambiguousMovementIds[1] },
      { status: 'NoMatch', movementId: null },
      { status: 'Excluded', movementId: null }
    ]
  );
  const finalPage = await fetch(new URL(confirmed.headers.get('location'), baseUrl), {
    headers: { cookie }
  });
  assert.equal(finalPage.status, 200);
  assert.match(await finalPage.text(), /Riconciliazione confermata/);

  console.info('Excel reconciliation smoke test passed.');
} finally {
  try {
    if (reconciliationId) {
      await pool
        .request()
        .input('reconciliationId', sql.BigInt, reconciliationId)
        .query(`
          DELETE FROM dbo.ExcelReconciliationRows
          WHERE ExcelReconciliationId = @reconciliationId;
          DELETE FROM dbo.ExcelReconciliations
          WHERE ExcelReconciliationId = @reconciliationId;
        `);
    }
    for (const movementId of movementIds) {
      await pool
        .request()
        .input('movementId', sql.BigInt, movementId)
        .query(`
          DELETE FROM dbo.MovementAllocations WHERE MovementId = @movementId;
          DELETE FROM dbo.Movements WHERE MovementId = @movementId;
        `);
    }
  } finally {
    await pool.close();
  }
}
