import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import sql from 'mssql';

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
const categoryIds = [];

try {
  const references = await pool.request().query(`
    SELECT TOP (1) AccountId FROM dbo.Accounts ORDER BY AccountId;
    SELECT TOP (1) MemberId FROM dbo.Members ORDER BY MemberId;
    SELECT ScopeId FROM dbo.FinanceScopes WHERE ScopeKey = N'Household';
  `);
  const accountId = references.recordsets[0][0]?.AccountId;
  const memberId = references.recordsets[1][0]?.MemberId;
  const scopeId = references.recordsets[2][0]?.ScopeId;
  assert.ok(accountId && memberId && scopeId, 'Expected seeded ledger references.');

  const marker = randomUUID();
  const expenseCategoryIds = [];
  for (const suffix of ['A', 'B']) {
    const category = await pool
      .request()
      .input('name', sql.NVarChar(100), `Ledger smoke ${marker} ${suffix}`)
      .query(`
        INSERT INTO dbo.Categories (Name, Direction)
        OUTPUT INSERTED.CategoryId
        VALUES (@name, 'Expense');
      `);
    const categoryId = category.recordset[0].CategoryId;
    categoryIds.push(categoryId);
    expenseCategoryIds.push(categoryId);
  }

  const incomeCategory = await pool
    .request()
    .input('name', sql.NVarChar(100), `Ledger smoke ${marker} income`)
    .query(`
      INSERT INTO dbo.Categories (Name, Direction)
      OUTPUT INSERTED.CategoryId
      VALUES (@name, 'Income');
    `);
  const incomeCategoryId = incomeCategory.recordset[0].CategoryId;
  categoryIds.push(incomeCategoryId);

  const createMovement = async () => {
    const result = await pool
      .request()
      .input('accountId', sql.Int, accountId)
      .input('transactionDate', sql.Date, new Date('2026-01-01'))
      .input('amount', sql.Decimal(19, 2), '50.00')
      .input('description', sql.NVarChar(500), `Ledger smoke ${marker}`)
      .query(`
        INSERT INTO dbo.Movements
          (AccountId, TransactionDate, Direction, Amount, Description)
        OUTPUT INSERTED.MovementId
        VALUES (@accountId, @transactionDate, 'Expense', @amount, @description);
      `);
    const movementId = result.recordset[0].MovementId;
    movementIds.push(movementId);
    return movementId;
  };

  const addAllocation = async (movementId, categoryId, amount) =>
    pool
      .request()
      .input('movementId', sql.BigInt, movementId)
      .input('categoryId', sql.Int, categoryId)
      .input('memberId', sql.Int, memberId)
      .input('scopeId', sql.Int, scopeId)
      .input('amount', sql.Decimal(19, 2), amount)
      .query(`
        INSERT INTO dbo.MovementAllocations
          (MovementId, CategoryId, MemberId, ScopeId, Amount)
        VALUES (@movementId, @categoryId, @memberId, @scopeId, @amount);
      `);

  const getStatus = async (movementId) => {
    const result = await pool
      .request()
      .input('movementId', sql.BigInt, movementId)
      .query(`
        SELECT AllocatedAmount, RemainingAmount, IsFullyAllocated
        FROM dbo.v_MovementAllocationStatus
        WHERE MovementId = @movementId;
      `);
    return result.recordset[0];
  };

  const completeMovementId = await createMovement();
  await addAllocation(completeMovementId, expenseCategoryIds[0], '34.50');
  await addAllocation(completeMovementId, expenseCategoryIds[1], '15.50');
  const completeStatus = await getStatus(completeMovementId);
  assert.equal(completeStatus.AllocatedAmount, 50);
  assert.equal(completeStatus.RemainingAmount, 0);
  assert.equal(completeStatus.IsFullyAllocated, true);

  const incompleteMovementId = await createMovement();
  await addAllocation(incompleteMovementId, expenseCategoryIds[0], '49.90');
  const incompleteStatus = await getStatus(incompleteMovementId);
  assert.equal(incompleteStatus.AllocatedAmount, 49.9);
  assert.equal(incompleteStatus.RemainingAmount, 0.1);
  assert.equal(incompleteStatus.IsFullyAllocated, false);

  const excessiveMovementId = await createMovement();
  await addAllocation(excessiveMovementId, expenseCategoryIds[0], '60.00');
  const excessiveStatus = await getStatus(excessiveMovementId);
  assert.equal(excessiveStatus.AllocatedAmount, 60);
  assert.equal(excessiveStatus.RemainingAmount, -10);
  assert.equal(excessiveStatus.IsFullyAllocated, false);

  await assert.rejects(() =>
    addAllocation(completeMovementId, incomeCategoryId, '1.00')
  );

  console.info('Ledger allocation smoke test passed.');
} finally {
  try {
    for (const movementId of movementIds) {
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
  } finally {
    await pool.close();
  }
}
