// Apply pending db/migrations during the Netlify build (see netlify.toml), or by hand:
//   DATABASE_URL=postgres://… npm run migrate
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DB_URL_NAMES, migrate, migrationUrlFrom } from '../netlify/functions/_lib/migrate';

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'db', 'migrations');
const url = migrationUrlFrom(process.env);

if (!url) {
  const seen = Object.keys(process.env).filter((k) => /DATABASE|DB_URL|POSTGRES|NEON/i.test(k));
  console.warn(
    `\n⚠  No database connection string found (looked for ${DB_URL_NAMES}): skipping migrations at build time.\n` +
      `   Database-looking variables available to this build: ${seen.length ? seen.join(', ') : 'none'}.\n` +
      '   The site will set the database up itself on its first request once the function can see the database.\n',
  );
  process.exit(0);
}

migrate(url, dir).catch((e) => {
  console.error(`\n✖ ${(e as Error).message}\n`);
  process.exit(1);
});
