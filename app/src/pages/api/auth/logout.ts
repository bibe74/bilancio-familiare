import type { APIRoute } from 'astro';
import {
  revokeAuthSession,
  sessionCookieName
} from '../../../lib/auth';
import { isSameOriginRequest } from '../../../lib/request-security';

export const POST: APIRoute = async ({ request, cookies, redirect }) => {
  if (!isSameOriginRequest(request)) {
    console.warn('Rejected cross-origin logout request.');
    return new Response('Forbidden', { status: 403 });
  }

  const token = cookies.get(sessionCookieName)?.value;
  if (token) {
    await revokeAuthSession(token);
    cookies.delete(sessionCookieName, { path: '/' });
  }

  return redirect('/login', 303);
};
