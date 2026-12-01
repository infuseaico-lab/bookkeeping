// Apply db/migrations/*.sql that haven't been applied yet, oldest first, each in its own
// transaction. Runs during the Netlify build (see netlify.toml) and can be run by hand:
//   DATABASE_URL=postgres://… npm run migrate
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import pg from 'pg';

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'db', 'migrations');

/** The direct (unpooled) connection is used: migrations hold a session-level lock. */
export function migrationUrl(env = process.env) {
  return env.DATABASE_URL_UNPOOLED || env.NETLIFY_DATABASE_URL_UNPOOLED || env.DATABASE_URL || env.NETLIFY_DATABASE_URL || '';
}

export async function migrate(connectionString, log = console.log) {
  const client = new pg.Client({ connectionString });
  await client.connect();
  try {
    await client.query('select pg_advisory_lock(7271101)');
    await client.query('create schema if not exists auth');
    await client.query('create table if not exists auth.schema_migrations (version text primary key, applied_at timestamptz not null default now())');
    const done = new Set((await client.query('select version from auth.schema_migrations')).rows.map((r) => r.version));
    const files = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
    let applied = 0;
    for (const file of files) {
      const version = file.replace(/\.sql$/, '');
      if (done.has(version)) continue;
      log(`Applying ${file}`);
      try {
        await client.query('begin');
        await client.query(readFileSync(path.join(dir, file), 'utf8'));
        await client.query('insert into auth.schema_migrations (version) values ($1)', [version]);
        await client.query('commit');
        applied++;
      } catch (e) {
        await client.query('rollback');
        throw new Error(`Migration ${file} failed: ${e.message}`);
      }
    }
    log(applied ? `Database up to date (${applied} migration${applied === 1 ? '' : 's'} applied).` : 'Database already up to date.');
  } finally {
    await client.query('select pg_advisory_unlock(7271101)').catch(() => {});
    await client.end();
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const url = migrationUrl();
  if (!url) {
    console.warn(
      '\n⚠  No database connected yet (NETLIFY_DATABASE_URL / DATABASE_URL not set): skipping migrations.\n' +
        '   Create the database in Netlify (Extensions → Netlify DB, or `npx netlify db init`), then deploy again.\n',
    );
    process.exit(0);
  }
  migrate(url).catch((e) => {
    console.error(`\n✖ ${e.message}\n`);
    process.exit(1);
  });
}
