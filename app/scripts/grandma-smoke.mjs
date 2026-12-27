import assert from 'node:assert/strict';
import sql from 'mssql';

const baseUrl = process.env.AUTH_TEST_URL ?? 'http://app:4321';
const origin = new URL(baseUrl).origin;
const username = process.env.APP_INITIAL_USERNAME;
const password = process.env.APP_INITIAL_PASSWORD;
if (!username || !password) {
  throw new Error(
    'APP_INITIAL_USERNAME and APP_INITIAL_PASSWORD are required for the grandma smoke test.'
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

  const referenceResult = await pool.request().query(`
    SELECT TOP (1) AccountId FROM dbo.Accounts ORDER BY AccountId;
    SELECT GrandmotherId, PartyKey
    FROM dbo.Grandmothers
    ORDER BY GrandmotherId;
  `);
  const accountId = referenceResult.recordsets[0][0]?.AccountId;
  const grandmothers = referenceResult.recordsets[1];
  const firstGrandmother = grandmothers.find(
    (grandmother) => grandmother.PartyKey === 'UserMother'
  );
  const secondGrandmother = grandmothers.find(
    (grandmother) => grandmother.PartyKey === 'ChiaraMother'
  );
  assert.ok(accountId && firstGrandmother && secondGrandmother);

  const post = (path, form) =>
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

  const marker = `Grandma smoke ${Date.now()}`;
  const createMovement = async (direction, suffix, amount) => {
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
        transactionDate: '2026-02-10',
        direction,
        amount,
        description: `${marker} ${suffix}`
      })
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

  const expenseId = await createMovement('Expense', 'expense', '30.00');
  const refundId = await createMovement('Income', 'refund', '15.00');
  const wrongGrandmotherRefundId = await createMovement(
    'Income',
    'wrong-grandmother-refund',
    '1.00'
  );

  const advance = async (grandmotherId, amount) => {
    const response = await post(
      '/api/grandma-advances',
      new URLSearchParams({
        movementId: String(expenseId),
        grandmotherId: String(grandmotherId),
        amount
      })
    );
    assert.equal(response.status, 303, await response.text());
    const result = await pool
      .request()
      .input('movementId', sql.BigInt, expenseId)
      .input('grandmotherId', sql.Int, grandmotherId)
      .input('amount', sql.Decimal(19, 2), amount)
      .query(`
        SELECT TOP (1) AdvanceId
        FROM dbo.GrandmaAdvances
        WHERE MovementId = @movementId
          AND GrandmotherId = @grandmotherId
          AND Amount = @amount
        ORDER BY AdvanceId DESC;
      `);
    const advanceId = result.recordset[0]?.AdvanceId;
    assert.ok(advanceId);
    return advanceId;
  };

  const firstAdvanceId = await advance(firstGrandmother.GrandmotherId, '10.00');
  const secondAdvanceId = await advance(firstGrandmother.GrandmotherId, '10.00');
  const otherGrandmotherAdvanceId = await advance(
    secondGrandmother.GrandmotherId,
    '10.00'
  );

  const mismatchedRefund = await post(
    '/api/grandma-refunds',
    new URLSearchParams({
      movementId: String(wrongGrandmotherRefundId),
      grandmotherId: String(firstGrandmother.GrandmotherId),
      advanceId: String(otherGrandmotherAdvanceId),
      amount: '1.00'
    })
  );
  assert.equal(mismatchedRefund.status, 400);

  const refundForm = new URLSearchParams({
    movementId: String(refundId),
    grandmotherId: String(firstGrandmother.GrandmotherId)
  });
  refundForm.append('advanceId', String(firstAdvanceId));
  refundForm.append('amount', '5.00');
  refundForm.append('advanceId', String(secondAdvanceId));
  refundForm.append('amount', '10.00');
  const refundResponse = await post('/api/grandma-refunds', refundForm);
  assert.equal(refundResponse.status, 303, await refundResponse.text());

  const balanceResult = await pool
    .request()
    .input('firstId', sql.Int, firstGrandmother.GrandmotherId)
    .input('secondId', sql.Int, secondGrandmother.GrandmotherId)
    .input('expenseId', sql.BigInt, expenseId)
    .query(`
      SELECT GrandmotherId, SUM(RemainingAmount) AS RemainingAmount
      FROM dbo.v_GrandmaAdvanceBalances
      WHERE MovementId = @expenseId
        AND GrandmotherId IN (@firstId, @secondId)
      GROUP BY GrandmotherId;
    `);
  const firstBalance = balanceResult.recordset.find(
    (balance) => balance.GrandmotherId === firstGrandmother.GrandmotherId
  );
  const secondBalance = balanceResult.recordset.find(
    (balance) => balance.GrandmotherId === secondGrandmother.GrandmotherId
  );
  assert.equal(firstBalance?.RemainingAmount, 5);
  assert.equal(secondBalance?.RemainingAmount, 10);

  const page = await fetch(`${baseUrl}/grandmas`, {
    headers: { cookie },
    redirect: 'manual'
  });
  assert.equal(page.status, 200);
  const pageHtml = await page.text();
  assert.ok(pageHtml.includes('Mia madre'));
  assert.ok(pageHtml.includes('Madre di Chiara'));
  assert.ok(pageHtml.includes(marker));

  console.info('Grandma advance and refund smoke test passed.');
} finally {
  try {
    if (movementIds.length > 0) {
      const ids = movementIds.map((id, index) => `@movement${index}`).join(', ');
      const request = pool.request();
      movementIds.forEach((id, index) => {
        request.input(`movement${index}`, sql.BigInt, id);
      });
      await request.query(`
        DELETE allocation
        FROM dbo.GrandmaRefundAllocations AS allocation
        INNER JOIN dbo.GrandmaRefunds AS refund
          ON refund.RefundId = allocation.RefundId
        WHERE refund.MovementId IN (${ids});
        DELETE FROM dbo.GrandmaRefunds WHERE MovementId IN (${ids});
        DELETE FROM dbo.GrandmaAdvances WHERE MovementId IN (${ids});
        DELETE FROM dbo.MovementAllocations WHERE MovementId IN (${ids});
        DELETE FROM dbo.Movements WHERE MovementId IN (${ids});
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
