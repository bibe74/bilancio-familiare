import sql from 'mssql';
import { hashPassword } from '../shared/password.mjs';

const requiredEnvironmentVariable = (name) => {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }

  return value;
};

const main = async () => {
  const pool = await new sql.ConnectionPool({
    server: requiredEnvironmentVariable('DB_SERVER'),
    port: Number(requiredEnvironmentVariable('DB_PORT')),
    database: requiredEnvironmentVariable('DB_NAME'),
    user: requiredEnvironmentVariable('DB_USER'),
    password: requiredEnvironmentVariable('DB_PASSWORD'),
    options: {
      encrypt: false,
      trustServerCertificate: true
    }
  }).connect();

  try {
    const existingUser = await pool
      .request()
      .query('SELECT TOP (1) UserId FROM dbo.AppUsers');
    if (existingUser.recordset.length > 0) {
      console.info('Initial application account already exists.');
      return;
    }

    const username = requiredEnvironmentVariable('APP_INITIAL_USERNAME').trim();
    const password = requiredEnvironmentVariable('APP_INITIAL_PASSWORD');
    if (username.length === 0 || username.length > 128) {
      throw new Error('APP_INITIAL_USERNAME must contain 1 to 128 characters.');
    }
    if (password.length < 12 || password.length > 1024) {
      throw new Error(
        'APP_INITIAL_PASSWORD must contain between 12 and 1024 characters.'
      );
    }

    const passwordHash = await hashPassword(password);
    await pool
      .request()
      .input('username', sql.NVarChar(128), username)
      .input('passwordHash', sql.NVarChar(512), passwordHash)
      .query(
        'INSERT INTO dbo.AppUsers (Username, PasswordHash) VALUES (@username, @passwordHash)'
      );
    console.info('Created the initial application account.');
  } finally {
    await pool.close();
  }
};

main().catch((error) => {
  const message =
    error instanceof Error ? error.message : 'Unknown account bootstrap error';
  console.error('Application account bootstrap failed:', message);
  process.exitCode = 1;
});
