# SuiteBooks go-live runbook (for Claude in Chrome)

You are putting the **SuiteBooks** invoicing app live at **https://suitebooks.online** and then testing it end to end. Work through the parts in order. Each step says exactly what to click and type, and ends with a ✅ check. Don't move on until the check passes. If a check fails, use **Troubleshooting** at the end; if that doesn't fix it, stop and tell the user what you saw.

The code is ready: it lives in the GitHub repository `infuseaico-lab/bookkeeping`, branch `claude/wonderful-pascal-u1ie1v`. You don't change any code.

---

## Rules for you, the browser agent

1. **Secrets stay in the forms.** Keys, app passwords and the database password go only into the web forms named below. Never repeat them in chat, never put them in a URL, and never put them anywhere else.
2. **Ask the user** whenever a site wants a password, a 2-step verification code, payment or billing details, or wants you to accept terms. Wait for them to finish that step themselves.
3. **Change only what this file says.** In Namecheap, delete only the two parking records named in Part 4. Don't touch other DNS records, plans, billing or other projects.
4. **Keep a notes list** as you go (not secret values): the Netlify address (`something.netlify.app`), the Supabase project name, and the result of every test. You'll report these at the end.
5. If any page looks different from what's described (sites rename buttons now and then), pick the obviously equivalent option. Mention it in your report.

## Part 0 · Before you start (ask the user)

Ask the user these questions and write down the answers:

1. "Which email address will you sign in to SuiteBooks with?" Call it **OWNER_EMAIL**.
2. "Which mailbox should send invoices: Gmail / Google Workspace, Namecheap Private Email, Outlook, or Zoho? And which address?" Call the address **SENDER_EMAIL**. It can be the same as OWNER_EMAIL.
3. "Do you want card payments (Stripe) set up now in test mode, or skip Stripe for now?"
4. "Please make sure you're signed in, in this Chrome window, to: GitHub, Supabase, Netlify, Namecheap, the sender mailbox, and Stripe if using it."

For test emails sent *to a client*, use a "plus" address of OWNER_EMAIL, e.g. `name+client@gmail.com`, so the test emails land in the user's inbox. Call it **CLIENT_EMAIL**. Gmail and Google Workspace support this. If OWNER_EMAIL is another provider and the user isn't sure it works, ask the user for a second address they can read.

---

## Part 1 · Supabase: database and logins (about 10 min)

