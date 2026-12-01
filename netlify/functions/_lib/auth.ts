/**
 * Sign-in for SuiteBooks, answering the same requests as Supabase Auth (GoTrue) so the
 * browser's supabase-js client works unchanged: sign up with email confirmation, sign in,
 * refresh, sign out, forgot / reset password.
 *
 * - Passwords: bcrypt (pgcrypto `crypt` with `gen_salt('bf', 10)`), checked inside Postgres.
 * - Access tokens: HS256 JWTs valid for an hour, signed with a secret generated in the database.
 * - Refresh tokens: random, stored hashed, rotated on every use.
 * - Emailed links: random, stored hashed, single use; 24 hours to confirm, 1 hour to reset.
 */
import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { HttpError, appUrl, env } from './env';
import { asOwner, type Caller, type Db } from './db';
import { emailProvider, sendMail } from './mailer';
import { esc } from './emailHtml';

const ACCESS_TTL = 3600;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const RESEND_SECONDS = 60;
const MAX_FAILED_LOGINS = 10;

/** Errors in Supabase Auth's shape: { code, error_code, msg }. */
export class AuthError extends Error {
  constructor(
    public status: number,
    public errorCode: string,
    message: string,
  ) {
    super(message);
  }
}

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
const b64url = (b: Buffer | string) => Buffer.from(b).toString('base64url');

let secretCache: string | null = null;
async function jwtSecret(): Promise<string> {
  if (secretCache) return secretCache;
  const r = await asOwner((db) => db.query(`select value from auth.config where key = 'jwt_secret'`));
  if (!r.rows[0]) throw new HttpError(503, 'The database hasn’t been set up yet. Deploy again so the build can set it up.');
  secretCache = r.rows[0].value as string;
  return secretCache;
}

function signJwt(payload: Record<string, unknown>, secret: string): string {
  const head = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = b64url(JSON.stringify(payload));
  const sig = b64url(createHmac('sha256', secret).update(`${head}.${body}`).digest());
  return `${head}.${body}.${sig}`;
}

interface Claims {
  sub: string;
  email: string;
  role: 'authenticated';
  session_id: string;
  exp: number;
}

async function verifyJwt(token: string): Promise<Claims | null> {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const secret = await jwtSecret();
  const expected = createHmac('sha256', secret).update(`${parts[0]}.${parts[1]}`).digest();
  const given = Buffer.from(parts[2], 'base64url');
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try {
    const claims = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as Claims;
    if (claims.role !== 'authenticated' || typeof claims.sub !== 'string') return null;
    if (!(claims.exp > Date.now() / 1000)) return null;
    return claims;
  } catch {
    return null;
  }
}

export const bearerToken = (req: Request) => /^Bearer\s+(.+)$/i.exec(req.headers.get('authorization') ?? '')?.[1] ?? null;
const looksLikeJwt = (t: string) => /^[\w-]+\.[\w-]+\.[\w-]+$/.test(t);

/**
 * Who is calling: a signed-in user (valid access token), the server key holder (SERVICE_API_KEY,
 * for the FreshBooks import script), or anonymous. An expired or forged token is rejected.
 */
export async function callerFromRequest(req: Request): Promise<Caller | 'service'> {
  const token = bearerToken(req);
  const service = env('SERVICE_API_KEY');
  if (service && service.length >= 32) {
    const given = token ?? req.headers.get('apikey') ?? '';
    const a = Buffer.from(sha256(given));
    const b = Buffer.from(sha256(service));
    if (timingSafeEqual(a, b)) return 'service';
  }
  if (token && looksLikeJwt(token)) {
    const claims = await verifyJwt(token);
    if (!claims) throw new HttpError(401, 'Your session has expired. Please sign in again.');
    return { role: 'authenticated', userId: claims.sub, email: claims.email };
  }
  return { role: 'anon', userId: null };
}

/** For the other server functions: require a signed-in user. */
export async function requireCaller(req: Request): Promise<Caller & { userId: string }> {
  const token = bearerToken(req);
  if (!token || !looksLikeJwt(token)) throw new HttpError(401, 'Please sign in.');
  const claims = await verifyJwt(token);
  if (!claims) throw new HttpError(401, 'Your session has expired. Please sign in again.');
  return { role: 'authenticated', userId: claims.sub, email: claims.email };
}

// ---------------------------------------------------------------------------

