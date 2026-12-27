import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import sql from 'mssql';

const baseUrl = process.env.AUTH_TEST_URL ?? 'http://app:4321';
const username = process.env.APP_INITIAL_USERNAME;
const password = process.env.APP_INITIAL_PASSWORD;
if (!username || !password) {
  throw new Error(
    'APP_INITIAL_USERNAME and APP_INITIAL_PASSWORD are required for the auth smoke test.'
  );
}

const origin = new URL(baseUrl).origin;
const cookieName = 'bilancio_session';
const getCookieValue = (response) => {
  const cookie = response.headers
    .getSetCookie()
    .find((value) => value.startsWith(`${cookieName}=`));
  assert.ok(cookie, 'Expected the login response to set a session cookie.');
  return cookie.split(';', 1)[0].slice(cookieName.length + 1);
};

const login = (loginPassword, requestOrigin = origin) =>
  fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    redirect: 'manual',
    headers: {
      origin: requestOrigin,
      'content-type': 'application/x-www-form-urlencoded'
    },
    body: new URLSearchParams({
      username,
      password: loginPassword,
      next: '/'
    })
  });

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

try {
  const storedUser = await pool
    .request()
    .input('username', sql.NVarChar(128), username)
    .query(
      'SELECT PasswordHash FROM dbo.AppUsers WHERE Username = @username'
    );
  assert.equal(storedUser.recordset.length, 1);
  assert.notEqual(storedUser.recordset[0].PasswordHash, password);
  assert.match(storedUser.recordset[0].PasswordHash, /^scrypt\$/);

  const unauthenticatedPage = await fetch(`${baseUrl}/`, {
    redirect: 'manual'
  });
  assert.equal(unauthenticatedPage.status, 302);
  assert.match(unauthenticatedPage.headers.get('location'), /^\/login\?/);

  const crossOriginLogin = await login(password, 'https://attacker.example');
  assert.equal(crossOriginLogin.status, 403);

  const invalidLogin = await login('incorrect-test-password');
  assert.equal(invalidLogin.status, 303);
  assert.match(invalidLogin.headers.get('location'), /error=invalid/);
  assert.equal(invalidLogin.headers.getSetCookie().length, 0);

  const firstLogin = await login(password);
  assert.equal(firstLogin.status, 303);
  assert.equal(firstLogin.headers.get('location'), '/');
  const firstCookie = firstLogin.headers
    .getSetCookie()
    .find((value) => value.startsWith(`${cookieName}=`));
  assert.ok(firstCookie);
  assert.match(firstCookie, /HttpOnly/i);
  assert.match(firstCookie, /SameSite=Strict/i);
  const firstToken = getCookieValue(firstLogin);

  const sessionHash = createHash('sha256').update(firstToken).digest('hex');
  await pool
    .request()
    .input('sessionHash', sql.Char(64), sessionHash)
    .query(`
      UPDATE dbo.AuthSessions
      SET ExpiresAtUtc = DATEADD(SECOND, -1, SYSUTCDATETIME())
      WHERE SessionIdHash = @sessionHash;
    `);

  const expiredSession = await fetch(`${baseUrl}/`, {
    headers: { cookie: `${cookieName}=${firstToken}` },
    redirect: 'manual'
  });
  assert.equal(expiredSession.status, 302);
  assert.match(expiredSession.headers.get('location'), /^\/login\?/);

  const secondLogin = await login(password);
  assert.equal(secondLogin.status, 303);
  const secondToken = getCookieValue(secondLogin);
  const authenticatedPage = await fetch(`${baseUrl}/`, {
    headers: { cookie: `${cookieName}=${secondToken}` },
    redirect: 'manual'
  });
  assert.equal(authenticatedPage.status, 200);

  const logout = await fetch(`${baseUrl}/api/auth/logout`, {
    method: 'POST',
    redirect: 'manual',
    headers: {
      origin: 'https://attacker.example',
      cookie: `${cookieName}=${secondToken}`
    }
  });
  assert.equal(logout.status, 403);

  const sessionAfterRejectedLogout = await fetch(`${baseUrl}/`, {
    headers: { cookie: `${cookieName}=${secondToken}` },
    redirect: 'manual'
  });
  assert.equal(sessionAfterRejectedLogout.status, 200);

  const validLogout = await fetch(`${baseUrl}/api/auth/logout`, {
    method: 'POST',
    redirect: 'manual',
    headers: {
      origin,
      cookie: `${cookieName}=${secondToken}`
    }
  });
  assert.equal(validLogout.status, 303);
  assert.equal(validLogout.headers.get('location'), '/login');

  const revokedSession = await fetch(`${baseUrl}/`, {
    headers: { cookie: `${cookieName}=${secondToken}` },
    redirect: 'manual'
  });
  assert.equal(revokedSession.status, 302);

  console.info('Authentication smoke test passed.');
} finally {
  await pool.close();
}
