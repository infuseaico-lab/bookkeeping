/**
 * /api/* — the app's backend. The browser talks to it with supabase-js, which sends:
 *   /api/rest/v1/…     data (tables, views, functions), with row-level security
 *   /api/auth/v1/…     sign-up, sign-in, sessions, password reset
 *   /api/storage/v1/…  business logos
 */
import { HttpError } from './_lib/env';
import { ANON, asCaller, asService, pgErrorResponse, type Db } from './_lib/db';
import { handleRpc, handleTable } from './_lib/rest';
import { AuthError, callerFromRequest, handleAuth } from './_lib/auth';
import { handleStorage } from './_lib/storage';

const jsonResponse = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

export default async function api(req: Request): Promise<Response> {
  const url = new URL(req.url);
  // Reached as /api/… (rewritten by netlify.toml) or directly as /.netlify/functions/api/….
  const rest = url.pathname.replace(/^\/\.netlify\/functions\/api\/?/, '').replace(/^\/api\/?/, '');
  const area = rest.startsWith('auth/v1/') ? 'auth' : rest.startsWith('storage/v1/') ? 'storage' : rest.startsWith('rest/v1/') ? 'rest' : null;

  try {
    if (area === 'auth') return await handleAuth(req, rest.slice('auth/v1/'.length), url.searchParams);

    if (area === 'storage') {
      const sub = rest.slice('storage/v1/'.length);
      // Public logo downloads don't need (or look at) a sign-in.
      const caller = sub.startsWith('object/public/') ? ANON : await callerFromRequest(req);
      return await handleStorage(req, sub, caller === 'service' ? ANON : caller);
    }

    if (area === 'rest') {
      const caller = await callerFromRequest(req);
      const sub = rest.slice('rest/v1/'.length);
      const run = <T>(fn: (db: Db) => Promise<T>) => (caller === 'service' ? asService(fn) : asCaller(caller, fn));
      const rpc = /^rpc\/([a-z_][a-z0-9_]*)$/.exec(sub);
      if (rpc) return await run((db) => handleRpc(db, req, rpc[1], url.searchParams));
      if (/^[a-z_][a-z0-9_]*$/.test(sub)) return await run((db) => handleTable(db, req, sub, url.searchParams));
    }

    return jsonResponse(404, { code: 'PGRST125', message: 'Not found', details: null, hint: null });
  } catch (e) {
    if (e instanceof AuthError) return jsonResponse(e.status, { code: e.status, error_code: e.errorCode, msg: e.message });
    if (e instanceof HttpError) {
      return area === 'auth'
        ? jsonResponse(e.status, { code: e.status, error_code: 'request_failed', msg: e.message })
        : jsonResponse(e.status, { code: e.status === 401 ? 'PGRST301' : 'PGRST100', message: e.message, details: null, hint: null });
    }
    const pgErr = pgErrorResponse(e);
    if (pgErr) return jsonResponse(pgErr.status, pgErr.body);
    console.error('api error', e);
    const msg = (e as Error)?.message ?? '';
    if (/ECONNREFUSED|ENOTFOUND|timeout|terminat/i.test(msg)) return jsonResponse(503, { code: 'PGRST000', message: 'The database can’t be reached right now. Try again in a moment.', details: null, hint: null });
    return jsonResponse(500, { code: 'XX000', message: 'Unexpected server error.', details: null, hint: null });
  }
}