interface UserRow {
  id: string;
  email: string;
  email_confirmed_at: Date | null;
  raw_user_meta_data: Record<string, unknown>;
  last_sign_in_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

const USER_COLS = 'id, email, email_confirmed_at, raw_user_meta_data, last_sign_in_at, created_at, updated_at';
const iso = (d: Date | null) => (d ? new Date(d).toISOString() : null);

function userJson(u: UserRow) {
  return {
    id: u.id,
    aud: 'authenticated',
    role: 'authenticated',
    email: u.email,
    email_confirmed_at: iso(u.email_confirmed_at),
    confirmed_at: iso(u.email_confirmed_at),
    last_sign_in_at: iso(u.last_sign_in_at),
    app_metadata: { provider: 'email', providers: ['email'] },
    user_metadata: u.raw_user_meta_data ?? {},
    identities: [],
    created_at: iso(u.created_at),
    updated_at: iso(u.updated_at),
  };
}

async function issueSession(db: Db, user: UserRow, sessionId: string = randomUUID()) {
  const secret = await jwtSecret();
  const now = Math.floor(Date.now() / 1000);
  const exp = now + ACCESS_TTL;
  const access_token = signJwt(
    { aud: 'authenticated', iss: 'suitebooks', sub: user.id, email: user.email, role: 'authenticated', session_id: sessionId, iat: now, exp },
    secret,
  );
  const refresh_token = randomBytes(32).toString('hex');
  await db.query('insert into auth.refresh_tokens (token_hash, user_id, session_id) values ($1, $2, $3)', [sha256(refresh_token), user.id, sessionId]);
  return { access_token, token_type: 'bearer', expires_in: ACCESS_TTL, expires_at: exp, refresh_token, user: userJson(user) };
}

/** Only redirect back to this site. */
function safeRedirect(req: Request, wanted: string | null): string {
  const base = appUrl(req);
  if (!wanted) return base;
  try {
    const u = new URL(wanted, base);
    const allowed = new Set([new URL(base).origin, new URL(req.url).origin]);
    return allowed.has(u.origin) ? u.toString() : base;
  } catch {
    return base;
  }
}

function emailHtml(title: string, intro: string, button: string, link: string, outro: string): string {
  return `<!doctype html><html><body style="margin:0;background:#f1f5f9;font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;color:#0f172a">
  <div style="max-width:520px;margin:0 auto;padding:32px 16px"><div style="background:#fff;border-radius:12px;padding:32px;border:1px solid #e2e8f0">
  <p style="margin:0 0 4px;color:#64748b;font-size:13px">SuiteBooks</p>
  <p style="margin:0 0 16px;font-size:22px;font-weight:600">${esc(title)}</p>
  <p style="font-size:15px;line-height:1.6;margin:0 0 24px">${esc(intro)}</p>
  <a href="${esc(link)}" style="display:inline-block;background:#1f5ad6;color:#fff;text-decoration:none;padding:12px 22px;border-radius:8px;font-weight:600;font-size:15px">${esc(button)}</a>
  <p style="margin:24px 0 0;font-size:13px;color:#64748b;line-height:1.6">${esc(outro)}</p>
  <p style="margin:16px 0 0;font-size:12px;color:#94a3b8;word-break:break-all">Or open this link: ${esc(link)}</p>
  </div></div></body></html>`;
}

async function sendLink(db: Db, req: Request, user: UserRow, kind: 'signup' | 'recovery', redirectTo: string) {
  if (!emailProvider().provider) {
    throw new AuthError(500, 'email_not_configured', 'Email isn’t set up on the server yet (SMTP settings in Netlify), so the email can’t be sent.');
  }
  const recent = await db.query(
    `select extract(epoch from now() - created_at)::int as age from auth.one_time_tokens
      where user_id = $1 and kind = $2 order by created_at desc limit 1`,
    [user.id, kind],
  );
  const age = recent.rows[0]?.age as number | undefined;
  if (age !== undefined && age < RESEND_SECONDS) {
    throw new AuthError(429, 'over_email_send_rate_limit', `For security purposes, you can only request this after ${RESEND_SECONDS - age} seconds.`);
  }
  const token = randomBytes(32).toString('hex');
  await db.query(
    `insert into auth.one_time_tokens (token_hash, user_id, kind, expires_at) values ($1, $2, $3, now() + $4::interval)`,
    [sha256(token), user.id, kind, kind === 'signup' ? '24 hours' : '1 hour'],
  );
  const link = `${appUrl(req)}/api/auth/v1/verify?type=${kind}&token=${token}&redirect_to=${encodeURIComponent(redirectTo)}`;
  const mail =
    kind === 'signup'
      ? {
          subject: 'Confirm your SuiteBooks account',
          title: 'Confirm your email',
          intro: 'Thanks for signing up for SuiteBooks. Confirm your email address to start sending invoices.',
          button: 'Confirm my email',
          outro: 'This link works once and expires in 24 hours. If you didn’t sign up, ignore this email.',
        }
      : {
          subject: 'Reset your SuiteBooks password',
          title: 'Reset your password',
          intro: 'Someone (hopefully you) asked to reset the password for your SuiteBooks account.',
          button: 'Choose a new password',
          outro: 'This link works once and expires in 1 hour. If you didn’t ask for this, ignore this email; your password stays the same.',
        };
  await sendMail({
    fromName: 'SuiteBooks',
    to: [user.email],
    subject: mail.subject,
    html: emailHtml(mail.title, mail.intro, mail.button, link, mail.outro),
    text: `${mail.intro}\n\n${mail.button}: ${link}\n\n${mail.outro}`,
  });
}

async function findUserByEmail(db: Db, email: string): Promise<(UserRow & { encrypted_password: string | null }) | null> {
  const r = await db.query(`select ${USER_COLS}, encrypted_password from auth.users where lower(email) = lower($1)`, [email]);
  return r.rows[0] ?? null;
}

export const signupsOpen = () => (env('SIGNUPS') ?? '').toLowerCase() !== 'off';

function checkPassword(pw: unknown): string {
  if (typeof pw !== 'string' || pw.length < 8) throw new AuthError(422, 'weak_password', 'Password should be at least 8 characters.');
  if (pw.length > 200) throw new AuthError(422, 'weak_password', 'Password is too long.');
  return pw;
}

// ---------------------------------------------------------------------------

/** Handle /auth/v1/<action>. */
export async function handleAuth(req: Request, action: string, params: URLSearchParams): Promise<Response> {
  const method = req.method.toUpperCase();
  const body = method === 'GET' ? {} : ((await req.json().catch(() => ({}))) as Record<string, unknown>);
  const redirectTo = safeRedirect(req, params.get('redirect_to'));
  const ok = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });

  if (action === 'settings' && method === 'GET') {
    return ok({ disable_signup: !signupsOpen(), mailer_autoconfirm: false, external: { email: true } });
  }

  if (action === 'signup' && method === 'POST') {
    if (!signupsOpen()) throw new AuthError(422, 'signup_disabled', 'Signups not allowed for this instance');
    const email = String(body.email ?? '').trim().toLowerCase();
    if (!EMAIL_RE.test(email) || email.length > 254) throw new AuthError(400, 'validation_failed', 'Unable to validate email address: invalid format');
    const password = checkPassword(body.password);
    const meta = body.data && typeof body.data === 'object' ? body.data : {};
    const user = await asOwner(async (db) => {
      const existing = await findUserByEmail(db, email);
      // An existing account gets the same answer as a new one, so sign-up can't be used to
      // find out who has an account. No email is sent.
      if (existing?.email_confirmed_at) {
        const now = new Date();
        return { ...existing, id: randomUUID(), email_confirmed_at: null, last_sign_in_at: null, created_at: now, updated_at: now, raw_user_meta_data: meta as Record<string, unknown> };
      }
      let u: UserRow;
      if (existing) {
        const r = await db.query(
          `update auth.users set encrypted_password = extensions.crypt($2, extensions.gen_salt('bf', 10)), raw_user_meta_data = $3, updated_at = now()
            where id = $1 returning ${USER_COLS}`,
          [existing.id, password, JSON.stringify(meta)],
        );
        u = r.rows[0];
      } else {
        const r = await db.query(
          `insert into auth.users (email, encrypted_password, raw_user_meta_data)
           values ($1, extensions.crypt($2, extensions.gen_salt('bf', 10)), $3) returning ${USER_COLS}`,
          [email, password, JSON.stringify(meta)],
        );
        u = r.rows[0];
      }
      await sendLink(db, req, u, 'signup', redirectTo); // failure rolls the sign-up back
      return u;
    });
    return ok(userJson(user));
  }

  if (action === 'verify' && method === 'GET') {
    const type = params.get('type');
    const token = params.get('token') ?? '';
    const fail = () =>
      Response.redirect(`${redirectTo}#error=access_denied&error_code=otp_expired&error_description=${encodeURIComponent('Email link is invalid or has expired').replace(/%20/g, '+')}`, 303);
    if ((type !== 'signup' && type !== 'recovery') || !/^[a-f0-9]{64}$/.test(token)) return fail();
    const session = await asOwner(async (db) => {
      const r = await db.query(
        `update auth.one_time_tokens set used_at = now()
          where token_hash = $1 and kind = $2 and used_at is null and expires_at > now() returning user_id`,
        [sha256(token), type],
      );
      if (!r.rows[0]) return null;
      const u = await db.query(
        `update auth.users set email_confirmed_at = coalesce(email_confirmed_at, now()), last_sign_in_at = now(),
                failed_logins = 0, locked_until = null, updated_at = now()
          where id = $1 returning ${USER_COLS}`,
        [r.rows[0].user_id],
      );
      // Other links of the same kind stop working once one is used.
      await db.query(`update auth.one_time_tokens set used_at = now() where user_id = $1 and kind = $2 and used_at is null`, [r.rows[0].user_id, type]);
      return issueSession(db, u.rows[0]);
    });
    if (!session) return fail();
    const frag = new URLSearchParams({
      access_token: session.access_token,
      expires_at: String(session.expires_at),
      expires_in: String(session.expires_in),
      refresh_token: session.refresh_token,
      token_type: 'bearer',
      type,
    });
    return Response.redirect(`${redirectTo.split('#')[0]}#${frag.toString()}`, 303);
  }

  if (action === 'token' && method === 'POST') {
    const grant = params.get('grant_type');
    if (grant === 'password') {
      const email = String(body.email ?? '').trim();
      const password = String(body.password ?? '');
      const result = await asOwner(async (db) => {
        const u = await findUserByEmail(db, email);
        if (!u) {
          await db.query(`select extensions.crypt($1, extensions.gen_salt('bf', 10))`, [password]); // same timing as a real check
          return { error: 'invalid' as const };
        }
        const lock = await db.query(`select locked_until > now() as locked from auth.users where id = $1`, [u.id]);
        if (lock.rows[0]?.locked) return { error: 'locked' as const };
        const check = await db.query(`select encrypted_password = extensions.crypt($2, encrypted_password) as ok from auth.users where id = $1`, [u.id, password]);
        if (!check.rows[0]?.ok) {
          // After MAX_FAILED_LOGINS wrong passwords in a row, lock sign-in for 15 minutes.
          await db.query(
            `update auth.users
                set failed_logins = case when failed_logins + 1 >= $2 then 0 else failed_logins + 1 end,
                    locked_until  = case when failed_logins + 1 >= $2 then now() + interval '15 minutes' else locked_until end
              where id = $1`,
            [u.id, MAX_FAILED_LOGINS],
          );
          return { error: 'invalid' as const };
        }
        if (!u.email_confirmed_at) return { error: 'unconfirmed' as const };
        const fresh = await db.query(
          `update auth.users set failed_logins = 0, locked_until = null, last_sign_in_at = now() where id = $1 returning ${USER_COLS}`,
          [u.id],
        );
        return { session: await issueSession(db, fresh.rows[0]) };
      });
      if (result.error === 'locked') throw new AuthError(429, 'over_request_rate_limit', 'Too many failed sign-in attempts. Try again in 15 minutes, or reset your password.');
      if (result.error === 'invalid') throw new AuthError(400, 'invalid_credentials', 'Invalid login credentials');
      if (result.error === 'unconfirmed') throw new AuthError(400, 'email_not_confirmed', 'Email not confirmed');
      return ok(result.session);
    }
    if (grant === 'refresh_token') {
      const token = String(body.refresh_token ?? '');
      const result = await asOwner(async (db) => {
        const r = await db.query(
          `select rt.user_id, rt.session_id, rt.revoked_at, extract(epoch from now() - rt.revoked_at) as revoked_ago
             from auth.refresh_tokens rt where rt.token_hash = $1`,
          [sha256(token)],
        );
        const row = r.rows[0];
        if (!row) return { error: 'not_found' as const };
        // A token may be reused for a few seconds (two tabs refreshing at once); after that, reuse
        // means it leaked, so the whole session is ended (and that change is kept).
        if (row.revoked_at && Number(row.revoked_ago) > 30) {
          await db.query('update auth.refresh_tokens set revoked_at = coalesce(revoked_at, now()) where session_id = $1', [row.session_id]);
          return { error: 'reused' as const };
        }
        await db.query('update auth.refresh_tokens set revoked_at = coalesce(revoked_at, now()) where token_hash = $1', [sha256(token)]);
        const u = await db.query(`select ${USER_COLS} from auth.users where id = $1`, [row.user_id]);
        if (!u.rows[0]) return { error: 'not_found' as const };
        return { session: await issueSession(db, u.rows[0], row.session_id) };
      });
      if (result.error === 'reused') throw new AuthError(400, 'refresh_token_already_used', 'Invalid Refresh Token: Already Used');
      if (result.error) throw new AuthError(400, 'refresh_token_not_found', 'Invalid Refresh Token: Refresh Token Not Found');
      return ok(result.session);
    }
    throw new AuthError(400, 'unsupported_grant_type', 'Unsupported grant type.');
  }

  if (action === 'user') {
    const token = bearerToken(req);
    const claims = token ? await verifyJwt(token) : null;
    if (!claims) throw new AuthError(401, 'bad_jwt', 'invalid JWT: unable to parse or verify signature, token has expired');
    if (method === 'GET') {
      const r = await asOwner((db) => db.query(`select ${USER_COLS} from auth.users where id = $1`, [claims.sub]));
      if (!r.rows[0]) throw new AuthError(403, 'user_not_found', 'User from sub claim in JWT does not exist');
      return ok(userJson(r.rows[0]));
    }
    if (method === 'PUT') {
      if (body.email !== undefined) throw new AuthError(422, 'not_supported', 'Changing the sign-in email isn’t supported yet.');
      const user = await asOwner(async (db) => {
        let r;
        if (body.password !== undefined) {
          const password = checkPassword(body.password);
          const same = await db.query(`select encrypted_password = extensions.crypt($2, encrypted_password) as same from auth.users where id = $1`, [claims.sub, password]);
          if (same.rows[0]?.same) throw new AuthError(422, 'same_password', 'New password should be different from the old password.');
          r = await db.query(
            `update auth.users set encrypted_password = extensions.crypt($2, extensions.gen_salt('bf', 10)), updated_at = now(), failed_logins = 0, locked_until = null
              where id = $1 returning ${USER_COLS}`,
            [claims.sub, password],
          );
          // Sign out every other session once the password changes.
          await db.query('update auth.refresh_tokens set revoked_at = now() where user_id = $1 and session_id <> $2 and revoked_at is null', [claims.sub, claims.session_id]);
        }
        if (body.data && typeof body.data === 'object') {
          r = await db.query(`update auth.users set raw_user_meta_data = raw_user_meta_data || $2::jsonb, updated_at = now() where id = $1 returning ${USER_COLS}`, [
            claims.sub,
            JSON.stringify(body.data),
          ]);
        }
        r ??= await db.query(`select ${USER_COLS} from auth.users where id = $1`, [claims.sub]);
        return r.rows[0];
      });
      return ok(userJson(user));
    }
  }

  if (action === 'logout' && method === 'POST') {
    const token = bearerToken(req);
    const claims = token ? await verifyJwt(token) : null;
    if (claims) {
      const scope = params.get('scope') ?? 'global';
      await asOwner((db) =>
        scope === 'local'
          ? db.query('update auth.refresh_tokens set revoked_at = now() where session_id = $1 and revoked_at is null', [claims.session_id])
          : scope === 'others'
            ? db.query('update auth.refresh_tokens set revoked_at = now() where user_id = $1 and session_id <> $2 and revoked_at is null', [claims.sub, claims.session_id])
            : db.query('update auth.refresh_tokens set revoked_at = now() where user_id = $1 and revoked_at is null', [claims.sub]),
      );
    }
    return new Response(null, { status: 204 });
  }

  if ((action === 'recover' || action === 'resend') && method === 'POST') {
    const email = String(body.email ?? '').trim();
    if (!EMAIL_RE.test(email)) throw new AuthError(400, 'validation_failed', 'Unable to validate email address: invalid format');
    await asOwner(async (db) => {
      const u = await findUserByEmail(db, email);
      if (!u) return; // same answer whether or not the account exists
      if (action === 'recover') await sendLink(db, req, u, 'recovery', redirectTo);
      else if (!u.email_confirmed_at) await sendLink(db, req, u, 'signup', redirectTo);
    });
    return ok({});
  }

  throw new AuthError(404, 'not_found', 'Not found');
}
