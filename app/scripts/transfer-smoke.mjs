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
const paymentMethodIds = [];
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
    SELECT TOP (2) AccountId, Name, CurrencyCode
    FROM dbo.Accounts
    WHERE IsActive = 1
    ORDER BY AccountId;
  `);
  assert.equal(accounts.recordset.length, 2);
  const [firstAccount, secondAccount] = accounts.recordset;
  assert.equal(firstAccount.CurrencyCode, secondAccount.CurrencyCode);

  const postForm = (path, form) =>
    fetch(`${baseUrl}${path}`, {
      method: 'POST',
      redirect: 'manual',
      headers: {
        origin,
        cookie,
        'content-type': 'application/x-www-form-urlencoded'
      },
      body: form
    });
  const post = (form) => postForm('/api/transfers', form);
  const marker = `Transfer smoke ${Date.now()}`;
  const createPaymentMethod = async (name, accountId) => {
    const response = await postForm(
      '/api/payment-methods',
      new URLSearchParams({
        action: 'create',
        name,
        accountId: String(accountId)
      })
    );
    assert.equal(response.status, 303, await response.text());
    const result = await pool
      .request()
      .input('name', sql.NVarChar(80), name)
      .query(
        'SELECT PaymentMethodId FROM dbo.PaymentMethods WHERE Name = @name;'
      );
    const paymentMethodId = result.recordset[0]?.PaymentMethodId;
    assert.ok(paymentMethodId);
    paymentMethodIds.push(paymentMethodId);
    return paymentMethodId;
  };
  const createMovement = async (
    accountId,
    direction,
    suffix,
    paymentMethodId = null
  ) => {
    const body = new URLSearchParams({
      accountId: String(accountId),
      transactionDate: '2026-01-20',
      direction,
      amount: '25.00',
      description: `${marker} ${suffix}`
    });
    if (paymentMethodId !== null) {
      body.append('paymentMethodId', String(paymentMethodId));
    }
    const response = await fetch(`${baseUrl}/api/movements`, {
      method: 'POST',
      redirect: 'manual',
      headers: {
        origin,
        cookie,
        'content-type': 'application/x-www-form-urlencoded'
      },
      body
    });
    assert.equal(response.status, 303, await response.text());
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

  const methodAName = `Smoke metodo A ${marker}`;
  const methodBName = `Smoke metodo B ${marker}`;
  const methodCName = `Smoke metodo C ${marker}`;
  const methodAId = await createPaymentMethod(
    methodAName,
    firstAccount.AccountId
  );
  const methodBId = await createPaymentMethod(
    methodBName,
    firstAccount.AccountId
  );
  const methodCId = await createPaymentMethod(
    methodCName,
    firstAccount.AccountId
  );

  const sameAccountMethodExpenseId = await createMovement(
    firstAccount.AccountId,
    'Expense',
    'same-method-out',
    methodAId
  );
  const sameAccountMethodIncomeId = await createMovement(
    firstAccount.AccountId,
    'Income',
    'same-method-in',
    methodBId
  );

  const candidatePage = await fetch(`${baseUrl}/`, {
    headers: { cookie },
    redirect: 'manual'
  });
  assert.equal(candidatePage.status, 200);
  const candidateHtml = await candidatePage.text();
  assert.ok(
    candidateHtml.includes(
      `${marker} same-method-in · ${firstAccount.Name} · ${methodBName}`
    )
  );

  const sameAccountMissingMethod = await post(
    new URLSearchParams({
      action: 'link',
      movementId: String(sameAccountMethodExpenseId),
      counterpartId: String(sameAccountIncomeId)
    })
  );
  assert.equal(sameAccountMissingMethod.status, 400);

  const sameMethodExpenseId = await createMovement(
    firstAccount.AccountId,
    'Expense',
    'same-payment-out',
    methodAId
  );
  const sameMethodIncomeId = await createMovement(
    firstAccount.AccountId,
    'Income',
    'same-payment-in',
    methodAId
  );
  const sameMethodPair = await post(
    new URLSearchParams({
      action: 'link',
      movementId: String(sameMethodExpenseId),
      counterpartId: String(sameMethodIncomeId)
    })
  );
  assert.equal(sameMethodPair.status, 400);

  const nonReferencedIncomeId = await createMovement(
    firstAccount.AccountId,
    'Income',
    'non-referenced-in',
    methodCId
  );
  const reassignedMethodC = await postForm(
    '/api/payment-methods',
    new URLSearchParams({
      action: 'update',
      paymentMethodId: String(methodCId),
      name: methodCName,
      accountId: String(secondAccount.AccountId)
    })
  );
  assert.equal(reassignedMethodC.status, 303, await reassignedMethodC.text());
  const mismatchedMovement = await postForm(
    '/api/movements',
    new URLSearchParams({
      accountId: String(firstAccount.AccountId),
      transactionDate: '2026-01-20',
      direction: 'Expense',
      amount: '25.00',
      description: `${marker} mismatched method account`,
      paymentMethodId: String(methodCId)
    })
  );
  assert.equal(mismatchedMovement.status, 400);
  const nonReferencedExpenseId = await createMovement(
    firstAccount.AccountId,
    'Expense',
    'non-referenced-out',
    methodAId
  );
  const nonReferencedPair = await post(
    new URLSearchParams({
      action: 'link',
      movementId: String(nonReferencedExpenseId),
      counterpartId: String(nonReferencedIncomeId)
    })
  );
  assert.equal(nonReferencedPair.status, 400);

  const sameAccountLink = await post(
    new URLSearchParams({
      action: 'link',
      movementId: String(sameAccountMethodExpenseId),
      counterpartId: String(sameAccountMethodIncomeId)
    })
  );
  assert.equal(sameAccountLink.status, 303, await sameAccountLink.text());

  const sameAccountTransfer = await pool
    .request()
    .input('expenseId', sql.BigInt, sameAccountMethodExpenseId)
    .input('incomeId', sql.BigInt, sameAccountMethodIncomeId)
    .query(`
      SELECT TransferId
      FROM dbo.InternalTransfers
      WHERE ExpenseMovementId = @expenseId
        AND IncomeMovementId = @incomeId;
    `);
  assert.equal(sameAccountTransfer.recordset.length, 1);

  const sameAccountExcluded = await pool
    .request()
    .input('expenseId', sql.BigInt, sameAccountMethodExpenseId)
    .input('incomeId', sql.BigInt, sameAccountMethodIncomeId)
    .query(`
      SELECT MovementId
      FROM dbo.v_BudgetMovements
      WHERE MovementId IN (@expenseId, @incomeId);
    `);
  assert.equal(sameAccountExcluded.recordset.length, 0);

  const blockedMethodAccountChange = await postForm(
    '/api/payment-methods',
    new URLSearchParams({
      action: 'update',
      paymentMethodId: String(methodAId),
      name: methodAName,
      accountId: String(secondAccount.AccountId)
    })
  );
  assert.equal(blockedMethodAccountChange.status, 400);
  const methodAAccount = await pool
    .request()
    .input('paymentMethodId', sql.Int, methodAId)
    .query(
      'SELECT AccountId FROM dbo.PaymentMethods WHERE PaymentMethodId = @paymentMethodId;'
    );
  assert.equal(methodAAccount.recordset[0].AccountId, firstAccount.AccountId);

  const sameAccountPage = await fetch(`${baseUrl}/`, {
    headers: { cookie },
    redirect: 'manual'
  });
  assert.equal(sameAccountPage.status, 200);
  assert.ok((await sameAccountPage.text()).includes('escluso dai totali'));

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
    for (const paymentMethodId of paymentMethodIds) {
      await pool
      .request()
      .input('paymentMethodId', sql.Int, paymentMethodId)
      .query(
        'DELETE FROM dbo.PaymentMethods WHERE PaymentMethodId = @paymentMethodId;'
      );
    }
  } finally {
    await pool.close();
  }
}
