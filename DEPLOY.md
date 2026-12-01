# Putting SuiteBooks live at suitebooks.online

Everything runs on **Netlify**: the website, the server functions, the database (**Netlify DB**, Postgres run by Neon), sign-in and logo storage. Email goes out through **ImprovMX**. There's no Supabase.

| Piece | What it does | Where |
| --- | --- | --- |
| Netlify | Hosts the app, runs the `/api` backend and the email / PDF / Stripe functions, stores logos | netlify.com |
| Netlify DB | The Postgres database. Tables are created and updated on every deploy | inside Netlify (run by Neon) |
| ImprovMX | Receives mail for @suitebooks.online and sends SuiteBooks' emails (SMTP) | improvmx.com |
| Namecheap | The domain; DNS records for the website and for email | namecheap.com |
| Stripe (optional) | "Pay now" by card | stripe.com |

To have Claude in Chrome do all of this and test it, give it [GO-LIVE-CLAUDE-CHROME.md](GO-LIVE-CLAUDE-CHROME.md).

## 1. Netlify project

1. **Add new project → Import an existing project → GitHub** → `infuseaico-lab/bookkeeping`, branch `claude/wonderful-pascal-u1ie1v`. Leave the build settings alone; they come from `netlify.toml`.
2. Deploy. The first build prints "No database connection string found … skipping migrations". That's expected.

## 2. Database (Netlify DB)

1. In the project, open **Netlify DB** (in the sidebar, or under **Extensions → Neon**) and create / connect a database. Netlify adds the connection string to the environment variables as `NETLIFY_DB_URL` or `NETLIFY_DATABASE_URL`. SuiteBooks reads either, plus `DATABASE_URL`.
2. **Claim the database** when Netlify offers it (it links it to a free Neon account). Unclaimed databases are deleted after a few days.
3. **Deploys → Trigger deploy**. The build log shows "Applying 20261130000000_platform.sql … Database up to date", and every later deploy applies only new migrations. If the build can't see the database variable (it may be scoped to functions only), the log says so, and the site applies the migrations itself on its first request instead.

Using another Postgres instead (your own Neon project, or any provider): set `DATABASE_URL` to its connection string and redeploy.

## 3. Environment variables

**Project configuration → Environment variables.** Mark the passwords as secret.

| Key | Value |
| --- | --- |
| `APP_URL` | `https://suitebooks.online` |
| `SMTP_HOST` | `smtp.improvmx.com` |
| `SMTP_PORT` | `587` |
| `SMTP_USER` | the ImprovMX alias that sends, e.g. `billing@suitebooks.online` |
| `SMTP_PASS` | that alias's ImprovMX SMTP password (secret) |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` | optional; see step 6 (secret) |
| `SIGNUPS` | `off` once your own account exists (step 7) |

Redeploy after changing any of them.

## 4. The domain: suitebooks.online

1. **Netlify → Domain management → Add a domain** → `suitebooks.online` (accept `www` too).
2. Point the domain at Netlify **where its DNS is managed**. Namecheap → Domain List → Manage → **Nameservers** tells you which:
   - **Namecheap BasicDNS** → in Namecheap **Advanced DNS**: delete the parking records (`CNAME www → parkingpage.namecheap.com`, `URL Redirect @`), then add `A @ 75.2.60.5` and `CNAME www your-project.netlify.app`.
   - **Netlify's nameservers** (`dns1.p0X.nsone.net` …) → Netlify manages DNS already, and adding the domain sets up the records itself.
   - Use the values Netlify shows if they differ.
3. Keep the **ImprovMX** records (MX, SPF, DKIM) wherever DNS lives. They're needed for email.
4. Wait for HTTPS to be issued (Domain management → HTTPS), then set `suitebooks.online` as the **primary domain**.

## 5. Email through ImprovMX

1. In ImprovMX, make sure `suitebooks.online` shows all DNS checks green: MX, SPF, and the DKIM records it asks for. If anything is missing, add exactly what ImprovMX lists, in the DNS from step 4.
2. **SMTP Credentials** → create one for the sending address (e.g. `billing@suitebooks.online`) and copy its password into `SMTP_PASS`. ImprovMX sending is part of its paid plans; the page tells you if the plan needs upgrading.
3. Redeploy, sign in, and use **Settings → Email → Send test email**.

SuiteBooks uses this mailbox for invoices and reminders, and also for its own account emails: "Confirm your SuiteBooks account" and "Reset your SuiteBooks password". Until SMTP works, nobody can sign up.

## 6. Card payments with Stripe (optional; test mode first)

1. Stripe (Test mode) → Developers → API keys → `sk_test_…` → `STRIPE_SECRET_KEY`.
2. Developers → Webhooks → Add endpoint `https://suitebooks.online/.netlify/functions/stripe-webhook`, events `checkout.session.completed` and `checkout.session.async_payment_succeeded`. Its signing secret goes in `STRIPE_WEBHOOK_SECRET`.
3. Redeploy. **Settings → Online payments** shows "Stripe connected (test mode)". Tick the Pay now option.
4. For real payments, repeat with live keys and a live webhook.

## 7. Lock it down

Once your own account works, add `SIGNUPS` = `off` and redeploy. "Create an account" disappears and the server refuses new accounts. Forgot password keeps working.

## How sign-in works (for reference)

- Passwords are hashed with bcrypt inside the database. Sessions use one-hour signed access tokens and rotating refresh tokens (stored hashed).
- Ten wrong passwords in a row lock sign-in for 15 minutes.
- Confirmation links last 24 hours and reset links 1 hour; each works once.
- Signing up with an email that already has an account looks the same as a new sign-up, so nobody can find out who has an account.
- Changing your password signs out your other sessions.
- The signing secret is generated inside the database on first setup; nothing to configure.
- Every data request runs as the signed-in person under the database's row-level security, so one account can never read or change another's data.
