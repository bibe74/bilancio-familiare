import assert from 'node:assert/strict';
import sql from 'mssql';

const baseUrl = process.env.AUTH_TEST_URL ?? 'http://app:4321';
const origin = new URL(baseUrl).origin;
const username = process.env.APP_INITIAL_USERNAME;
const password = process.env.APP_INITIAL_PASSWORD;
if (!username || !password) {
  throw new Error(
    'APP_INITIAL_USERNAME and APP_INITIAL_PASSWORD are required for the ledger UI smoke test.'
  );
}

const pool = await new sql.ConnectionPool({
  server: process.env.DB_SERVER,
  port: Number(process.env.DB_PORT),
  database: process.env.DB_NAME,
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  options: {
    encrypt: false,
    trustServerCertificate: true
  }
}).connect();

const categoryIds = [];
let movementId;
let cookie;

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

  const referenceResult = await pool.request().query(`
    SELECT TOP (1) AccountId FROM dbo.Accounts ORDER BY AccountId;
    SELECT TOP (1) MemberId FROM dbo.Members ORDER BY MemberId;
    SELECT ScopeId FROM dbo.FinanceScopes WHERE ScopeKey = N'Household';
  `);
  const accountId = referenceResult.recordsets[0][0]?.AccountId;
  const memberId = referenceResult.recordsets[1][0]?.MemberId;
  const scopeId = referenceResult.recordsets[2][0]?.ScopeId;
  assert.ok(accountId && memberId && scopeId);

  const post = (path, form, requestOrigin = origin) =>
    fetch(`${baseUrl}${path}`, {
      method: 'POST',
      redirect: 'manual',
      headers: {
        origin: requestOrigin,
        cookie,
        'content-type': 'application/x-www-form-urlencoded'
      },
      body: form
    });

  const marker = `UI smoke ${Date.now()}`;
  const firstCategoryName = `${marker} first`;
  const secondCategoryName = `${marker} second`;
  const renamedCategoryName = `${marker} renamed`;
  const createCategory = async (name) => {
    const response = await post(
      '/api/categories',
      new URLSearchParams({
        action: 'create',
        name,
        direction: 'Expense'
      })
    );
    assert.equal(response.status, 303);
    const inserted = await pool
      .request()
      .input('name', sql.NVarChar(100), name)
      .query(`
        SELECT CategoryId
        FROM dbo.Categories
        WHERE Name = @name AND Direction = 'Expense';
      `);
    const categoryId = inserted.recordset[0]?.CategoryId;
    assert.ok(categoryId);
    categoryIds.push(categoryId);
    return categoryId;
  };

  const firstCategoryId = await createCategory(firstCategoryName);
  const secondCategoryId = await createCategory(secondCategoryName);

  const crossOrigin = await post(
    '/api/categories',
    new URLSearchParams({
      action: 'create',
      name: `${marker} cross-origin`,
      direction: 'Expense'
    }),
    'https://attacker.example'
  );
  assert.equal(crossOrigin.status, 403);

  const movementResponse = await post(
    '/api/movements',
    new URLSearchParams({
      accountId: String(accountId),
      transactionDate: '2026-01-15',
      direction: 'Expense',
      amount: '10.00',
      description: marker
    })
  );
  assert.equal(movementResponse.status, 303);
  const insertedMovement = await pool
    .request()
    .input('description', sql.NVarChar(500), marker)
    .query(
      'SELECT MovementId FROM dbo.Movements WHERE Description = @description;'
    );
  movementId = insertedMovement.recordset[0]?.MovementId;
  assert.ok(movementId);

  const allocations = new URLSearchParams();
  for (const categoryId of [firstCategoryId, secondCategoryId]) {
    allocations.append('categoryId', String(categoryId));
    allocations.append('memberId', String(memberId));
    allocations.append('scopeId', String(scopeId));
    allocations.append('amount', '5.00');
  }
  const allocationResponse = await post(
    `/api/movements/${movementId}/allocations`,
    allocations
  );
  assert.equal(allocationResponse.status, 303);

  const renameResponse = await post(
    '/api/categories',
    new URLSearchParams({
      action: 'rename',
      categoryId: String(firstCategoryId),
      name: renamedCategoryName
    })
  );
  assert.equal(renameResponse.status, 303);
  const renamedCategory = await pool
    .request()
    .input('name', sql.NVarChar(100), renamedCategoryName)
    .query(`
      SELECT CategoryId, IsActive
      FROM dbo.Categories
      WHERE Name = @name AND Direction = 'Expense';
    `);
  const renamedCategoryId = renamedCategory.recordset[0]?.CategoryId;
  assert.ok(renamedCategoryId);
  categoryIds.push(renamedCategoryId);
  assert.equal(renamedCategory.recordset[0].IsActive, true);

  const historicalCategory = await pool
    .request()
    .input('categoryId', sql.Int, firstCategoryId)
    .input('movementId', sql.BigInt, movementId)
    .query(`
      SELECT category.Name, category.IsActive
      FROM dbo.MovementAllocations AS allocation
      INNER JOIN dbo.Categories AS category
        ON category.CategoryId = allocation.CategoryId
      WHERE allocation.MovementId = @movementId
        AND allocation.CategoryId = @categoryId;
    `);
  assert.equal(historicalCategory.recordset.length, 1);
  assert.equal(historicalCategory.recordset[0].Name, firstCategoryName);
  assert.equal(historicalCategory.recordset[0].IsActive, false);

  const deactivateResponse = await post(
    '/api/categories',
    new URLSearchParams({
      action: 'deactivate',
      categoryId: String(secondCategoryId)
    })
  );
  assert.equal(deactivateResponse.status, 303);
  const historyAfterDeactivate = await pool
    .request()
    .input('categoryId', sql.Int, secondCategoryId)
    .input('movementId', sql.BigInt, movementId)
    .query(`
      SELECT category.Name, category.IsActive
      FROM dbo.MovementAllocations AS allocation
      INNER JOIN dbo.Categories AS category
        ON category.CategoryId = allocation.CategoryId
      WHERE allocation.MovementId = @movementId
        AND allocation.CategoryId = @categoryId;
    `);
  assert.equal(historyAfterDeactivate.recordset.length, 1);
  assert.equal(historyAfterDeactivate.recordset[0].Name, secondCategoryName);
  assert.equal(historyAfterDeactivate.recordset[0].IsActive, false);

  const page = await fetch(`${baseUrl}/`, {
    headers: { cookie },
    redirect: 'manual'
  });
  assert.equal(page.status, 200);
  const pageHtml = await page.text();
  assert.ok(pageHtml.includes(marker));
  assert.ok(pageHtml.includes(firstCategoryName));

  const categoryPage = await fetch(`${baseUrl}/categories`, {
    headers: { cookie },
    redirect: 'manual'
  });
  assert.equal(categoryPage.status, 200);
  assert.ok((await categoryPage.text()).includes(renamedCategoryName));

  console.info('Ledger UI smoke test passed.');
} finally {
  try {
    if (movementId) {
      await pool
        .request()
        .input('movementId', sql.BigInt, movementId)
        .query(`
          DELETE FROM dbo.MovementAllocations WHERE MovementId = @movementId;
          DELETE FROM dbo.Movements WHERE MovementId = @movementId;
        `);
    }
    for (const categoryId of categoryIds) {
      await pool
        .request()
        .input('categoryId', sql.Int, categoryId)
        .query('DELETE FROM dbo.Categories WHERE CategoryId = @categoryId;');
    }
    if (cookie) {
      await fetch(`${baseUrl}/api/auth/logout`, {
        method: 'POST',
        redirect: 'manual',
        headers: { origin, cookie }
      });
    }
  } finally {
    await pool.close();
  }
}
