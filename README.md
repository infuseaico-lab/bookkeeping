# Ledgerly — lightweight invoicing

A small FreshBooks-style app with three areas: **Clients**, **Invoices**, and **Payments**, plus a dashboard and settings.

- React + Vite + TypeScript + Tailwind CSS
- Supabase (Postgres, Auth, Row Level Security, Storage for logos)
- Netlify hosting + Netlify Functions (PDFs, email, Stripe)
- Money is stored as integer cents everywhere (`bigint` columns, integer math in TypeScript).

## How it fits together

| Concern | Where it lives |
| --- | --- |
| Schema, RLS, triggers, RPCs | `supabase/migrations/20261201000000_init.sql` |
| Invoice math (shared by UI + PDF; mirrors SQL) | `shared/calc.ts` (tests in `shared/calc.test.ts`) |
| UI pages | `src/pages/*` |
| PDF rendering | `netlify/functions/_lib/pdf.ts` (pdf-lib) |
| Server functions | `netlify/functions/*.ts` |

Key rules enforced **in the database** so they hold no matter which client writes:

- Every table is scoped by `account_id` and protected by RLS. An account is created automatically on sign-up.
- `save_invoice(p jsonb)` saves an invoice and its line items in one transaction and recalculates totals with the same formula as `shared/calc.ts`.
- Invoice status is derived by a trigger from timestamps and money: Draft → Sent → Viewed → Partially Paid → Paid, or Void. **Overdue** is computed (sent/viewed/partial, balance > 0, past due) in the `invoice_list` view.
- Payments are validated by a trigger: amount > 0, never above the remaining balance, not on void invoices. Inserting, editing, or deleting a payment recalculates the invoice balance and status.
- Voiding is blocked while an invoice has payments; only drafts can be deleted; clients with invoices can't be deleted (archive instead).
- Public invoice links use a 48-character random token. `get_public_invoice(token)` returns non-draft invoices to anyone with the link (drafts only to their owner), and `mark_invoice_viewed(token)` sets Viewed the first time a client (not the owner) opens it.

## Setup

### 1. Supabase

1. Create a project at [supabase.com](https://supabase.com).
2. Apply the migration — either paste `supabase/migrations/20261201000000_init.sql` into the SQL editor and run it, or with the Supabase CLI:
   ```bash
   supabase link --project-ref YOUR-PROJECT-REF
   ```
   ```bash
   supabase db push
   ```
   The migration also creates the public `logos` storage bucket and its policies.
3. **Authentication → URL Configuration**: set *Site URL* to your Netlify URL (and add `http://localhost:8888` for local dev) so confirmation emails link back correctly. Turn off "Confirm email" if you want instant sign-in while testing.

### 2. Environment variables

Copy `.env.example` to `.env` and fill it in. In Netlify, set the same variables under *Site configuration → Environment variables*.

| Variable | Used by | Notes |
| --- | --- | --- |
| `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` | browser | Safe to expose. |
| `SUPABASE_URL`, `SUPABASE_ANON_KEY` | functions | Optional; fall back to the `VITE_` values. |
| `SUPABASE_SERVICE_ROLE_KEY` | functions | **Secret.** Used only by Stripe checkout/webhook. |
| `APP_URL` | functions | Public site URL for email links and Stripe redirects. Defaults to Netlify's `URL`. |
| `RESEND_API_KEY`, `EMAIL_FROM` | `send-invoice` | Transactional email via [Resend](https://resend.com). The `EMAIL_FROM` domain must be verified in Resend. |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` | Stripe functions | Optional. Start with test keys (`sk_test_…`). |

### 3. Run locally

```bash
npm install
```
```bash
npx netlify dev
```

`netlify dev` serves the Vite app and the functions together at <http://localhost:8888>. Plain `npm run dev` also works for everything except PDF download, sending email, and Stripe.

Other scripts: `npm run typecheck`, `npm test` (invoice math), `npm run build`.

### 4. Deploy to Netlify

Connect the repository in Netlify. `netlify.toml` already sets the build command (`npm run build`), publish directory (`dist`), the functions directory, and the SPA redirect. Add the environment variables and deploy.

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

## Feature checklist

- **Auth:** email/password sign-up and login; one business account per user.
- **Settings:** business profile with logo upload, invoice number prefix and next number, default terms/notes, saved tax rates, currency and date format, Stripe toggle.
- **Clients:** search, sort, active/archived filter, totals per client (invoiced/paid/outstanding), detail page with invoices, payments and balance, create/edit/archive/delete (delete blocked when invoices exist).
- **Invoices:** auto-numbered (editable), terms → due date, PO/reference, line items (add/remove/reorder) with per-line tax, percent or fixed discount, live totals; save draft, duplicate, mark as sent, void, delete draft, PDF download, copy public link, send by email with PDF attached; list with status/client/date filters, search, and totals.
- **Public invoice page:** `/i/:token`, no login, marks Viewed, PDF download, Pay now (Stripe).
- **Payments:** record/edit/delete with date, amount, method, reference, notes; partial and multiple payments; list with date/client/method filters and total collected.
- **Dashboard:** outstanding, overdue, collected this month/year, recent invoices and payments, 12-month bar chart.
