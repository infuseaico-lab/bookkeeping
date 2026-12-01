# SuiteBooks

A small FreshBooks-style app with three areas: **Clients**, **Invoices**, and **Payments**, plus a dashboard and settings.

- React + Vite + TypeScript + Tailwind CSS
- Netlify only: hosting, Netlify Functions (the `/api` backend, PDFs, email, Stripe), Netlify DB (Postgres) and Netlify Blobs (logos). No Supabase.
- Postgres with Row Level Security: every request runs as the signed-in person, so the database itself keeps accounts apart.
- Money is stored as integer cents everywhere (`bigint` columns, integer math in TypeScript).

## How it fits together

| Concern | Where it lives |
| --- | --- |
| Schema, RLS, triggers, RPCs | `db/migrations/*.sql`, applied automatically by `npm run migrate` during every Netlify build |
| Backend API (`/api/*`): data, sign-in, logos | `netlify/functions/api.ts` + `_lib/rest.ts`, `_lib/auth.ts`, `_lib/storage.ts` |
| Invoice math (shared by UI + PDF; mirrors SQL) | `shared/calc.ts` (tests in `shared/calc.test.ts`) |
| UI pages | `src/pages/*` |
| PDF rendering | `netlify/functions/_lib/pdf.ts` (pdf-lib) |
| Other server functions (email, PDF, Stripe) | `netlify/functions/*.ts` |

**The backend.** The browser uses the supabase-js client library, but it talks to this site's own `/api` function, which speaks the same protocol:
- `/api/rest/v1/…`: data. Table and column names come from fixed lists; values are bound parameters. Each request runs in a transaction as the `anon` or `authenticated` role with the user's id set, so the row-level security policies decide what can be read or changed.
- `/api/auth/v1/…`: sign-up with email confirmation, sign-in, refresh, sign-out, forgot / reset password. bcrypt hashes, one-hour signed access tokens, rotating hashed refresh tokens, single-use emailed links, and a lockout after 10 wrong passwords. The signing secret is generated in the database.
- `/api/storage/v1/…`: logo upload (owner only, checked PNG/JPEG ≤ 2 MB), and public download for emails and PDFs.

Key rules enforced **in the database** so they hold no matter which client writes:

- Every table is scoped by `account_id` and protected by RLS. An account is created automatically on sign-up.
- `save_invoice(p jsonb)` saves an invoice and its line items in one transaction and recalculates totals with the same formula as `shared/calc.ts`.
- Invoice status is derived by a trigger from timestamps and money: Draft → Sent → Viewed → Partially Paid → Paid, or Void. **Overdue** is computed (sent/viewed/partial, balance > 0, past due) in the `invoice_list` view.
- Payments are validated by a trigger: amount > 0, never above the remaining balance, not on void invoices. Inserting, editing, or deleting a payment recalculates the invoice balance and status.
- Voiding is blocked while an invoice has payments; only drafts can be deleted; clients with invoices can't be deleted (archive instead).
- Public invoice links use a 48-character random token. `get_public_invoice(token)` returns non-draft invoices to anyone with the link (drafts only to their owner), and `mark_invoice_viewed(token)` sets Viewed the first time a client (not the owner) opens it.

## Setup

### 1. Database

Any Postgres 15+ works. On Netlify, use **Netlify DB** (it sets `NETLIFY_DATABASE_URL`). Locally, set `DATABASE_URL`. The schema is created and kept up to date by:

```bash
npm run migrate
```

This runs automatically as part of every Netlify build (`netlify.toml`). It applies `db/migrations/*.sql` once each, in order, and records them in `auth.schema_migrations`. The database owner needs permission to create roles (Neon / Netlify DB owners have it).

### 2. Environment variables

Copy `.env.example` to `.env` and fill it in. In Netlify, set the same variables under *Project configuration → Environment variables*. Nothing is exposed to the browser.

