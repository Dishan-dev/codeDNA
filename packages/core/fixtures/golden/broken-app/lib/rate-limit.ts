export function withRateLimit(handler: (request: Request) => Promise<Response>) {
  return async (request: Request) => handler(request);
}
