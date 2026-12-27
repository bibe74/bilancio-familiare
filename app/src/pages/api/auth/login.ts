import type { APIRoute } from 'astro';
import sql from 'mssql';
import { verifyPassword } from '../../../../shared/password.mjs';
import { getDatabasePool } from '../../../lib/db';
import {
  createAuthSession,
  sessionCookieName,
  sessionLifetimeSeconds
} from '../../../lib/auth';
import { isSameOriginRequest } from '../../../lib/request-security';

type UserCredentials = {
  UserId: number;
  Username: string;
  PasswordHash: string;
};

const getSafeDestination = (value: string | null, requestUrl: string) => {
  if (!value) {
    return '/';
  }

  const destination = new URL(value, requestUrl);
  return destination.origin === new URL(requestUrl).origin
    ? `${destination.pathname}${destination.search}${destination.hash}`
    : '/';
};

export const POST: APIRoute = async ({ request, cookies, redirect }) => {
  if (!isSameOriginRequest(request)) {
    console.warn('Rejected cross-origin login request.');
    return new Response('Forbidden', { status: 403 });
  }

  const contentLength = Number(request.headers.get('content-length') ?? '0');
  if (contentLength > 4096) {
    return new Response('Form submission is too large.', { status: 413 });
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch (error) {
    const message =
      error instanceof Error ? error.message : 'Unknown form parsing error';
    console.warn('Rejected malformed login form:', message);
    return new Response('Invalid form submission.', { status: 400 });
  }

  const usernameField = form.get('username');
  const passwordField = form.get('password');
  const nextField = form.get('next');
  const next = typeof nextField === 'string' ? nextField : '/';
  const destination = getSafeDestination(next, request.url);
  if (
    typeof usernameField !== 'string' ||
    typeof passwordField !== 'string' ||
    usernameField.trim().length === 0 ||
    usernameField.length > 128 ||
    passwordField.length === 0 ||
    passwordField.length > 1024
  ) {
    return redirect(
      `/login?error=invalid&next=${encodeURIComponent(destination)}`,
      303
    );
  }

  const pool = await getDatabasePool();
  const result = await pool
    .request()
    .input('username', sql.NVarChar(128), usernameField.trim())
    .query(`
      SELECT TOP (1) UserId, Username, PasswordHash
      FROM dbo.AppUsers
      WHERE Username = @username;
    `);
  const user = result.recordset[0] as UserCredentials | undefined;

  if (!user || !(await verifyPassword(passwordField, user.PasswordHash))) {
    const loginUrl = new URL('/login', request.url);
    loginUrl.searchParams.set('error', 'invalid');
    if (destination !== '/') {
      loginUrl.searchParams.set('next', destination);
    }

    return redirect(`${loginUrl.pathname}${loginUrl.search}`, 303);
  }

  const token = await createAuthSession(user.UserId);
  cookies.set(sessionCookieName, token, {
    httpOnly: true,
    secure: process.env.COOKIE_SECURE === 'true',
    sameSite: 'strict',
    path: '/',
    maxAge: sessionLifetimeSeconds
  });

  return redirect(destination, 303);
};
