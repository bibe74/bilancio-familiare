import { defineMiddleware } from 'astro:middleware';
import {
  findSessionUser,
  sessionCookieName
} from './lib/auth';

const publicPaths = new Set([
  '/login',
  '/api/auth/login',
  '/api/health',
  '/favicon.ico',
  '/favicon.svg'
]);

export const onRequest = defineMiddleware(async (context, next) => {
  context.locals.user = null;
  const path = context.url.pathname;
  if (publicPaths.has(path) || path.startsWith('/_astro/')) {
    return next();
  }

  const token = context.cookies.get(sessionCookieName)?.value;
  const user = token ? await findSessionUser(token) : null;
  if (!user) {
    if (token) {
      context.cookies.delete(sessionCookieName, { path: '/' });
    }

    if (path.startsWith('/api/')) {
      return Response.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const returnTo = `${path}${context.url.search}`;
    return context.redirect(`/login?next=${encodeURIComponent(returnTo)}`);
  }

  context.locals.user = user;
  const response = await next();
  response.headers.set('Cache-Control', 'no-store');
  return response;
});
