/**
 * Postgres access for the server functions.
 *
 * Every request from the browser runs inside a transaction as the `anon` or `authenticated`
 * role with the user's id in `request.jwt.claim.sub`, so the row-level security policies in
 * db/migrations decide what each person can read and change. Trusted server work (the Stripe
 * webhook, sign-in bookkeeping) runs as the database owner.
 */
import pg from 'pg';
import { HttpError, env } from './env';

let pool: pg.Pool | null = null;

export function databaseUrl(): string | undefined {
  return env('DATABASE_URL') ?? env('NETLIFY_DATABASE_URL');
}

export function getPool(): pg.Pool {
  if (pool) return pool;
  const connectionString = databaseUrl();
  if (!connectionString) {
    throw new HttpError(503, 'The database isn’t connected yet. In Netlify, add Netlify DB to this site (or set DATABASE_URL), then deploy again.');
  }
  pool = new pg.Pool({ connectionString, max: 3, idleTimeoutMillis: 10_000, connectionTimeoutMillis: 10_000 });
  pool.on('error', (e) => console.error('Postgres pool error', e));
  return pool;
}

export type Db = Pick<pg.PoolClient, 'query'>;

/** Run `fn` in a transaction as the database owner (no row-level security). */
export async function asOwner<T>(fn: (db: Db) => Promise<T>): Promise<T> {
  const client = await getPool().connect();
  try {
    await client.query('begin');
    const out = await fn(client);
    await client.query('commit');
    return out;
  } catch (e) {
    await client.query('rollback').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

/**
 * Trusted server work (Stripe webhook, checkout, FreshBooks import with SERVICE_API_KEY):
 * runs as the owner and identifies itself to the SQL functions as 'service_role'.
 */
export async function asService<T>(fn: (db: Db) => Promise<T>): Promise<T> {
  return asOwner(async (db) => {
    await db.query(`select set_config('request.jwt.claim.role', 'service_role', true)`);
    return fn(db);
  });
}

export interface Caller {
  role: 'anon' | 'authenticated';
  userId: string | null;
  email?: string | null;
}

export const ANON: Caller = { role: 'anon', userId: null };

/** Run `fn` in a transaction as the caller, with row-level security applied. */
export async function asCaller<T>(caller: Caller, fn: (db: Db) => Promise<T>): Promise<T> {
  return asOwner(async (db) => {
    // The role name comes from a fixed set, never from the request.
    await db.query(caller.role === 'authenticated' ? 'set local role authenticated' : 'set local role anon');
    await db.query(
      `select set_config('request.jwt.claim.sub', $1, true),
              set_config('request.jwt.claim.role', $2, true),
              set_config('request.jwt.claims', $3, true)`,
      [caller.userId ?? '', caller.role, JSON.stringify({ sub: caller.userId, role: caller.role, email: caller.email ?? null })],
    );
    return fn(db);
  });
}

/** A Postgres error as PostgREST reports it: { code, message, details, hint } with a matching HTTP status. */
export function pgErrorResponse(e: unknown): { status: number; body: Record<string, unknown> } | null {
  const err = e as { code?: string; message?: string; detail?: string; hint?: string };
  if (!err || typeof err.code !== 'string' || !/^[0-9A-Z]{5}$/.test(err.code)) return null;
  const c = err.code;
  const status =
    c === '23505' || c === '23503' ? 409
    : c === '42501' ? 403
    : c === '42P01' || c === '42883' ? 404
    : c.startsWith('23') || c.startsWith('22') || c === 'P0001' || c === '42703' || c === '42804' ? 400
    : 500;
  return { status, body: { code: c, message: err.message ?? 'Database error', details: err.detail ?? null, hint: err.hint ?? null } };
}