1. Go to **https://supabase.com/dashboard** → **New project**.
   - Organization: the user's (create one if asked; free plan).
   - Name: `suitebooks`
   - Database password: press **Generate a password**, then **ask the user to save it** in their password manager before you continue.
   - Region: **East US (Ohio)** if the user is in North America (closest to Netlify's servers). Otherwise the region closest to the user.
   - Press **Create new project**. Wait until it finishes setting up (1–3 minutes).

   ✅ The project dashboard opens.

2. **Create the database tables.**
   - In a new tab, open:
     `https://raw.githubusercontent.com/infuseaico-lab/bookkeeping/refs/heads/claude/wonderful-pascal-u1ie1v/supabase/setup.sql`
   - Select all the text (Ctrl+A, or Cmd+A on a Mac) and copy it (Ctrl+C / Cmd+C). It's about 73 KB and starts with `-- SuiteBooks database setup`.
   - Back in Supabase: left sidebar **SQL Editor** → **New query** (or **+**). Click in the editor, paste (Ctrl+V / Cmd+V) and press **Run** (or Ctrl+Enter).
   - If Supabase warns about "destructive operations", choose **Run this query**.

   ✅ Result says **Success. No rows returned**.
   ✅ **Table Editor** (left sidebar) lists these tables: `accounts`, `clients`, `invoices`, `invoice_items`, `payments`, `tax_rates`, `items`, `expenses`, `expense_imports`, `expense_rules`, `invoice_emails`.

   If pasting the whole file fails or gets cut off, run the 8 files below one at a time instead, **in this order**. Each is a new query: open the link, copy everything, paste, Run, and check for Success.
   ```
   https://raw.githubusercontent.com/infuseaico-lab/bookkeeping/refs/heads/claude/wonderful-pascal-u1ie1v/supabase/migrations/20261201000000_init.sql
   https://raw.githubusercontent.com/infuseaico-lab/bookkeeping/refs/heads/claude/wonderful-pascal-u1ie1v/supabase/migrations/20261201010000_freshbooks_import.sql
   https://raw.githubusercontent.com/infuseaico-lab/bookkeeping/refs/heads/claude/wonderful-pascal-u1ie1v/supabase/migrations/20261201020000_account_theme.sql
   https://raw.githubusercontent.com/infuseaico-lab/bookkeeping/refs/heads/claude/wonderful-pascal-u1ie1v/supabase/migrations/20261201030000_deposits_and_deletes.sql
   https://raw.githubusercontent.com/infuseaico-lab/bookkeeping/refs/heads/claude/wonderful-pascal-u1ie1v/supabase/migrations/20261201040000_items.sql
   https://raw.githubusercontent.com/infuseaico-lab/bookkeeping/refs/heads/claude/wonderful-pascal-u1ie1v/supabase/migrations/20261201050000_line_taxes.sql
   https://raw.githubusercontent.com/infuseaico-lab/bookkeeping/refs/heads/claude/wonderful-pascal-u1ie1v/supabase/migrations/20261201060000_expenses.sql
   https://raw.githubusercontent.com/infuseaico-lab/bookkeeping/refs/heads/claude/wonderful-pascal-u1ie1v/supabase/migrations/20261201070000_email.sql
   ```
   If one of them fails partway through, stop and report the error message. Don't run the combined file on top of partially applied ones.

3. **Get the three API values.** Go to **Project Settings** (gear icon) → **API Keys**.
   - Use the **Legacy API keys** tab: the anon and service_role keys, which are long values starting with `eyJ`. If that tab offers **Enable legacy keys** or similar, enable them. Don't use the new `sb_publishable_…` / `sb_secret_…` keys.
   - Keep this tab open. In Part 3 you'll copy three values from here straight into Netlify:
     - **Project URL**, like `https://abcdefgh.supabase.co`. It's under **Project Settings → Data API** (or on the project home page under "Project URL").
     - **anon public** key
     - **service_role** key. This one is secret: copy it only into the Netlify field marked secret.

4. **Sign-in addresses.** Go to **Authentication → URL Configuration**.
   - **Site URL**: `https://suitebooks.online` → **Save**.
   - **Redirect URLs** → **Add URL** for each of the following, then **Save**:
     - `https://suitebooks.online/**`
     - `https://www.suitebooks.online/**`
     - `https://*.netlify.app/**`

   ✅ All three appear in the list, and the Site URL shows `https://suitebooks.online`.

## Part 2 · Mailbox password for sending email (about 5 min)

SuiteBooks sends invoices through the user's mailbox over SMTP. Get the right settings for the mailbox chosen in Part 0:

| Mailbox | SMTP host | Port | Password to use |
| --- | --- | --- | --- |
| Gmail / Google Workspace | `smtp.gmail.com` | `465` | a 16-letter **app password** (below) |
| Namecheap Private Email | `mail.privateemail.com` | `465` | the mailbox's normal password (the user types it) |
| Outlook / Microsoft 365 | `smtp.office365.com` | `587` | an app password (the user creates it) |
| Zoho Mail | `smtp.zoho.com` | `465` | an app-specific password (the user creates it) |

**Gmail app password:** open **https://myaccount.google.com/apppasswords** while signed in as SENDER_EMAIL.
- If Google asks for the password or a verification code, **ask the user** to complete it.
- If the page says app passwords aren't available, 2-Step Verification is off. **Ask the user** to turn it on at https://myaccount.google.com/signinoptions/twosv, then come back.
- App name: `SuiteBooks` → **Create**. Google shows a 16-letter password once. Keep that dialog open: in Part 3 you'll type it (without spaces) straight into Netlify's `SMTP_PASS` field, and nowhere else.

The same SMTP details are used twice: by the app (Part 3) and by Supabase for sign-up and password-reset emails (Part 5).

## Part 3 · Netlify: the website (about 10 min)

1. Go to **https://app.netlify.com** → **Add new project** (may say **Add new site**) → **Import an existing project** → **GitHub**.
   - If GitHub asks to authorize or install the Netlify app, **ask the user** to approve it. Access to the `bookkeeping` repository is enough.
   - Pick **infuseaico-lab/bookkeeping**.
2. On the settings screen:
   - **Branch to deploy**: `claude/wonderful-pascal-u1ie1v`
   - Leave Base directory empty. Build command `npm run build` and Publish directory `dist` fill in by themselves from the repo's `netlify.toml`; leave them as they are.
   - Project name: try `suitebooks`. If it's taken, accept a suggestion.
3. Press **Add environment variables** on that same screen (or set them right after the first deploy under **Project configuration → Environment variables**). Add **exactly** these:

   | Key | Value | Mark as secret? |
   | --- | --- | --- |
   | `VITE_SUPABASE_URL` | the Supabase Project URL | **No** |
   | `VITE_SUPABASE_ANON_KEY` | the Supabase **anon public** key | **No** |
   | `SUPABASE_SERVICE_ROLE_KEY` | the Supabase **service_role** key | **Yes** |
   | `APP_URL` | `https://suitebooks.online` | No |
   | `SMTP_HOST` | from the Part 2 table | No |
   | `SMTP_PORT` | from the Part 2 table | No |
   | `SMTP_USER` | SENDER_EMAIL (the full address) | No |
   | `SMTP_PASS` | the app password / mailbox password from Part 2 | **Yes** |

   Don't mark the two `VITE_` values as secret. They are public by design and are built into the web page, and marking them secret makes the build fail.
4. Press **Deploy**. Wait for the deploy to show **Published** (2–4 minutes). Write down the address, e.g. `https://suitebooks.netlify.app`.

   ✅ Opening the netlify.app address shows the SuiteBooks **Sign in** page: a dark page with a "Forgot password?" link.
   ✅ Opening `https://<your-netlify-address>/.netlify/functions/stripe-status` shows `{"configured":false,"mode":null}`. That means the server functions are running.

   If the deploy fails, open the deploy log, find the first red error and see **Troubleshooting**.

**Whenever you add or change an environment variable later**, go to **Deploys → Trigger deploy → Deploy project** (may say "Deploy site"). The change only takes effect after that new deploy finishes.

## Part 4 · The domain suitebooks.online (10 min, plus waiting)

**In Netlify:**
1. **Domain management** → **Add a domain** (may say "Add custom domain") → type `suitebooks.online` → **Verify** → **Add domain**. If it says the domain is registered elsewhere, confirm that you own it.
2. If asked whether to also add `www.suitebooks.online`, say yes.
3. When it offers **Netlify DNS** vs **external DNS**, choose **external DNS** (keep Namecheap). Netlify then shows the DNS records it expects; note them. Normally:
   - apex `suitebooks.online`: **A record** → `75.2.60.5`
   - `www`: **CNAME** → your netlify.app address (e.g. `suitebooks.netlify.app`)

   If Netlify shows a different IP or target, use **Netlify's values** in the next steps.

**In Namecheap:**
4. Go to **https://ap.www.namecheap.com/domains/list/** → **Manage** next to `suitebooks.online`.
5. **Domain** tab: under **Nameservers**, it should say **Namecheap BasicDNS**. If it says something else, **ask the user** before changing it.
6. **Advanced DNS** tab → **Host Records**:
   - Delete **only** these, if present (trash icon): `CNAME Record | www | parkingpage.namecheap.com` and `URL Redirect Record | @ | …`.
   - **Add new record** → **A Record** · Host `@` · Value `75.2.60.5` (or Netlify's IP) · TTL **Automatic** → ✔ save.
   - **Add new record** → **CNAME Record** · Host `www` · Value `your-project.netlify.app` (your real one, no `https://`) · TTL **Automatic** → ✔ save.
   - Leave every `MX`, `TXT` and email-related record as it is.

   ✅ Host Records now show exactly one A record for `@` and one CNAME for `www`, plus any email records that were already there.

**Back in Netlify:**
7. **Domain management**: wait until `suitebooks.online` no longer shows a DNS warning. Usually 5–30 minutes; refresh every few minutes. Meanwhile do Part 5.
8. **Domain management → HTTPS**: once DNS is verified, press **Verify DNS configuration** / **Provision certificate** if the certificate isn't already active.
9. Make `suitebooks.online` the **primary domain** (menu next to it → **Set as primary domain**).

   ✅ `https://suitebooks.online` shows the Sign in page with a padlock.
   ✅ `https://www.suitebooks.online` redirects to `https://suitebooks.online`.
   ✅ `https://suitebooks.online/.netlify/functions/stripe-status` shows `{"configured":false,...}`.

If DNS isn't working after an hour, don't change anything else; tell the user. Changes can take up to 24 hours.

## Part 5 · Supabase sends its emails through the same mailbox (5 min)

Supabase's built-in sender only manages a few emails an hour, which isn't enough for sign-up and password-reset emails. In Supabase: **Authentication → Emails → SMTP Settings** (may be **Project Settings → Authentication → SMTP**) → **Enable custom SMTP**:

| Field | Value |
| --- | --- |
| Sender email | SENDER_EMAIL |
| Sender name | `SuiteBooks` |
| Host | same SMTP host as Part 2 |
| Port | same port as Part 2 |
| Username | SENDER_EMAIL |
| Password | the same app password / mailbox password (type it into this field only) |
| Minimum interval between emails | leave the default |

**Save**.

Optional, but nicer for the user: under **Authentication → Emails → Templates**, change the subject lines to:
- Confirm signup: `Confirm your SuiteBooks account`
- Reset password: `Reset your SuiteBooks password`

Leave the email bodies as they are: they contain the `{{ .ConfirmationURL }}` link the app needs.

## Part 6 · Stripe card payments (only if the user said yes in Part 0)

Use **test mode** only. Real money comes later and only when the user asks.

1. **https://dashboard.stripe.com** → switch **Test mode** on (toggle at the top) → **Developers → API keys** → reveal the **Secret key** (`sk_test_…`).
2. In Netlify, add the environment variable `STRIPE_SECRET_KEY` = that key, marked **secret**.
3. In Stripe (still test mode): **Developers → Webhooks** (may be **Workbench → Webhooks**) → **Add endpoint**:
   - Endpoint URL: `https://suitebooks.online/.netlify/functions/stripe-webhook`
   - Events: `checkout.session.completed` and `checkout.session.async_payment_succeeded`
   - **Add endpoint**, then reveal its **Signing secret** (`whsec_…`).
4. In Netlify, add `STRIPE_WEBHOOK_SECRET` = that signing secret, marked **secret**.
5. Netlify → **Deploys → Trigger deploy → Deploy project**, and wait for **Published**.

   ✅ `https://suitebooks.online/.netlify/functions/stripe-status` now shows `{"configured":true,"mode":"test"}`.

---

## Part 7 · Test everything on https://suitebooks.online

Do these in order on **https://suitebooks.online** (not the netlify.app address). For each test, record **Pass** or **Fail**, plus what you saw if it failed. Look in the right inbox after every email step. Emails usually arrive within a minute; check **Spam** too.

**T1 · Create the owner account**
1. Sign in page → **Create an account**. Business name: ask the user (or use `SuiteBooks Test`). Email: OWNER_EMAIL. Password: **ask the user to type it**.
2. ✅ "Check your email" appears.
3. ✅ A confirmation email from SuiteBooks arrives at OWNER_EMAIL. Click its link: it opens suitebooks.online signed in, on Settings, with a "Welcome to SuiteBooks!" banner.
   (If the link opens `localhost` or the wrong site, Part 1 step 4 is wrong. Fix the Site URL and sign up again.)

**T2 · Business profile**
1. **Settings → Business profile**: fill in the business name, email (OWNER_EMAIL), phone and address (ask the user for the real details, or use test values). Optionally upload a PNG/JPG logo. Save.
2. ✅ "Settings saved", and the logo preview shows if uploaded.

**T3 · Email setup**
1. **Settings → Email**.
2. ✅ A green dot and "Sending from SENDER_EMAIL (your mailbox)".
3. Press **Send test email**. ✅ "Test email sent to …", and the test email arrives at the business email.

**T4 · Client**
1. **Clients → New client**: First name `Test`, Last name `Client`, Company `Test Company`, Email CLIENT_EMAIL, Address line 1 `1 Main St`, City `Denver`, State `CO`, ZIP `80202`, Country `United States` → **Create client**.
2. ✅ The client appears in the Clients list.

**T5 · Invoice and sending it**
1. **New invoice** → Client **Test Company**. Line 1: item name `Consulting`, Qty `2`, rate `150.00`. **Add line**: `Setup fee`, Qty `1`, rate `100.00`.
2. ✅ Total shows **$400.00** (if no tax added).
3. Press **Save & send** → the email window opens with To = CLIENT_EMAIL and "Attach the invoice as a PDF" ticked → **Send invoice**.
4. ✅ "Invoice sent to …". The status badge changes from Draft to **Sent**. The **Emails** panel on the right lists "Invoice sent".
5. ✅ The email arrives at CLIENT_EMAIL with a **View invoice & pay** (or **View invoice**) button and a PDF attachment. Open the PDF: it shows the business, the client, the two lines and $400.00.

**T6 · Client's view and "Viewed" status**
1. Open the email's **View invoice** link **while signed out**: use a new Incognito window (Ctrl+Shift+N / Cmd+Shift+N), or sign out first. Opening it signed in as the owner deliberately doesn't count as "viewed".
2. ✅ The public invoice page shows the invoice with the business and client details.
3. Back in the app (signed in), refresh the invoice. ✅ The status is **Viewed**, and the header says "Viewed by client".

**T7 · PDF download**
1. On the invoice: **More → Download PDF**. ✅ A PDF downloads and opens correctly.

**T8 · Partial payment, then paid**
1. **Record payment** → amount `150.00`, method **Bank transfer** → **Record payment**.
2. ✅ The status is **Partially paid**, and Balance due is $250.00.
3. **Record payment** again with the remaining $250.00. ✅ The status is **Paid**, and Balance due is $0.00.

**T9 · Reminder**
1. Create a second invoice for Test Company (any line, e.g. `Design` × 1 × `75.00`), **Save & send**, **Send invoice**.
2. On that invoice, press **Send reminder** → **Send reminder**.
3. ✅ "Reminder sent to …". The **Emails** panel shows "Reminder sent" and "Invoice sent". The reminder email arrives at CLIENT_EMAIL.

**T10 · Card payment (only if Stripe was set up)**
1. **Settings → Online payments**: ✅ it says "Stripe connected (test mode)". Tick **Show a “Pay now” button on invoices**.
2. Open the second invoice's link signed out (Incognito) → **Pay now** → on Stripe's page use card `4242 4242 4242 4242`, any future expiry date (e.g. `12/34`), CVC `123`, any name/ZIP → **Pay**.
3. ✅ You return to the invoice page, and within about 15 seconds it shows as paid.
4. In the app (signed in), refresh that invoice. ✅ The status is **Paid**, with a "Credit card" payment listed.
5. ✅ In Stripe (test mode) → **Developers → Webhooks** → the endpoint shows the event delivered successfully (200).

**T11 · Lists, dashboard and export**
1. ✅ **Dashboard** shows the money collected, and the chart shows this month.
2. ✅ **Invoices** lists both invoices, and the summary tiles add up.
3. ✅ **Payments** lists the payments.
4. **Settings → Import & export → Open import & export** → **Export** tab → **Download CSV** for invoices. ✅ A CSV file downloads.

**T12 · Expense**
1. **Expenses → Add expense**: Paid to `Office Depot`, Amount `25.00`, today's date, any category → save. ✅ It appears in the list under that category.

**T13 · Forgot password**
1. Sign out (icon at the bottom left).
2. Sign in page → **Forgot password?** → OWNER_EMAIL → **Send reset link**. ✅ "Check your email".
3. ✅ The "Reset your SuiteBooks password" email (or Supabase's default subject) arrives. Open its link **in this same browser**.
4. ✅ "Choose a new password" appears. **Ask the user to type a new password** in both boxes → **Save new password**.
5. ✅ The dashboard opens with "Password updated. You’re signed in."
6. Sign out, and sign in with the new password. ✅ Works.

**T14 · Theme and phone layout (quick look)**
1. **Settings → Appearance**: choose **Light**, then **Dark** again. ✅ Both look right.
2. Narrow the browser window to phone width. ✅ The menu turns into a ☰ button and the pages remain usable.

## Part 8 · Lock it down (after all tests pass)

Anyone could sign up, and every account sends email from the user's mailbox (and, with Stripe, takes payments into the user's Stripe account). Confirm with the user, then:

1. Supabase → **Authentication → Sign In / Providers** (may be **Providers → Email**) → turn **off** **Allow new users to sign up** → Save.
2. Netlify → environment variables → add `VITE_SIGNUPS` = `off` (not secret) → **Trigger deploy** and wait for Published.
3. ✅ The sign-in page at suitebooks.online no longer shows "Create an account", and `https://suitebooks.online/signup` sends you back to Sign in.
4. ✅ Forgot password still works (the link is still on the sign-in page).

Optional, if the user agrees: make the GitHub repository private. **GitHub → infuseaico-lab/bookkeeping → Settings → General → Danger Zone → Change visibility → Private**. Netlify keeps deploying.

## Part 9 · Report back to the user

Give the user a short report:
- The live address and the Netlify address
- Which mailbox sends email, and whether Stripe is on (test mode) or skipped
- The results table, T1–T14, Pass/Fail, with what went wrong for any Fail
- Anything that looked different from these instructions
- Remind them:
  - **Supabase free projects pause after about a week with no activity.** Either open the app regularly, or upgrade the Supabase project to the Pro plan for a business that relies on it.
  - Stripe is still in **test mode**. Taking real payments means repeating Part 6 with test mode off: a live `sk_live_…` key, a new live webhook and its own `whsec_…`, then a redeploy.
  - Delete the test client and invoices whenever they like: Invoices → select → Delete, then the client.

Never include passwords or keys in the report.

---

## Troubleshooting

| What you see | What to do |
| --- | --- |
| Deploy log: **"Secrets scanning found secrets in build output"** or similar | Netlify thinks a public value is a secret. In environment variables, make sure `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` are **not** marked secret. If it still fails, add `SECRETS_SCAN_SMART_DETECTION_OMIT_VALUES` with the anon key as its value (or `SECRETS_SCAN_SMART_DETECTION_ENABLED` = `false`), then Trigger deploy. |
| Deploy log: TypeScript or `npm` error | Don't edit code. Copy the first red error lines into your report and stop. |
| The site shows **"Supabase is not configured"** | `VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY` are missing or misspelled. Fix them, then **Trigger deploy** (they're read when the site is built). |
| Sign-up says **"Invalid API key"** or similar | The wrong key is in `VITE_SUPABASE_ANON_KEY`. It must be the legacy **anon** key (starts with `eyJ`). Fix it, then Trigger deploy. |
| Confirmation or reset email never arrives | Check Spam. Check Supabase SMTP settings (Part 5) and Supabase **Logs → Auth** for errors. With Gmail, the password must be the app password. |
| The confirmation or reset link opens `localhost:3000` or the wrong site | Supabase **Site URL** / **Redirect URLs** (Part 1 step 4). Fix them and request a new email. |
| Reset link shows **"This link has expired"** | Links work once, for an hour, in the browser that opens them. Use **Send a new link**. Some mail apps open links in advance to check them; if that keeps happening, tell the user. |
| Settings → Email says **"Not set up yet"** | `SMTP_HOST`, `SMTP_USER` or `SMTP_PASS` is missing. Fix it, then Trigger deploy. |
| "Your mail server refused the login" | Wrong `SMTP_PASS`, or (Gmail/Outlook) a normal password was used instead of an app password. For Outlook, SMTP sending may be disabled for the mailbox; tell the user. |
| `/.netlify/functions/stripe-status` shows a 404 page | Functions didn't deploy. In the deploy log's **Functions** section, check for errors and report them. |
| Logo upload fails | Supabase **Storage** should list a `logos` bucket. If it's missing, the database setup in Part 1 didn't finish. Report it. |
| Pay now doesn't mark the invoice paid | Stripe webhook URL or events are wrong, or `STRIPE_WEBHOOK_SECRET` doesn't match the endpoint's secret. Check the webhook's delivery log in Stripe. |
| suitebooks.online shows Namecheap's parking page | The parking records are still there, or DNS hasn't updated yet. Re-check Part 4 step 6 and wait. |
| Padlock / HTTPS error on suitebooks.online | DNS is still settling. Wait, then Netlify → Domain management → HTTPS → **Verify DNS configuration**. |
