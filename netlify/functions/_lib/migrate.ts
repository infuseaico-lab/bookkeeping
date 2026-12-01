/**
 * Database setup: apply db/migrations/*.sql that haven't been applied yet, in order.
 * Used by the build (scripts/migrate.ts) and, as a safety net, by the server on first use
 * when the build couldn't reach the database.
 *
 * Everything pending is applied in one transaction under a transaction-level advisory lock,
 * so it is all-or-nothing, safe when several requests start at once, and works through
 * connection poolers.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import pg from 'pg';

/** Names Netlify DB / Neon / you might use for the connection string, in order of preference. */
const POOLED = ['DATABASE_URL', 'NETLIFY_DATABASE_URL', 'NETLIFY_DB_URL', 'NEON_DATABASE_URL', 'POSTGRES_URL'];
const DIRECT = ['DATABASE_URL_UNPOOLED', 'NETLIFY_DATABASE_URL_UNPOOLED', 'NETLIFY_DB_URL_UNPOOLED', 'NEON_DATABASE_URL_UNPOOLED', 'POSTGRES_URL_NON_POOLING'];

type Env = Record<string, string | undefined>;
const first = (env: Env, names: string[]) => names.map((n) => env[n]?.trim()).find((v) => v) || undefined;

/** The connection string for normal queries (pooled when available). */
export function databaseUrlFrom(env: Env): string | undefined {
  return first(env, POOLED) ?? first(env, DIRECT);
}

/** The connection string for setting up the database (direct when available). */
export function migrationUrlFrom(env: Env): string | undefined {
  return first(env, DIRECT) ?? first(env, POOLED);
}

export const DB_URL_NAMES = POOLED.join(', ');

/** Where the migration files are: next to the repo root in builds, bundled with the function at runtime. */
export function findMigrationsDir(): string | null {
  const candidates = [
    path.join(process.cwd(), 'db', 'migrations'),
    path.join(process.env.LAMBDA_TASK_ROOT ?? '/var/task', 'db', 'migrations'),
  ];
  return candidates.find((d) => existsSync(d)) ?? null;
}

export function migrationFiles(dir: string): { version: string; file: string }[] {
  return readdirSync(dir)
    .filter((f) => f.endsWith('.sql'))
    .sort()
    .map((f) => ({ version: f.replace(/\.sql$/, ''), file: path.join(dir, f) }));
}

/** Apply pending migrations. Returns the versions applied. */
export async function migrate(connectionString: string, dir: string, log: (msg: string) => void = console.log): Promise<string[]> {
  const client = new pg.Client({ connectionString });
  await client.connect();
  try {
    await client.query('begin');
    await client.query('select pg_advisory_xact_lock(7271101)');
    await client.query('create schema if not exists auth');
    await client.query('create table if not exists auth.schema_migrations (version text primary key, applied_at timestamptz not null default now())');
    const done = new Set((await client.query('select version from auth.schema_migrations')).rows.map((r) => r.version as string));
    const applied: string[] = [];
    for (const m of migrationFiles(dir)) {
      if (done.has(m.version)) continue;
      log(`Applying ${m.version}.sql`);
      try {
        await client.query(readFileSync(m.file, 'utf8'));
      } catch (e) {
        throw new Error(`Migration ${m.version}.sql failed: ${(e as Error).message}`);
      }
      await client.query('insert into auth.schema_migrations (version) values ($1)', [m.version]);
      applied.push(m.version);
    }
    await client.query('commit');
    log(applied.length ? `Database up to date (${applied.length} migration${applied.length === 1 ? '' : 's'} applied).` : 'Database already up to date.');
    return applied;
  } catch (e) {
    await client.query('rollback').catch(() => {});
    throw e;
  } finally {
    await client.end();
  }
}

/** True when every migration file has been applied. */
export async function isUpToDate(query: (sql: string) => Promise<{ rows: { version: string }[] }>, dir: string): Promise<boolean> {
  try {
    const done = new Set((await query('select version from auth.schema_migrations')).rows.map((r) => r.version));
    return migrationFiles(dir).every((m) => done.has(m.version));
  } catch {
    return false; // table missing: nothing applied yet
  }
}
