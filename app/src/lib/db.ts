import sql from 'mssql';

const requiredEnvironmentVariable = (name: string): string => {
  const value = process.env[name];

  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }

  return value;
};

let poolPromise: ReturnType<typeof sql.connect> | undefined;

export const getDatabasePool = () => {
  if (!poolPromise) {
    const port = Number(process.env.DB_PORT ?? '1433');

    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new Error('DB_PORT must be a valid TCP port.');
    }

    poolPromise = sql
      .connect({
        server: requiredEnvironmentVariable('DB_SERVER'),
        port,
        database: requiredEnvironmentVariable('DB_NAME'),
        user: requiredEnvironmentVariable('DB_USER'),
        password: requiredEnvironmentVariable('DB_PASSWORD'),
        options: {
          encrypt: process.env.DB_ENCRYPT === 'true',
          trustServerCertificate:
            process.env.DB_TRUST_SERVER_CERTIFICATE !== 'false'
        }
      })
      .catch((error: unknown) => {
        poolPromise = undefined;
        throw error;
      });
  }

  return poolPromise;
};
