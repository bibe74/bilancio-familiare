import { readdir, readFile } from 'node:fs/promises';
import sql from 'mssql';

const databaseName = 'BilancioFamiliare';
const applicationLogin = 'bilancio_app';

const requiredEnvironmentVariable = (name) => {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }

  return value;
};

const getConnectionConfig = (database, password, user = 'sa') => {
  const port = Number(requiredEnvironmentVariable('DB_PORT'));
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('DB_PORT must be a valid TCP port.');
  }

  return {
    server: requiredEnvironmentVariable('DB_SERVER'),
    port,
    database,
    user,
    password,
    options: {
      encrypt: false,
      trustServerCertificate: true
    },
    pool: {
      max: 2,
      min: 0
    }
  };
};

const loadMigrations = async () => {
  const migrationsUrl = new URL('../migrations/', import.meta.url);
  const entries = await readdir(migrationsUrl, { withFileTypes: true });
  const migrationNames = entries
    .filter(
      (entry) =>
        entry.isFile() && /^\d{3}_[a-z0-9_-]+\.sql$/i.test(entry.name)
    )
    .map((entry) => entry.name)
    .sort();

  if (migrationNames.length === 0) {
    throw new Error('No versioned SQL migrations were found.');
  }

  return Promise.all(
    migrationNames.map(async (name) => ({
      id: name,
      contents: await readFile(new URL(name, migrationsUrl), 'utf8')
    }))
  );
};

const runMigrations = async (pool, migrations) => {
  await pool.request().query(`
    IF OBJECT_ID(N'dbo.SchemaMigrations', N'U') IS NULL
    BEGIN
      CREATE TABLE dbo.SchemaMigrations (
        MigrationId nvarchar(200) NOT NULL
          CONSTRAINT PK_SchemaMigrations PRIMARY KEY,
        AppliedAtUtc datetime2(0) NOT NULL
          CONSTRAINT DF_SchemaMigrations_AppliedAtUtc DEFAULT (SYSUTCDATETIME())
      );
    END;
  `);

  for (const migration of migrations) {
    const applied = await pool
      .request()
      .input('migrationId', sql.NVarChar(200), migration.id)
      .query(
        'SELECT 1 FROM dbo.SchemaMigrations WHERE MigrationId = @migrationId'
      );

    if (applied.recordset.length > 0) {
      console.info(`Migration already applied: ${migration.id}`);
      continue;
    }

    const transaction = new sql.Transaction(pool);
    await transaction.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);

    try {
      const appliedInTransaction = await transaction
        .request()
        .input('migrationId', sql.NVarChar(200), migration.id)
        .query(
          'SELECT 1 FROM dbo.SchemaMigrations WHERE MigrationId = @migrationId'
        );

      if (appliedInTransaction.recordset.length > 0) {
        await transaction.commit();
        continue;
      }

      const batches = migration.contents
        .split(/^\s*GO\s*$/gim)
        .map((batch) => batch.trim())
        .filter(Boolean);
      for (const batch of batches) {
        await transaction.request().batch(batch);
      }
      await transaction
        .request()
        .input('migrationId', sql.NVarChar(200), migration.id)
        .query(
          'INSERT INTO dbo.SchemaMigrations (MigrationId) VALUES (@migrationId)'
        );
      await transaction.commit();
      console.info(`Applied migration: ${migration.id}`);
    } catch (error) {
      try {
        await transaction.rollback();
      } catch (rollbackError) {
        throw new AggregateError(
          [error, rollbackError],
          `Migration ${migration.id} failed and its transaction could not be rolled back.`
        );
      }

      throw error;
    }
  }
};

const main = async () => {
  const saPassword = requiredEnvironmentVariable('MSSQL_SA_PASSWORD');
  const applicationPassword = requiredEnvironmentVariable('APP_DB_PASSWORD');
  if (applicationPassword.length < 16 || /[\r\n]/.test(applicationPassword)) {
    throw new Error(
      'APP_DB_PASSWORD must contain at least 16 characters and no newlines.'
    );
  }

  const migrations = await loadMigrations();
  const server = requiredEnvironmentVariable('DB_SERVER');
  const port = Number(requiredEnvironmentVariable('DB_PORT'));
  const adminPool = await new sql.ConnectionPool(
    getConnectionConfig('master', saPassword)
  ).connect();

  let migrationPool;
  try {
    await adminPool.request().query(`
      IF DB_ID(N'${databaseName}') IS NULL
      BEGIN
        CREATE DATABASE [${databaseName}];
      END;
    `);

    const escapedPassword = applicationPassword.replaceAll("'", "''");
    await adminPool.request().query(`
      IF SUSER_ID(N'${applicationLogin}') IS NULL
      BEGIN
        CREATE LOGIN [${applicationLogin}]
          WITH PASSWORD = N'${escapedPassword}',
          DEFAULT_DATABASE = [${databaseName}],
          CHECK_POLICY = ON,
          CHECK_EXPIRATION = OFF;
      END
      ELSE
      BEGIN
        ALTER LOGIN [${applicationLogin}]
          WITH PASSWORD = N'${escapedPassword}',
          DEFAULT_DATABASE = [${databaseName}],
          CHECK_POLICY = ON,
          CHECK_EXPIRATION = OFF;
      END;
    `);

    migrationPool = await new sql.ConnectionPool({
      ...getConnectionConfig(databaseName, saPassword),
      server,
      port
    }).connect();

    await migrationPool.request().query(`
      IF DATABASE_PRINCIPAL_ID(N'${applicationLogin}') IS NULL
      BEGIN
        CREATE USER [${applicationLogin}] FOR LOGIN [${applicationLogin}];
        ALTER ROLE [db_datareader] ADD MEMBER [${applicationLogin}];
        ALTER ROLE [db_datawriter] ADD MEMBER [${applicationLogin}];
      END;
    `);

    await runMigrations(migrationPool, migrations);
  } finally {
    if (migrationPool) {
      await migrationPool.close();
    }
    await adminPool.close();
  }
};

main().catch((error) => {
  const message =
    error instanceof Error ? error.message : 'Unknown migration error';
  console.error('Database migration failed:', message);
  process.exitCode = 1;
});
