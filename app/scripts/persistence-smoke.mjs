import assert from 'node:assert/strict';
import sql from 'mssql';

const phase = process.env.PERSISTENCE_TEST_PHASE;
const marker = process.env.PERSISTENCE_TEST_MARKER;
if (!['create', 'verify'].includes(phase) || !marker) {
  throw new Error(
    'PERSISTENCE_TEST_PHASE and PERSISTENCE_TEST_MARKER are required.'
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

try {
  if (phase === 'create') {
    const accountResult = await pool.request().query(`
      SELECT TOP (1) AccountId
      FROM dbo.Accounts
      WHERE IsActive = 1 AND CurrencyCode = 'EUR'
      ORDER BY AccountId;
    `);
    const accountId = accountResult.recordset[0]?.AccountId;
    assert.ok(accountId, 'Expected an active EUR account.');

    const result = await pool
      .request()
      .input('accountId', sql.Int, accountId)
      .input('marker', sql.NVarChar(500), `Persistence smoke ${marker}`)
      .query(`
        INSERT INTO dbo.Movements
          (AccountId, TransactionDate, Direction, Amount, Description)
        OUTPUT INSERTED.MovementId
        VALUES (@accountId, '2099-12-31', 'Expense', 1234.56, @marker);
      `);
    assert.ok(result.recordset[0]?.MovementId);
    console.info('Persistence smoke record created.');
  } else {
    const result = await pool
      .request()
      .input('marker', sql.NVarChar(500), `Persistence smoke ${marker}`)
      .query(`
        SELECT MovementId
        FROM dbo.Movements
        WHERE Description = @marker;
      `);
    assert.equal(result.recordset.length, 1, 'Expected the record to survive restart.');

    const migrationResult = await pool.request().query(`
      SELECT 1
      FROM dbo.SchemaMigrations
      WHERE MigrationId = N'010_allow_excluding_invalid_excel_rows.sql';
    `);
    assert.equal(migrationResult.recordset.length, 1);
    console.info('Persistence smoke record and schema survived restart.');
  }
} finally {
  if (phase === 'verify') {
    await pool
      .request()
      .input('marker', sql.NVarChar(500), `Persistence smoke ${marker}`)
      .query(`
        DELETE allocation
        FROM dbo.MovementAllocations AS allocation
        INNER JOIN dbo.Movements AS movement
          ON movement.MovementId = allocation.MovementId
        WHERE movement.Description = @marker;

        DELETE FROM dbo.Movements
        WHERE Description = @marker;
      `);
  }
  await pool.close();
}
