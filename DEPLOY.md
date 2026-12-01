# Putting SuiteBooks live at suitebooks.online

About an hour, most of it waiting for DNS. Do the steps in order: the site needs the Supabase keys **at build time**, and the domain needs the site to exist.

| Piece | What it does | Where |
| --- | --- | --- |
| Supabase | Database, logins, logo storage | supabase.com |
| Netlify | Hosts the app and runs the server functions (PDF, email, Stripe) | netlify.com |
| Namecheap | Points suitebooks.online at Netlify | namecheap.com |
| Your mailbox | Sends invoice emails | Gmail, Namecheap Private Email, … |
| Stripe (optional) | "Pay now" by card | stripe.com |

---

## 1. Supabase (database and logins)

1. Create a project at [supabase.com](https://supabase.com). Pick the region closest to you and save the database password somewhere safe.
2. **SQL Editor → New query**: paste the whole of [`supabase/setup.sql`](supabase/setup.sql) and press **Run**. It should finish with "Success. No rows returned".
   (That file is all of `supabase/migrations/` combined. On a database that already has the older ones, run only the newer migration files instead.)
3. **Project Settings → API keys**: copy these three for step 2:
   - the **Project URL** (`https://xxxx.supabase.co`)
   - the **anon / public** key
   - the **service_role** key. This one is secret: it goes only into Netlify, never into the code or a chat.

   If the page shows new-style keys, the anon and service_role keys are under **Legacy API keys**.
4. **Authentication → URL Configuration**
   - Site URL: `https://suitebooks.online`
   - Redirect URLs: add `https://suitebooks.online/**` and `https://www.suitebooks.online/**`
   These let the sign-up confirmation and **Forgot password** emails link back to the site (password resets land on `/reset-password`).
5. **Authentication → Emails → SMTP Settings** (recommended): Supabase's built-in sender only manages a few sign-up and confirmation emails an hour. Turn on custom SMTP with the same mailbox as in step 4 below, so confirmation emails arrive reliably and come from you.

## 2. Netlify (the site)

1. In Netlify: **Add new project → Import an existing project → GitHub**, allow access, and pick **infuseaico-lab/bookkeeping**.
2. **Branch to deploy**: `claude/wonderful-pascal-u1ie1v` (the only branch at the moment). The build settings fill themselves in from `netlify.toml`; leave them as they are.
3. Before pressing Deploy, click **Add environment variables** and add these:

   | Key | Value |
   | --- | --- |
   | `VITE_SUPABASE_URL` | Project URL from 1.3 |
   | `VITE_SUPABASE_ANON_KEY` | anon key from 1.3 |
   | `SUPABASE_SERVICE_ROLE_KEY` | service_role key from 1.3 (mark it **secret**) |
   | `APP_URL` | `https://suitebooks.online` |
   | `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` | see step 4; can be added later |
   | `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` | see step 5; optional |

4. **Deploy**. When it finishes you get an address like `https://random-name-123.netlify.app`. Open it; you should see the SuiteBooks sign-in page.
   Optional: **Project configuration → Change project name** to `suitebooks`, so the address becomes `suitebooks.netlify.app`.

**Whenever you change an environment variable later**, go to **Deploys → Trigger deploy → Deploy project** so the change takes effect.

## 3. The domain: suitebooks.online

### In Netlify
1. **Domain management → Add a domain** → `suitebooks.online` → Verify → **Add domain**. Accept the offer to add `www.suitebooks.online` too.
2. When it asks how to set up DNS, choose **external DNS** (keep using Namecheap). Netlify then shows the exact records to add; they should match the ones below.

### In Namecheap
1. **Domain List → Manage** (next to suitebooks.online). On the **Domain** tab, check that **Nameservers** is set to **Namecheap BasicDNS**.
2. Open the **Advanced DNS** tab and delete the parking records Namecheap adds by default:
   - `CNAME Record` · `www` · `parkingpage.namecheap.com`
   - `URL Redirect Record` · `@`
3. Add two records (**Add new record**):

   | Type | Host | Value | TTL |
   | --- | --- | --- | --- |
   | A Record | `@` | `75.2.60.5` | Automatic |
   | CNAME Record | `www` | `your-project-name.netlify.app` | Automatic |

   Use your real Netlify address from step 2.4 for the CNAME, and if Netlify's domain page shows a different IP address, use that one.
4. Leave any `MX` or `TXT` records alone: they are for email on this domain.

### Wait, then check
DNS usually updates within 30 minutes but can take up to 24 hours. In Netlify, **Domain management** then shows the domain as verified, and **HTTPS** provisions a free certificate by itself; press **Verify DNS configuration** if it's slow. Set `suitebooks.online` as the **primary domain** so `www` redirects to it.

> Choosing **Netlify DNS** instead (changing Namecheap's nameservers to Netlify's) also works, but every email record (MX, SPF, DKIM) then has to be recreated in Netlify or your domain's email stops. Keeping Namecheap DNS avoids that.

## 4. Email (sending invoices)

Invoices are sent from a real mailbox through SMTP. Use an **app password**, not your normal password.

| Your mailbox | `SMTP_HOST` | `SMTP_PORT` | Password to use |
| --- | --- | --- | --- |
| Namecheap Private Email (`you@suitebooks.online`) | `mail.privateemail.com` | `465` | the mailbox password |
| Gmail / Google Workspace | `smtp.gmail.com` | `465` | an app password (Google Account → Security → 2-Step Verification on → App passwords) |
| Outlook / Microsoft 365 | `smtp.office365.com` | `587` | an app password (SMTP sending must be enabled for the mailbox) |
| Zoho Mail | `smtp.zoho.com` | `465` | an app-specific password |

Set `SMTP_USER` to the full email address and `SMTP_PASS` to the password. Then redeploy, open **Settings → Email** in the app, and press **Send test email**.

To send from an `@suitebooks.online` address, the mailbox has to be on that domain (Namecheap Private Email, Google Workspace or Zoho). A personal Gmail account always sends as its `@gmail.com` address. Personal Gmail also allows about 500 emails a day.

## 5. Card payments with Stripe (optional; test mode first)

1. In Stripe, turn on **Test mode** and copy the secret key (`sk_test_…`) into `STRIPE_SECRET_KEY`.
2. **Developers → Webhooks → Add endpoint**
   - URL: `https://suitebooks.online/.netlify/functions/stripe-webhook`
   - Events: `checkout.session.completed` and `checkout.session.async_payment_succeeded`

   Copy its **signing secret** (`whsec_…`) into `STRIPE_WEBHOOK_SECRET`, then redeploy.
3. In the app: **Settings → Online payments** shows "Stripe connected (test mode)". Turn on the Pay now button and pay a test invoice with card `4242 4242 4242 4242`.
4. To take real money: repeat steps 1 and 2 with Test mode **off**. The live endpoint has its own `whsec_…`. Then redeploy.

## 6. Lock it down

Anyone can sign up on the live site, and **every account sends email through your mailbox and takes card payments into your Stripe account**. So once your own account works:

- **Supabase → Authentication → Sign In / Providers → Email**: turn off **Allow new users to sign up**.
- **Netlify → environment variables**: add `VITE_SIGNUPS` = `off` and redeploy. This hides "Create an account" on the sign-in page. Forgot password keeps working.

Also worth doing:
- The GitHub repository is **public**: anyone can read the code. No passwords or keys are in it (they live only in Netlify), but you can make it private under GitHub **Settings → General → Danger zone → Change visibility**. Netlify keeps working.
- FreshBooks API import (optional): register `https://suitebooks.online/oauth/freshbooks` as the redirect URI on your FreshBooks app.

## 7. Final check

- [ ] `https://suitebooks.online` opens with a padlock, and `www.suitebooks.online` redirects to it
- [ ] Sign up, confirm the email, and sign in
- [ ] **Settings → Business**: name, address, email, logo
- [ ] **Settings → Email → Send test email** arrives
- [ ] Create an invoice, send it to yourself, open the link in a private window, and download the PDF
- [ ] (Stripe) Pay it with the test card; the payment appears and the status changes to Paid
- [ ] Sign out, use **Forgot password?**, open the emailed link, and set a new password
- [ ] New sign-ups turned off, and "Create an account" no longer shows