| Variable | Used by | Notes |
| --- | --- | --- |
| `NETLIFY_DB_URL` / `NETLIFY_DATABASE_URL` / `DATABASE_URL` | build + functions | Set by Netlify DB, or set `DATABASE_URL` yourself. If the build can't see it, the functions apply migrations on first use (`db/migrations` ships with them). |
| `APP_URL` | functions | Public site URL for links in emails and Stripe redirects. Defaults to Netlify's `URL`. |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` | email | Invoices, reminders, and sign-up / reset emails. See [Email](#email-invoices-and-reminders). Required before anyone can sign up. |
| `RESEND_API_KEY`, `EMAIL_FROM` | email | [Resend](https://resend.com), built for app email. When set, it's used instead of SMTP (receiving mail, e.g. via ImprovMX, is unaffected). |
| `EMAIL_PROVIDER` | email | Optional: `smtp` or `resend` to force one when both are configured. |
| `SIGNUPS` | `/api` | `off` hides sign-up and refuses new accounts. |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` | Stripe functions | Optional. Start with test keys (`sk_test_…`). |
| `SERVICE_API_KEY` | `/api` | Optional, ≥ 32 random characters. Only for the FreshBooks API import script. |

### 3. Run locally

```bash
npm install
```
```bash
npx netlify dev
```

`netlify dev` serves the Vite app and the functions (including `/api`) together at <http://localhost:8888>, using `DATABASE_URL` from `.env`. Set `LOCAL_BLOBS_DIR=.blobs` to keep uploaded logos on disk locally. The app needs `/api`, so plain `npm run dev` isn't enough on its own.

Other scripts: `npm run typecheck`, `npm test` (invoice math), `npm run build`.

### 4. Deploy to Netlify

Step-by-step, including the custom domain, Netlify DB, email (ImprovMX) and Stripe: **[DEPLOY.md](DEPLOY.md)**. To have Claude in Chrome do it and test everything: **[GO-LIVE-CLAUDE-CHROME.md](GO-LIVE-CLAUDE-CHROME.md)**. `netlify.toml` already sets the build command, publish directory, functions, Node version, security headers and the SPA redirect.

## Online payments (Stripe, test mode first)

1. Put your **test** keys in the environment: `STRIPE_SECRET_KEY=sk_test_…`.
2. Forward webhooks to your local functions with the Stripe CLI and copy the printed `whsec_…` into `STRIPE_WEBHOOK_SECRET`:
   ```bash
   stripe listen --forward-to localhost:8888/.netlify/functions/stripe-webhook --events checkout.session.completed,checkout.session.async_payment_succeeded
   ```
3. In the app, go to **Settings → Online payments** (it shows "Stripe connected (test mode)") and enable the *Pay now* button.
4. Send or mark an invoice as sent, open its public link, click **Pay now**, and pay with card `4242 4242 4242 4242`, any future expiry, any CVC. The webhook records a *Credit card* payment and the invoice status updates.
5. For production, create a webhook endpoint in the Stripe dashboard pointing to `https://YOUR-SITE/.netlify/functions/stripe-webhook` with the two events above, then switch to live keys.

The webhook is idempotent per Checkout Session and never records more than the remaining balance.

**Scope note:** payments go to the single Stripe account whose keys are configured for the deployment. That suits a deployment for one business. If several unrelated businesses will share one deployment, each needs its own Stripe account through Stripe Connect, which isn't built here.

## Email (invoices and reminders)

Invoices are emailed with a **View invoice & pay** button and the PDF attached. Send one from the invoice page (*Send invoice*, then *Send reminder* while money is owed), or select several on the Invoices list and press *Email*: drafts go out as invoices, unpaid invoices get a reminder. Every email is logged on the invoice under *Emails*.

**Connect your mailbox** so clients get the email from your own address:

1. Create an *app password* for the account (normal passwords are refused). Gmail: turn on 2-Step Verification, then Google Account → Security → App passwords.
2. Set these in Netlify (*Site configuration → Environment variables*) and redeploy:

   | Provider | `SMTP_HOST` | `SMTP_PORT` |
   | --- | --- | --- |
   | ImprovMX (your own domain) | `smtp.improvmx.com` | `587` |
   | Gmail / Google Workspace | `smtp.gmail.com` | `465` |
   | Outlook / Microsoft 365 | `smtp.office365.com` | `587` |
   | Zoho Mail | `smtp.zoho.com` | `465` |
   | Namecheap Private Email | `mail.privateemail.com` | `465` |
   | Yahoo Mail | `smtp.mail.yahoo.com` | `465` |
   | iCloud Mail | `smtp.mail.me.com` | `587` |

   plus `SMTP_USER` (your email address) and `SMTP_PASS` (the app password).
3. In the app, open **Settings → Email** and press *Send test email*.

Settings → Email also sets the sender name, where replies go, *Send me a copy* (BCC to your business email), and the default subject and message for invoices and reminders, with fill-ins such as `{contact_name}`, `{amount_due}` and `{due_date}`. Each email can still be edited before it's sent, with CC and an option to leave the PDF off.

Gmail allows roughly 500 emails a day from a personal account. For more, use Resend (`RESEND_API_KEY` + `EMAIL_FROM`) instead.

## Importing from FreshBooks

There are two ways in. Both keep FreshBooks invoice numbers, dates and statuses, link payments to their invoices, and recalculate balances.

### Option A: API import (recommended, full detail)

A one-time script pulls **all clients, invoices with every line item, and every payment** from the FreshBooks API and writes them into your SuiteBooks account.

1. Deploy SuiteBooks first (the migrations add the `freshbooks_id` columns).
2. Create an app in the FreshBooks developer portal (<https://my.freshbooks.com/#/developer>). Give it read access to your profile, clients, invoices and payments. Add a redirect URI. FreshBooks requires HTTPS, so use your deployed site's helper page, `https://YOUR-SITE.netlify.app/oauth/freshbooks`. It just displays the code for you to paste.
3. Fill in `.env`: `FRESHBOOKS_CLIENT_ID`, `FRESHBOOKS_CLIENT_SECRET`, `FRESHBOOKS_REDIRECT_URI`, plus `SUITEBOOKS_URL` (your site, e.g. `https://suitebooks.online`) and `SERVICE_API_KEY`. Set the same `SERVICE_API_KEY` in Netlify and redeploy; you can remove it again after the import.
4. Sign up in SuiteBooks first, then do a dry run (reads everything, writes nothing):
   ```bash
   npm run import:freshbooks -- --account-email you@example.com --dry-run
   ```
   The script prints a FreshBooks sign-in URL. Approve it, then paste the code into the terminal. The login is saved in `.freshbooks-token.json` (git-ignored) and refreshed automatically on later runs.
5. Run it for real:
   ```bash
   npm run import:freshbooks -- --account-email you@example.com
   ```

It finishes with a summary: imported / updated / skipped / failed per type, plus the invoices whose totals, paid amounts or paid status differ from FreshBooks, and the reason for every skip and failure.

How it decides what to do:

- **Re-running is safe.** Each record stores its FreshBooks id (`freshbooks_id`), so a second run updates the same rows instead of duplicating them. Clients you already created by hand are linked by email or company name, and invoices by number.
- **Statuses.** Draft stays Draft. Sent, overdue and disputed invoices become Sent, and viewed invoices become Viewed. Paid and Partially Paid come from the imported payments. Overdue is computed from the due date, as everywhere in the app.
- **Taxes.** A line with two FreshBooks taxes becomes one combined rate (e.g. "GST + PST", 5% + 7% = 12%). Compound taxes therefore come out slightly different and appear in the mismatch list.
- **Skipped records:** anything deleted in FreshBooks, invoices in another currency than your account, and payments not tied to an imported invoice (e.g. client credits).
- **Payments that would exceed the balance** (usually because the invoice total differs) are reported as failed rather than forced in.
- An invoice whose client is missing from FreshBooks' client list gets an archived placeholder client named from the invoice.
- If imported numbers use your invoice prefix, the next invoice number moves past the highest one.

If you have several FreshBooks businesses, the script lists them; re-run with `--business <id>`.

### Option B: CSV import (in the app)

**Settings → Import & export.** Import in this order: Clients, Invoices, then Payments.

| Tab | Export it from FreshBooks | What happens |
| --- | --- | --- |
| 1. Clients | Clients → More actions → Export to CSV | Duplicates (same email or company name, already in SuiteBooks or earlier in the file) are skipped unless you tick "Import anyway". |
| 2. Invoices | Reports → Invoice Details → Export (one row per line item) | Keeps numbers, dates and statuses; matches clients by email or name and creates missing ones; flags existing numbers, bad dates, other currencies and totals that differ from the file. |
| 3. Payments | Reports → Payments Collected → Export | Each payment is linked to its invoice by number and the balance updates. Flags unknown or void invoices, amounts above what's still owed (checked row by row), refunds, other currencies and duplicates. |

Columns are matched automatically and can be changed; a sample value is shown for each. If you'll import the Payments file, untick "Record each invoice's paid amount as one payment" on the Invoices tab so payments aren't counted twice.

### Export

**Settings → Import & export → Export** downloads three CSV files: clients, invoices (one row per line item, with totals, amount paid and balance) and payments. They use FreshBooks' column names, open in any spreadsheet, and SuiteBooks imports them back without column matching.

## Feature checklist

- **Auth:** email/password sign-up with email confirmation, sign-in, forgot password (emailed reset link → choose a new password), change password in Settings, resend the confirmation email, and `SIGNUPS=off` to close sign-up; one business account per user. Built in (`/api/auth`), with no third-party auth service.
- **Settings:** business profile with logo upload, invoice number prefix and next number, default terms/notes, saved tax rates, currency and date format, Stripe toggle.
- **Clients:** search, sort, active/archived filter, totals per client (invoiced/paid/outstanding), detail page with invoices, payments and balance, create/edit/archive/delete (delete blocked when invoices exist).
- **Invoices:** auto-numbered (editable), terms → due date, PO/reference, line items (add/remove/reorder) with per-line tax, percent or fixed discount, live totals; save draft, duplicate, mark as sent, void, delete draft, PDF download, copy public link, send by email (from your own mailbox, with CC and the PDF attached), payment reminders, email history per invoice, bulk email from the list; list with status/client/date filters, search, and totals.
- **Public invoice page:** `/i/:token`, no login, marks Viewed, PDF download, Pay now (Stripe).
- **Items:** each line has an item name and an optional description (like FreshBooks). The item field offers your saved items with their prices; picking one fills in the name, price and tax. Items used on invoices (including imported ones) are saved automatically and can be edited in Settings → Items. Drag the ≡ handle (or use the arrow keys on it) to reorder lines.
- **Taxes:** "Add taxes" under each line's rate opens a popover (like FreshBooks) to tick up to two taxes, edit a saved tax's rate, name or tax number, or add a new one. Each tax is calculated separately, and the totals list each tax with its number (e.g. a GST/VAT registration). The business Tax ID in Settings is for your records and isn't printed on invoices.
- **Payment terms:** new invoices default to Due on receipt, so the due date is the issue date. Change the default in Settings → Invoice defaults.
- **Partial payments:** on any invoice, request a deposit up front (a percent or a fixed amount) and/or let the client choose how much to pay online. The client page, email and PDF show what's due now; Pay Now offers the deposit, the full balance, or (if allowed) any amount. Stripe Checkout charges exactly that amount and the webhook records it.
- **Deleting:** any invoice can be deleted (its payments go with it); a client can be deleted together with its invoices. Both lists support selecting several rows to delete at once. Each confirmation states what else will be removed.
- **Payments:** record/edit/delete with date, amount, method, reference, notes; partial and multiple payments; list with date/client/method filters and total collected.
- **Import & export:** FreshBooks API script; in-app CSV import of clients, invoices and payments; CSV export of all three (see above).
- **Dark mode:** Settings → Appearance offers Dark (the default), Light or Match my device, saved on the account. Invoices (in-app preview, client page and PDF) always stay light.
- **Expenses:** upload bank statements (PDF, or any bank's CSV export) under Expenses. The file is read in the browser and not stored; every withdrawal is listed with a suggested category (from merchant keywords and the card's merchant category code), the total is checked against the statement's own figure, and re-uploading skips what's already imported. Changing a merchant's category can update its other expenses and is remembered for future statements. Spending is summarised by category for any period or statement; transfers between your own accounts are listed but not counted. Bank of America PDF statements are read directly; for other banks use the CSV export.
- **Dashboard:** outstanding, overdue, collected this month/year, recent invoices and payments, 12-month bar chart.
