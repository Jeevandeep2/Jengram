export function rateLimitKey(request) {
  const route = request.routeOptions?.url || request.url.split('?')[0];
  const email = request.method === 'POST' && route === '/api/auth/login' && typeof request.body?.email === 'string'
    ? request.body.email.trim().toLowerCase()
    : '';
  return `${request.ip}:${request.method}:${route}${email ? `:${email}` : ''}`;
}
