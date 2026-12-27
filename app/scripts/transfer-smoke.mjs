import assert from 'node:assert/strict';
import sql from 'mssql';

const baseUrl = process.env.AUTH_TEST_URL ?? 'http://app:4321';
const origin = new URL(baseUrl).origin;
const username = process.env.APP_INITIAL_USERNAME;
const password = process.env.APP_INITIAL_PASSWORD;
if (!username || !password) {
  throw new Error(
    'APP_INITIAL_USERNAME and APP_INITIAL_PASSWORD are required for the transfer smoke test.'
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

const movementIds = [];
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

  const accounts = await pool.request().query(`
    SELECT TOP (2) AccountId, CurrencyCode
    FROM dbo.Accounts
    WHERE IsActive = 1
    ORDER BY AccountId;
  `);
  assert.equal(accounts.recordset.length, 2);
  const [firstAccount, secondAccount] = accounts.recordset;
  assert.equal(firstAccount.CurrencyCode, secondAccount.CurrencyCode);

  const post = (form) =>
    fetch(`${baseUrl}/api/transfers`, {
      method: 'POST',
      redirect: 'manual',
      headers: {
        origin,
        cookie,
        'content-type': 'application/x-www-form-urlencoded'
      },
      body: form
    });
  const marker = `Transfer smoke ${Date.now()}`;
  const createMovement = async (accountId, direction, suffix) => {
    const response = await fetch(`${baseUrl}/api/movements`, {
      method: 'POST',
      redirect: 'manual',
      headers: {
        origin,
        cookie,
        'content-type': 'application/x-www-form-urlencoded'
      },
      body: new URLSearchParams({
        accountId: String(accountId),
        transactionDate: '2026-01-20',
        direction,
        amount: '25.00',
        description: `${marker} ${suffix}`
      })
    });
    assert.equal(response.status, 303);
    const result = await pool
      .request()
      .input('description', sql.NVarChar(500), `${marker} ${suffix}`)
      .query(
        'SELECT MovementId FROM dbo.Movements WHERE Description = @description;'
      );
    const movementId = result.recordset[0]?.MovementId;
    assert.ok(movementId);
    movementIds.push(movementId);
    return movementId;
  };

  const expenseId = await createMovement(
    firstAccount.AccountId,
    'Expense',
    'outgoing'
  );
  const incomeId = await createMovement(
    secondAccount.AccountId,
    'Income',
    'incoming'
  );
  const sameAccountIncomeId = await createMovement(
    firstAccount.AccountId,
    'Income',
    'same-account'
  );

  const invalidPair = await post(
    new URLSearchParams({
      action: 'link',
      movementId: String(expenseId),
      counterpartId: String(sameAccountIncomeId)
    })
  );
  assert.equal(invalidPair.status, 400);

  const link = await post(
    new URLSearchParams({
      action: 'link',
      movementId: String(expenseId),
      counterpartId: String(incomeId)
    })
  );
  assert.equal(link.status, 303, await link.text());

  const transfer = await pool
    .request()
    .input('expenseId', sql.BigInt, expenseId)
    .input('incomeId', sql.BigInt, incomeId)
    .query(`
      SELECT TransferId
      FROM dbo.InternalTransfers
      WHERE ExpenseMovementId = @expenseId
        AND IncomeMovementId = @incomeId;
    `);
  assert.equal(transfer.recordset.length, 1);

  const excludedMovements = await pool
    .request()
    .input('expenseId', sql.BigInt, expenseId)
    .input('incomeId', sql.BigInt, incomeId)
    .query(`
      SELECT MovementId
      FROM dbo.v_BudgetMovements
      WHERE MovementId IN (@expenseId, @incomeId);
    `);
  assert.equal(excludedMovements.recordset.length, 0);

  const page = await fetch(`${baseUrl}/`, {
    headers: { cookie },
    redirect: 'manual'
  });
  assert.equal(page.status, 200);
  assert.ok((await page.text()).includes('escluso dai totali'));

  const unlink = await post(
    new URLSearchParams({
      action: 'unlink',
      movementId: String(expenseId)
    })
  );
  assert.equal(unlink.status, 303);
  const restoredMovements = await pool
    .request()
    .input('expenseId', sql.BigInt, expenseId)
    .input('incomeId', sql.BigInt, incomeId)
    .query(`
      SELECT MovementId
      FROM dbo.v_BudgetMovements
      WHERE MovementId IN (@expenseId, @incomeId);
    `);
  assert.equal(restoredMovements.recordset.length, 2);

  console.info('Internal transfer smoke test passed.');
} finally {
  try {
    for (const movementId of movementIds) {
      await pool
        .request()
        .input('movementId', sql.BigInt, movementId)
        .query(`
          DELETE FROM dbo.InternalTransfers
          WHERE ExpenseMovementId = @movementId
             OR IncomeMovementId = @movementId;
          DELETE FROM dbo.MovementAllocations WHERE MovementId = @movementId;
          DELETE FROM dbo.Movements WHERE MovementId = @movementId;
        `);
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
