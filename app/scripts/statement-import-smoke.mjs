import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import sql from 'mssql';

const baseUrl = process.env.AUTH_TEST_URL ?? 'http://app:4321';
const origin = new URL(baseUrl).origin;
const username = process.env.APP_INITIAL_USERNAME;
const password = process.env.APP_INITIAL_PASSWORD;
if (!username || !password) {
  throw new Error(
    'APP_INITIAL_USERNAME and APP_INITIAL_PASSWORD are required for the statement import smoke test.'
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

const importIds = [];
let createdCategoryId = null;
let cookie;

const makePdf = (items) => {
  const escapePdfString = (value) =>
    value.replaceAll('\\', '\\\\').replaceAll('(', '\\(').replaceAll(')', '\\)');
  const stream = Buffer.from(
    items
      .map(
        ({ x, y, text }) =>
          `BT /F1 10 Tf ${x} ${y} Td (${escapePdfString(text)}) Tj ET`
      )
      .join('\n') + '\n',
    'ascii'
  );
  const objects = [
    Buffer.from('1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n', 'ascii'),
    Buffer.from('2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n', 'ascii'),
    Buffer.from(
      '3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >> endobj\n',
      'ascii'
    ),
    Buffer.from(
      '4 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >> endobj\n',
      'ascii'
    ),
    Buffer.concat([
      Buffer.from(`5 0 obj << /Length ${stream.length} >>\nstream\n`, 'ascii'),
      stream,
      Buffer.from('endstream\nendobj\n', 'ascii')
    ])
  ];
  const chunks = [Buffer.from('%PDF-1.4\n', 'ascii')];
  const offsets = [0];
  let length = chunks[0].length;
  for (const object of objects) {
    offsets.push(length);
    chunks.push(object);
    length += object.length;
  }
  const crossReferenceOffset = length;
  const crossReference = [
    `xref\n0 ${objects.length + 1}\n`,
    '0000000000 65535 f \n',
    ...offsets.slice(1).map((offset) => `${offset.toString().padStart(10, '0')} 00000 n \n`),
    `trailer << /Size ${objects.length + 1} /Root 1 0 R >>\n`,
    `startxref\n${crossReferenceOffset}\n%%EOF\n`
  ].join('');
  chunks.push(Buffer.from(crossReference, 'ascii'));
  return Buffer.concat(chunks);
};

const makeForm = (rows, action) => {
  const form = new FormData();
  form.append('action', action);
  for (const row of rows) {
    form.append('rowId', row.id);
    form.append('transactionDate', row.transactionDate);
    form.append('direction', row.direction);
    form.append('amount', row.amount);
    form.append('description', row.description);
    form.append('rowStatus', row.status);
    form.append('categoryId', row.categoryId ?? '');
    form.append('paymentMethodId', row.paymentMethodId ?? '');
  }
  return form;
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

  const accountResult = await pool.request().query(`
    SELECT TOP (1) AccountId
    FROM dbo.Accounts
    WHERE BankName = N'ING Direct' AND IsActive = 1 AND CurrencyCode = 'EUR'
    ORDER BY AccountId;
  `);
  const accountId = accountResult.recordset[0]?.AccountId;
  assert.ok(accountId);

  const baseRows = [
    { x: 62, y: 470, text: '01/02/2026' },
    { x: 220, y: 470, text: '12,34' },
    { x: 321, y: 470, text: 'PAGAMENTO SINTETICO' },
    { x: 321, y: 460, text: 'DETTAGLIO SINTETICO' },
    { x: 62, y: 440, text: '02/02/2026' },
    { x: 271, y: 440, text: '15,00' },
    { x: 321, y: 440, text: 'ACCREDITO SINTETICO' }
  ];
  const pdfBytes = makePdf(baseRows);
  const fileName = `synthetic-${randomUUID()}.pdf`;
  const upload = new FormData();
  upload.append('accountId', String(accountId));
  upload.append(
    'file',
    new Blob([pdfBytes], { type: 'application/pdf' }),
    fileName
  );
  const uploaded = await postForm(`${baseUrl}/api/statement-imports`, upload);
  assert.equal(uploaded.status, 303);
  const previewPath = new URL(uploaded.headers.get('location'), baseUrl).pathname;
  const importId = previewPath.split('/').at(-1);
  assert.match(importId, /^\d+$/);
  importIds.push(importId);

  const duplicateFileName = `duplicate-copy-${randomUUID()}.pdf`;
  const duplicateUpload = new FormData();
  duplicateUpload.append('accountId', String(accountId));
  duplicateUpload.append(
    'file',
    new Blob([pdfBytes], { type: 'application/pdf' }),
    duplicateFileName
  );
  const duplicateFileResponse = await postForm(
    `${baseUrl}/api/statement-imports`,
    duplicateUpload
  );
  assert.equal(duplicateFileResponse.status, 303);
  const duplicateLocation = new URL(
    duplicateFileResponse.headers.get('location'),
    baseUrl
  );
  assert.equal(duplicateLocation.pathname, '/imports');
  assert.equal(duplicateLocation.searchParams.get('duplicate'), importId);
  const duplicateNotice = await fetch(duplicateLocation, { headers: { cookie } });
  assert.equal(duplicateNotice.status, 200);
  assert.match(await duplicateNotice.text(), /già stato caricato/);
  const fileHashResult = await pool
    .request()
    .input('accountId', sql.Int, accountId)
    .input(
      'fileSha256',
      sql.Char(64),
      createHash('sha256').update(pdfBytes).digest('hex')
    )
    .query(`
      SELECT COUNT(*) AS ImportCount
      FROM dbo.StatementImports
      WHERE AccountId = @accountId AND FileSha256 = @fileSha256;
    `);
  assert.equal(fileHashResult.recordset[0].ImportCount, 1);

  const preview = await fetch(`${baseUrl}${previewPath}`, { headers: { cookie } });
  assert.equal(preview.status, 200);
  const previewHtml = await preview.text();
  assert.match(previewHtml, /PAGAMENTO SINTETICO/);
  assert.match(previewHtml, /Valori estratti/);
  const importList = await fetch(`${baseUrl}/imports`, { headers: { cookie } });
  assert.equal(importList.status, 200);
  assert.ok((await importList.text()).includes(fileName));

  const rowsResult = await pool
    .request()
    .input('statementImportId', sql.BigInt, importId)
    .query(`
      SELECT
        StatementImportRowId,
        CONVERT(char(10), TransactionDate, 23) AS TransactionDate,
        Direction,
        CONVERT(varchar(50), Amount) AS Amount,
        Description,
        Status
      FROM dbo.StatementImportRows
      WHERE StatementImportId = @statementImportId
      ORDER BY RowNumber;
    `);
  assert.equal(rowsResult.recordset.length, 2);
  const [firstRow, secondRow] = rowsResult.recordset;
  const correctedRows = [
    {
      id: String(firstRow.StatementImportRowId),
      transactionDate: '2026-02-03',
      direction: 'Expense',
      amount: '23.45',
      description: 'Spesa corretta sintetica',
      status: 'Pending'
    },
    {
      id: String(secondRow.StatementImportRowId),
      transactionDate: secondRow.TransactionDate,
      direction: secondRow.Direction,
      amount: secondRow.Amount,
      description: secondRow.Description,
      status: 'Excluded'
    }
  ];

  const saved = await postForm(
    `${baseUrl}/api/statement-imports/${importId}`,
    makeForm(correctedRows, 'save')
  );
  assert.equal(saved.status, 303);
  const savedRows = await pool
    .request()
    .input('statementImportId', sql.BigInt, importId)
    .query(`
      SELECT
        importRow.TransactionDate,
        importRow.Direction,
        CONVERT(varchar(50), importRow.Amount) AS Amount,
        importRow.Description,
        importRow.Status,
        importRow.OriginalTransactionDateText,
        importRow.OriginalAmountText,
        importRow.OriginalDescription
      FROM dbo.StatementImportRows AS importRow
      WHERE importRow.StatementImportId = @statementImportId
      ORDER BY importRow.RowNumber;
    `);
  assert.equal(savedRows.recordset[0].TransactionDate.toISOString().slice(0, 10), '2026-02-03');
  assert.equal(savedRows.recordset[0].Amount, '23.45');
  assert.equal(savedRows.recordset[0].Description, 'Spesa corretta sintetica');
  assert.equal(savedRows.recordset[0].OriginalTransactionDateText, '01/02/2026');
  assert.equal(savedRows.recordset[0].OriginalAmountText, '12,34');
  assert.match(savedRows.recordset[0].OriginalDescription, /PAGAMENTO SINTETICO/);
  assert.equal(savedRows.recordset[1].Status, 'Excluded');

  const confirmed = await postForm(
    `${baseUrl}/api/statement-imports/${importId}`,
    makeForm(correctedRows, 'confirm')
  );
  assert.equal(confirmed.status, 303);
  const result = await pool
    .request()
    .input('statementImportId', sql.BigInt, importId)
    .query(`
      SELECT
        statementImport.Status AS ImportStatus,
        importRow.Status AS RowStatus,
        importRow.MovementId,
        movement.TransactionDate,
        movement.Direction,
        CONVERT(varchar(50), movement.Amount) AS Amount,
        movement.Description
      FROM dbo.StatementImports AS statementImport
      INNER JOIN dbo.StatementImportRows AS importRow
        ON importRow.StatementImportId = statementImport.StatementImportId
      LEFT JOIN dbo.Movements AS movement
        ON movement.MovementId = importRow.MovementId
      WHERE statementImport.StatementImportId = @statementImportId
      ORDER BY importRow.RowNumber;
    `);
  assert.equal(result.recordset.length, 2);
  assert.equal(result.recordset[0].ImportStatus, 'Confirmed');
  assert.equal(result.recordset[0].RowStatus, 'Imported');
  assert.ok(result.recordset[0].MovementId);
  assert.equal(result.recordset[0].TransactionDate.toISOString().slice(0, 10), '2026-02-03');
  assert.equal(result.recordset[0].Direction, 'Expense');
  assert.equal(result.recordset[0].Amount, '23.45');
  assert.equal(result.recordset[0].Description, 'Spesa corretta sintetica');
  assert.equal(result.recordset[1].RowStatus, 'Excluded');
  assert.equal(result.recordset[1].MovementId, null);

  const duplicateMovementFileName = `possible-duplicate-${randomUUID()}.pdf`;
  const duplicateMovementUpload = new FormData();
  duplicateMovementUpload.append('accountId', String(accountId));
  duplicateMovementUpload.append(
    'file',
    new Blob([
      makePdf([
        { x: 62, y: 470, text: '03/02/2026' },
        { x: 220, y: 470, text: '23,45' },
        { x: 321, y: 470, text: 'PAGAMENTO CON DESCRIZIONE DIVERSA' }
      ])
    ], { type: 'application/pdf' }),
    duplicateMovementFileName
  );
  const duplicateMovementResponse = await postForm(
    `${baseUrl}/api/statement-imports`,
    duplicateMovementUpload
  );
  assert.equal(duplicateMovementResponse.status, 303);
  const duplicateMovementPath = new URL(
    duplicateMovementResponse.headers.get('location'),
    baseUrl
  ).pathname;
  const duplicateMovementImportId = duplicateMovementPath.split('/').at(-1);
  assert.match(duplicateMovementImportId, /^\d+$/);
  importIds.push(duplicateMovementImportId);

  const duplicateRowsResult = await pool
    .request()
    .input('statementImportId', sql.BigInt, duplicateMovementImportId)
    .query(`
      SELECT
        StatementImportRowId,
        CONVERT(char(10), TransactionDate, 23) AS TransactionDate,
        Direction,
        CONVERT(varchar(50), Amount) AS Amount,
        Description,
        Status
      FROM dbo.StatementImportRows
      WHERE StatementImportId = @statementImportId;
    `);
  assert.equal(duplicateRowsResult.recordset.length, 1);
  const duplicateRow = duplicateRowsResult.recordset[0];
  assert.equal(duplicateRow.Status, 'NeedsReview');
  const duplicatePreview = await fetch(
    `${baseUrl}${duplicateMovementPath}`,
    { headers: { cookie } }
  );
  assert.equal(duplicatePreview.status, 200);
  const duplicatePreviewHtml = await duplicatePreview.text();
  assert.match(duplicatePreviewHtml, /Possibile duplicato/);
  assert.match(duplicatePreviewHtml, /descrizione diversa/);

  const unresolvedRow = {
    id: String(duplicateRow.StatementImportRowId),
    transactionDate: duplicateRow.TransactionDate,
    direction: duplicateRow.Direction,
    amount: duplicateRow.Amount,
    description: duplicateRow.Description,
    status: 'NeedsReview'
  };
  const unresolvedConfirmation = await postForm(
    `${baseUrl}/api/statement-imports/${duplicateMovementImportId}`,
    makeForm([unresolvedRow], 'confirm')
  );
  assert.equal(unresolvedConfirmation.status, 409);
  const implicitInclusion = await postForm(
    `${baseUrl}/api/statement-imports/${duplicateMovementImportId}`,
    makeForm([{ ...unresolvedRow, status: 'Pending' }], 'confirm')
  );
  assert.equal(implicitInclusion.status, 409);

  const acceptedDuplicate = await postForm(
    `${baseUrl}/api/statement-imports/${duplicateMovementImportId}`,
    makeForm([{ ...unresolvedRow, status: 'DuplicateAccepted' }], 'confirm')
  );
  assert.equal(acceptedDuplicate.status, 303);
  const acceptedResult = await pool
    .request()
    .input('statementImportId', sql.BigInt, duplicateMovementImportId)
    .query(`
      SELECT Status, MovementId
      FROM dbo.StatementImportRows
      WHERE StatementImportId = @statementImportId;
    `);
  assert.equal(acceptedResult.recordset[0].Status, 'Imported');
  assert.ok(acceptedResult.recordset[0].MovementId);

  // Categoria + modalità di pagamento durante l'importazione.
  const categoryCreate = new FormData();
  categoryCreate.append('action', 'create');
  categoryCreate.append('name', `Categoria sintetica ${randomUUID()}`);
  categoryCreate.append('direction', 'Expense');
  const categoryResponse = await fetch(`${baseUrl}/api/categories`, {
    method: 'POST',
    redirect: 'manual',
    headers: { cookie, origin },
    body: categoryCreate
  });
  assert.equal(categoryResponse.status, 303);
  const categoryResult = await pool.request().query(`
    SELECT TOP (1) CategoryId
    FROM dbo.Categories
    WHERE Direction = 'Expense' AND IsActive = 1
    ORDER BY CategoryId DESC;
  `);
  createdCategoryId = categoryResult.recordset[0]?.CategoryId;
  assert.ok(createdCategoryId);

  const paymentMethodResult = await pool.request().query(`
    SELECT TOP (1) PaymentMethodId
    FROM dbo.PaymentMethods
    WHERE Name = N'PayPal' AND IsActive = 1;
  `);
  const paymentMethodId = paymentMethodResult.recordset[0]?.PaymentMethodId;
  assert.ok(paymentMethodId);

  const comboUpload = new FormData();
  comboUpload.append('accountId', String(accountId));
  comboUpload.append(
    'file',
    new Blob([
      makePdf([
        { x: 62, y: 470, text: '10/02/2026' },
        { x: 220, y: 470, text: '10,00' },
        { x: 321, y: 470, text: 'CATEGORIA E METODO' },
        { x: 62, y: 440, text: '11/02/2026' },
        { x: 220, y: 440, text: '20,00' },
        { x: 321, y: 440, text: 'SOLO CATEGORIA' },
        { x: 62, y: 410, text: '12/02/2026' },
        { x: 220, y: 410, text: '30,00' },
        { x: 321, y: 410, text: 'SOLO METODO' },
        { x: 62, y: 380, text: '13/02/2026' },
        { x: 220, y: 380, text: '40,00' },
        { x: 321, y: 380, text: 'NESSUNO DEI DUE' }
      ])
    ], { type: 'application/pdf' }),
    `combo-${randomUUID()}.pdf`
  );
  const comboUploaded = await postForm(
    `${baseUrl}/api/statement-imports`,
    comboUpload
  );
  assert.equal(comboUploaded.status, 303);
  const comboPreviewPath = new URL(
    comboUploaded.headers.get('location'),
    baseUrl
  ).pathname;
  const comboImportId = comboPreviewPath.split('/').at(-1);
  assert.match(comboImportId, /^\d+$/);
  importIds.push(comboImportId);

  const comboRowsResult = await pool
    .request()
    .input('statementImportId', sql.BigInt, comboImportId)
    .query(`
      SELECT
        StatementImportRowId,
        CONVERT(char(10), TransactionDate, 23) AS TransactionDate,
        Direction,
        CONVERT(varchar(50), Amount) AS Amount,
        Description
      FROM dbo.StatementImportRows
      WHERE StatementImportId = @statementImportId
      ORDER BY RowNumber;
    `);
  assert.equal(comboRowsResult.recordset.length, 4);
  const [comboBoth, comboCategoryOnly, comboMethodOnly, comboNone] =
    comboRowsResult.recordset;
  const comboRows = [
    {
      id: String(comboBoth.StatementImportRowId),
      transactionDate: comboBoth.TransactionDate,
      direction: comboBoth.Direction,
      amount: comboBoth.Amount,
      description: comboBoth.Description,
      status: 'Pending',
      categoryId: String(createdCategoryId),
      paymentMethodId: String(paymentMethodId)
    },
    {
      id: String(comboCategoryOnly.StatementImportRowId),
      transactionDate: comboCategoryOnly.TransactionDate,
      direction: comboCategoryOnly.Direction,
      amount: comboCategoryOnly.Amount,
      description: comboCategoryOnly.Description,
      status: 'Pending',
      categoryId: String(createdCategoryId),
      paymentMethodId: ''
    },
    {
      id: String(comboMethodOnly.StatementImportRowId),
      transactionDate: comboMethodOnly.TransactionDate,
      direction: comboMethodOnly.Direction,
      amount: comboMethodOnly.Amount,
      description: comboMethodOnly.Description,
      status: 'Pending',
      categoryId: '',
      paymentMethodId: String(paymentMethodId)
    },
    {
      id: String(comboNone.StatementImportRowId),
      transactionDate: comboNone.TransactionDate,
      direction: comboNone.Direction,
      amount: comboNone.Amount,
      description: comboNone.Description,
      status: 'Pending',
      categoryId: '',
      paymentMethodId: ''
    }
  ];
  const comboConfirmed = await postForm(
    `${baseUrl}/api/statement-imports/${comboImportId}`,
    makeForm(comboRows, 'confirm')
  );
  assert.equal(comboConfirmed.status, 303);

  const comboResult = await pool
    .request()
    .input('statementImportId', sql.BigInt, comboImportId)
    .query(`
      SELECT
        importRow.Description,
        movement.PaymentMethodId,
        allocation.AllocationId
      FROM dbo.StatementImportRows AS importRow
      INNER JOIN dbo.Movements AS movement
        ON movement.MovementId = importRow.MovementId
      LEFT JOIN dbo.MovementAllocations AS allocation
        ON allocation.MovementId = movement.MovementId
      WHERE importRow.StatementImportId = @statementImportId
      ORDER BY importRow.RowNumber;
    `);
  assert.equal(comboResult.recordset.length, 4);
  const byDescription = new Map(
    comboResult.recordset.map((row) => [row.Description, row])
  );
  assert.equal(
    byDescription.get('CATEGORIA E METODO').PaymentMethodId,
    paymentMethodId
  );
  assert.ok(byDescription.get('CATEGORIA E METODO').AllocationId);
  assert.ok(byDescription.get('SOLO CATEGORIA').AllocationId);
  assert.equal(byDescription.get('SOLO CATEGORIA').PaymentMethodId, null);
  assert.equal(
    byDescription.get('SOLO METODO').PaymentMethodId,
    paymentMethodId
  );
  assert.equal(byDescription.get('SOLO METODO').AllocationId, null);
  assert.equal(byDescription.get('NESSUNO DEI DUE').PaymentMethodId, null);
  assert.equal(byDescription.get('NESSUNO DEI DUE').AllocationId, null);

  const unsupportedFile = `unsupported-${randomUUID()}.pdf`;
  const unsupportedForm = new FormData();
  unsupportedForm.append('accountId', String(accountId));
  unsupportedForm.append(
    'file',
    new Blob([
      makePdf([{ x: 321, y: 500, text: 'DOCUMENTO NON SUPPORTATO' }])
    ], { type: 'application/pdf' }),
    unsupportedFile
  );
  const unsupported = await postForm(
    `${baseUrl}/api/statement-imports`,
    unsupportedForm
  );
  assert.equal(unsupported.status, 422);
  assert.match(await unsupported.text(), /No readable ING transactions/);
  const unsupportedImport = await pool
    .request()
    .input('fileName', sql.NVarChar(255), unsupportedFile)
    .query(`
      SELECT COUNT(*) AS ImportCount
      FROM dbo.StatementImports
      WHERE OriginalFileName = @fileName;
    `);
  assert.equal(unsupportedImport.recordset[0].ImportCount, 0);

  const logout = await fetch(`${baseUrl}/api/auth/logout`, {
    method: 'POST',
    redirect: 'manual',
    headers: { cookie, origin }
  });
  assert.equal(logout.status, 303);
  console.log('Statement import and duplicate review smoke test passed.');
} finally {
  if (importIds.length > 0) {
    const transaction = new sql.Transaction(pool);
    await transaction.begin();
    try {
      for (const importId of importIds) {
        await transaction
          .request()
          .input('statementImportId', sql.BigInt, importId)
          .query(`
            DECLARE @movementIds TABLE (MovementId bigint NOT NULL);

            INSERT INTO @movementIds (MovementId)
            SELECT MovementId
            FROM dbo.StatementImportRows
            WHERE StatementImportId = @statementImportId
              AND MovementId IS NOT NULL;

            UPDATE dbo.StatementImportRows
            SET Status = 'Excluded', MovementId = NULL
            WHERE StatementImportId = @statementImportId
              AND MovementId IS NOT NULL;

            DELETE FROM dbo.MovementAllocations
            WHERE MovementId IN (SELECT MovementId FROM @movementIds);

            DELETE FROM dbo.Movements
            WHERE MovementId IN (SELECT MovementId FROM @movementIds);

            DELETE FROM dbo.StatementImportRows
            WHERE StatementImportId = @statementImportId;
            DELETE FROM dbo.StatementImports
            WHERE StatementImportId = @statementImportId;
          `);
      }
      if (createdCategoryId != null) {
        await transaction
          .request()
          .input('categoryId', sql.Int, createdCategoryId)
          .query('DELETE FROM dbo.Categories WHERE CategoryId = @categoryId;');
      }
      await transaction.commit();
    } catch (error) {
      await transaction.rollback();
      throw error;
    }
  }
  await pool.close();
}
