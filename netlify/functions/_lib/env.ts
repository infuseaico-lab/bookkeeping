export function env(name: string): string | undefined {
  const v = process.env[name];
  return v && v.trim() ? v.trim() : undefined;
}

export function requireEnv(name: string): string {
  const v = env(name);
  if (!v) throw new HttpError(500, `Server is missing the ${name} environment variable.`);
  return v;
}

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

export function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });
}

/** Wrap a handler so thrown HttpErrors become JSON responses and others are logged. */
export function handler(fn: (req: Request) => Promise<Response>) {
  return async (req: Request): Promise<Response> => {
    try {
      return await fn(req);
    } catch (err) {
      if (err instanceof HttpError) return json(err.status, { error: err.message });
      console.error(err);
      return json(500, { error: 'Unexpected server error.' });
    }
  };
}

/** Public base URL of the site, for links in emails and Stripe redirects. */
export function appUrl(req: Request): string {
  return (env('APP_URL') ?? env('URL') ?? new URL(req.url).origin).replace(/\/$/, '');
}
