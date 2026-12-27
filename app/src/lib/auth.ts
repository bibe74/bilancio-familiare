import { createHash, randomBytes } from 'node:crypto';
import sql from 'mssql';
import { getDatabasePool } from './db';

export const sessionCookieName = 'bilancio_session';
export const sessionLifetimeSeconds = 12 * 60 * 60;

export interface AuthenticatedUser {
  id: number;
  username: string;
}

const hashSessionToken = (token: string) =>
  createHash('sha256').update(token).digest('hex');

export const createAuthSession = async (userId: number) => {
  const token = randomBytes(32).toString('base64url');
  const pool = await getDatabasePool();

  await pool
    .request()
    .input('sessionHash', sql.Char(64), hashSessionToken(token))
    .input('userId', sql.Int, userId)
    .input('lifetimeSeconds', sql.Int, sessionLifetimeSeconds)
    .query(`
      DELETE FROM dbo.AuthSessions
      WHERE ExpiresAtUtc <= SYSUTCDATETIME()
         OR RevokedAtUtc < DATEADD(DAY, -30, SYSUTCDATETIME());

      INSERT INTO dbo.AuthSessions (SessionIdHash, UserId, ExpiresAtUtc)
      VALUES (
        @sessionHash,
        @userId,
        DATEADD(SECOND, @lifetimeSeconds, SYSUTCDATETIME())
      );
    `);

  return token;
};

export const findSessionUser = async (token: string) => {
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) {
    return null;
  }

  const pool = await getDatabasePool();
  const result = await pool
    .request()
    .input('sessionHash', sql.Char(64), hashSessionToken(token))
    .query(`
      SELECT TOP (1) userRecord.UserId, userRecord.Username
      FROM dbo.AuthSessions AS sessionRecord
      INNER JOIN dbo.AppUsers AS userRecord
        ON userRecord.UserId = sessionRecord.UserId
      WHERE sessionRecord.SessionIdHash = @sessionHash
        AND sessionRecord.RevokedAtUtc IS NULL
        AND sessionRecord.ExpiresAtUtc > SYSUTCDATETIME();
    `);

  const user = result.recordset[0] as
    | { UserId: number; Username: string }
    | undefined;

  return user ? { id: user.UserId, username: user.Username } : null;
};

export const revokeAuthSession = async (token: string) => {
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) {
    return;
  }

  const pool = await getDatabasePool();
  await pool
    .request()
    .input('sessionHash', sql.Char(64), hashSessionToken(token))
    .query(`
      UPDATE dbo.AuthSessions
      SET RevokedAtUtc = SYSUTCDATETIME()
      WHERE SessionIdHash = @sessionHash
        AND RevokedAtUtc IS NULL;
    `);
};
