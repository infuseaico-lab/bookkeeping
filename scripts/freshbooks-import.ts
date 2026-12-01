/**
 * One-time import from the FreshBooks API into SuiteBooks.
 *
 *   npm run import:freshbooks -- --account-email you@example.com --dry-run
 *   npm run import:freshbooks -- --account-email you@example.com
 *
 * Options:
 *   --account-email <email>   SuiteBooks login whose account receives the data
 *   --account-id <uuid>       ...or the SuiteBooks account id directly
 *   --business <id>           FreshBooks business account_id (only needed if you have several)
 *   --dry-run                 read everything and report, write nothing
 *
 * Environment (.env): FRESHBOOKS_CLIENT_ID, FRESHBOOKS_CLIENT_SECRET, FRESHBOOKS_REDIRECT_URI,
 * SUITEBOOKS_URL (e.g. https://suitebooks.online), SERVICE_API_KEY (the same value as in Netlify).
 * Optional: FRESHBOOKS_SCOPES.
 */
import { existsSync } from 'node:fs';
import { formatSummary, runImport } from '../shared/import/freshbooksImporter';
import { FreshbooksApi } from './freshbooks/api';
import { FreshbooksAuth } from './freshbooks/auth';
import { SupabaseTarget, resolveAccountId } from './freshbooks/target';

function args() {
  const out: Record<string, string | boolean> = {};
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) continue;
    const key = a.slice(2);
    const next = argv[i + 1];
    if (next && !next.startsWith('--')) {
      out[key] = next;
      i++;
    } else out[key] = true;
  }
  return out;
}

function env(name: string, fallback?: string): string {
  const v = process.env[name]?.trim() || (fallback ? process.env[fallback]?.trim() : undefined);
  if (!v) {
    console.error(`Missing ${name} in .env (see .env.example).`);
    process.exit(1);
  }
  return v;
}

async function main() {
  if (existsSync('.env')) process.loadEnvFile('.env');
  const a = args();
  if (a.help) {
    console.log('Usage: npm run import:freshbooks -- --account-email you@example.com [--business <id>] [--dry-run]');
    return;
  }

  const auth = new FreshbooksAuth({
    clientId: env('FRESHBOOKS_CLIENT_ID'),
    clientSecret: env('FRESHBOOKS_CLIENT_SECRET'),
    redirectUri: env('FRESHBOOKS_REDIRECT_URI'),
    scopes: process.env.FRESHBOOKS_SCOPES?.trim() || undefined,
  });
  const fb = new FreshbooksApi(auth);

  const db = SupabaseTarget.fromEnv(env('SUITEBOOKS_URL', 'APP_URL'), env('SERVICE_API_KEY'));
  const accountId = await resolveAccountId(db, { accountId: a['account-id'] as string, email: a['account-email'] as string });

  const businesses = await fb.businesses();
  const wanted = (a.business as string) || process.env.FRESHBOOKS_ACCOUNT_ID?.trim();
  const business = wanted ? businesses.find((b) => b.account_id === wanted) : businesses.length === 1 ? businesses[0] : undefined;
  if (!business) {
    console.error(
      businesses.length
        ? `Choose a FreshBooks business with --business:\n${businesses.map((b) => `  --business ${b.account_id}   (${b.name})`).join('\n')}`
        : 'This FreshBooks login has no businesses with accounting access.',
    );
    process.exit(1);
  }
  fb.setAccountId(business.account_id);
  console.log(`Importing FreshBooks business "${business.name}" (${business.account_id}) into SuiteBooks account ${accountId}${a['dry-run'] ? ' — DRY RUN' : ''}.`);

  const summary = await runImport(fb, new SupabaseTarget(db, accountId), { dryRun: Boolean(a['dry-run']), log: (m) => console.log(m) });
  console.log(formatSummary(summary));
  if (summary.failures.length) process.exitCode = 2;
}

main().catch((e) => {
  console.error(`\nImport stopped: ${(e as Error).message}`);
  process.exit(1);
});
