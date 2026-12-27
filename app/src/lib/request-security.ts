export const isSameOriginRequest = (request: Request): boolean => {
  const origin = request.headers.get('origin');
  const host =
    request.headers.get('x-forwarded-host') ?? request.headers.get('host');
  const forwardedProtocol = request.headers
    .get('x-forwarded-proto')
    ?.split(',')[0]
    .trim();
  const protocol = forwardedProtocol
    ? `${forwardedProtocol}:`
    : new URL(request.url).protocol;

  if (!origin || !host || !['http:', 'https:'].includes(protocol)) {
    return false;
  }

  try {
    return new URL(origin).origin === new URL(`${protocol}//${host}`).origin;
  } catch {
    return false;
  }
};
