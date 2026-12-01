/**
 * FreshBooks OAuth 2 (authorization code grant) for a one-time, interactive import.
 * Tokens are cached in .freshbooks-token.json (git-ignored) so re-runs don't need a new login;
 * the access token is refreshed with the refresh token when it expires.
 */
import { readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createInterface } from 'node:readline/promises';

/** FreshBooks API host. Overridable only so the client can be tested against a local mock server. */
export const apiBase = () => process.env.FRESHBOOKS_API_BASE?.trim() || 'https://api.freshbooks.com';
const AUTHORIZE_URL = 'https://auth.freshbooks.com/oauth/authorize';
const TOKEN_FILE = '.freshbooks-token.json';

interface StoredToken {
  access_token: string;
  refresh_token: string;
  expires_at: number; // epoch ms
}

export interface OAuthConfig {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  scopes?: string;
}

export class FreshbooksAuth {
  private token: StoredToken | null = null;
  constructor(private cfg: OAuthConfig) {}

  async accessToken(): Promise<string> {
    if (!this.token) this.token = await readToken();
    if (this.token && this.token.expires_at > Date.now() + 60_000) return this.token.access_token;
    if (this.token?.refresh_token) {
      try {
        return await this.refresh();
      } catch (e) {
        console.warn(`Saved FreshBooks login could not be refreshed (${(e as Error).message}); signing in again.`);
      }
    }
    return this.login();
  }

  /** Called when the API answers 401: force a refresh on the next call. */
  invalidate() {
    if (this.token) this.token.expires_at = 0;
  }

  private async refresh(): Promise<string> {
    const t = await tokenRequest({
      grant_type: 'refresh_token',
      client_id: this.cfg.clientId,
      client_secret: this.cfg.clientSecret,
      refresh_token: this.token!.refresh_token,
      redirect_uri: this.cfg.redirectUri,
    });
    this.token = t;
    await writeFile(TOKEN_FILE, JSON.stringify(t, null, 2), { mode: 0o600 });
    return t.access_token;
  }

  private async login(): Promise<string> {
    const url = new URL(AUTHORIZE_URL);
    url.searchParams.set('client_id', this.cfg.clientId);
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('redirect_uri', this.cfg.redirectUri);
    if (this.cfg.scopes) url.searchParams.set('scope', this.cfg.scopes);

    console.log('\nOpen this URL in your browser and approve access to FreshBooks:\n');
    console.log(`  ${url.toString()}\n`);
    const code = this.cfg.redirectUri.startsWith('http://localhost') ? await waitForLocalCallback(this.cfg.redirectUri) : await promptForCode();

    const t = await tokenRequest({
      grant_type: 'authorization_code',
      client_id: this.cfg.clientId,
      client_secret: this.cfg.clientSecret,
      code,
      redirect_uri: this.cfg.redirectUri,
    });
    this.token = t;
    await writeFile(TOKEN_FILE, JSON.stringify(t, null, 2), { mode: 0o600 });
    console.log(`Signed in to FreshBooks. Login saved to ${TOKEN_FILE} for re-runs.\n`);
    return t.access_token;
  }
}

async function readToken(): Promise<StoredToken | null> {
  try {
    return JSON.parse(await readFile(TOKEN_FILE, 'utf8')) as StoredToken;
  } catch {
    return null;
  }
}

async function tokenRequest(body: Record<string, string>): Promise<StoredToken> {
  const res = await fetch(`${apiBase()}/auth/oauth/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`FreshBooks token request failed (${res.status}): ${text.slice(0, 300)}`);
  const json = JSON.parse(text) as { access_token: string; refresh_token: string; expires_in?: number };
  return { access_token: json.access_token, refresh_token: json.refresh_token, expires_at: Date.now() + (json.expires_in ?? 3600) * 1000 };
}

/** Accept either the bare code or the whole redirected URL. */
export function extractCode(input: string): string {
  const s = input.trim();
  try {
    const u = new URL(s);
    const c = u.searchParams.get('code');
    if (c) return c;
  } catch {
    /* not a URL */
  }
  return s;
}

async function promptForCode(): Promise<string> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    for (;;) {
      const answer = await rl.question('After approving, paste the code shown on the page (or the full URL you were sent to): ');
      const code = extractCode(answer);
      if (code) return code;
    }
  } finally {
    rl.close();
  }
}

function waitForLocalCallback(redirectUri: string): Promise<string> {
  const u = new URL(redirectUri);
  return new Promise((resolve, reject) => {
    const server = createServer((req, res) => {
      const url = new URL(req.url ?? '/', redirectUri);
      if (url.pathname !== u.pathname) {
        res.writeHead(404).end();
        return;
      }
      const code = url.searchParams.get('code');
      res.writeHead(200, { 'Content-Type': 'text/plain' }).end(code ? 'FreshBooks authorized. You can close this tab and return to the terminal.' : 'No code received.');
      server.close();
      if (code) resolve(code);
      else reject(new Error(url.searchParams.get('error_description') ?? 'Authorization was not granted.'));
    });
    server.listen(Number(u.port || 80), u.hostname, () => console.log(`Waiting for FreshBooks to redirect to ${redirectUri} …`));
  });
}
