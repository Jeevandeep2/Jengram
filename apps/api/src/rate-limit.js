export function rateLimitKey(request) {
  const route = request.routeOptions?.url || request.url.split('?')[0];
  return `${request.ip}:${request.method}:${route}`;
}
