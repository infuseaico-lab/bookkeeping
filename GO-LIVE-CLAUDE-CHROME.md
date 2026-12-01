# SuiteBooks go-live runbook (for Claude in Chrome)

You are putting the **SuiteBooks** invoicing app live at **https://suitebooks.online** and then testing it end to end. Everything runs on **Netlify**: the website, the backend, and the database (**Netlify DB**). Email goes out through **ImprovMX**. There is **no Supabase**; don't create a Supabase account.

Work through the parts in order. Each step says exactly what to click and type, and ends with a ✅ check. Don't move on until the check passes. If a check fails, use **Troubleshooting** at the end; if that doesn't fix it, stop and tell the user what you saw.

The code is ready: it lives in the GitHub repository `infuseaico-lab/bookkeeping`, branch `claude/wonderful-pascal-u1ie1v`. You don't change any code.

---

## Rules for you, the browser agent

1. **Secrets stay in the forms.** Passwords and keys go only into the web forms named below. Never repeat them in chat, never put them in a URL, and never put them anywhere else.
2. **Ask the user** whenever a site wants a password, a verification code, payment or billing details (including upgrading a plan), or wants you to accept terms. Wait for them to finish that step themselves.
3. **Change only what this file says.** In DNS, delete only the two Namecheap parking records named in Part 4. Never delete or edit MX, TXT or other email records. Don't touch other projects, plans or billing.
4. **Keep a notes list** as you go (not secret values): the Netlify address (`something.netlify.app`), where the domain's DNS is managed, and the result of every test. You'll report these at the end.
5. If any page looks different from what's described (sites rename buttons now and then), pick the obviously equivalent option. Mention it in your report.

## Part 0 · Before you start (ask the user)

Ask the user these questions and write down the answers:

1. "Which email address will you sign in to SuiteBooks with?" Call it **OWNER_EMAIL**.
2. "Which @suitebooks.online address should SuiteBooks send email from? For example billing@suitebooks.online. It must be an alias in ImprovMX." Call it **SENDER_EMAIL**.
3. "Do you want card payments (Stripe) set up now in test mode, or skip Stripe for now?"
4. "Please make sure you're signed in, in this Chrome window, to: GitHub, Netlify, ImprovMX, Namecheap, the inbox for OWNER_EMAIL, and Stripe if using it."

For test emails sent *to a client*, use a "plus" address of OWNER_EMAIL, e.g. `name+client@gmail.com`, so they land in the user's inbox. Call it **CLIENT_EMAIL**. Gmail and Google Workspace support this. If OWNER_EMAIL is another provider and the user isn't sure it works, ask the user for a second address they can read.

---

## Part 1 · Netlify project (about 5 min)

1. Go to **https://app.netlify.com** → **Add new project** (may say **Add new site**) → **Import an existing project** → **GitHub**.
   - If GitHub asks to authorize or install the Netlify app, **ask the user** to approve it. Access to the `bookkeeping` repository is enough.
   - Pick **infuseaico-lab/bookkeeping**.
2. Settings screen:
   - **Branch to deploy**: `claude/wonderful-pascal-u1ie1v`
   - Leave Base directory empty. Leave the build command and publish directory as they appear; they come from the repo.
   - Project name: try `suitebooks`. If it's taken, accept a suggestion.
3. Press **Deploy**. Wait for **Published** (2–4 minutes). Write down the address, e.g. `https://suitebooks.netlify.app`.

   ✅ The deploy log contains "No database connection string found … skipping migrations at build time". That's expected for now.
   ✅ Opening the netlify.app address shows the SuiteBooks **Sign in** page.

## Part 2 · Database: Netlify DB (about 5 min)

1. In the Netlify project, find **Netlify DB**. It's in the project's left sidebar (may be called **Database**), or under **Extensions** as **Neon**. Install or enable it if asked, then **create / connect a database** for this project.
2. If Netlify offers to **Claim** the database (link it to a Neon account), do it now. **Ask the user** to sign in or sign up at Neon if needed; "Continue with GitHub/Google" is fine. An unclaimed database is deleted after a few days.
3. **Project configuration → Environment variables**: ✅ a database variable now appears: `NETLIFY_DB_URL` or `NETLIFY_DATABASE_URL` (sometimes with an `_UNPOOLED` twin). Either name works. Don't change or copy them.

**If you can't find Netlify DB anywhere:** use Neon directly instead.
- Go to **https://console.neon.tech** (ask the user to sign up/in) → **New project**. Name `suitebooks`, region closest to Netlify's US East functions (**AWS US East (Ohio)** or **N. Virginia**) → Create.
- On the project dashboard → **Connect** → copy the connection string. It starts with `postgresql://`; choose the **pooled** one if offered.
- In Netlify environment variables, add **`DATABASE_URL`** = that string, marked **secret**.

Then go to **Deploys → Trigger deploy → Deploy project** (may say "Deploy site") and wait for **Published**.

✅ Open the deploy → **Deploy log** and search for "Database". You'll see one of two things:
- `Applying 20261130000000_platform.sql` … `Database up to date (10 migrations applied).` The build set up the database.
- `No database connection string found … Database-looking variables available to this build: …`. The build can't see the database, which is fine: the site sets the database up itself on its first request. Note which variables the log lists, for your report.

✅ Either way, `https://<your-netlify-address>/api/auth/v1/settings` shows `{"disable_signup":false,...}` (the first load may take a few seconds while the database is set up).

## Part 3 · Email through ImprovMX (about 10 min)

SuiteBooks sends invoices, reminders, and its own "confirm your account" / "reset your password" emails through ImprovMX's SMTP. **Without this, nobody can sign up.**

1. Go to **https://app.improvmx.com** → open the domain **suitebooks.online**.
2. ✅ The domain's DNS checks (MX, SPF, and DKIM if listed) show **green / valid**. If any are red, note exactly which records ImprovMX asks for; you'll add them in Part 4. Don't change anything else in ImprovMX.
3. Make sure an alias for SENDER_EMAIL exists (e.g. `billing` → forwarding to OWNER_EMAIL). If it doesn't, **Add alias** with that name, forwarding to OWNER_EMAIL.
4. Open **SMTP Credentials** (in the domain's menu or tabs) → **Add SMTP credential** (or similar) → username/alias: SENDER_EMAIL → create.
   - If ImprovMX says SMTP needs a paid plan, **stop and ask the user** whether to upgrade. They do the payment themselves.
   - ImprovMX shows the **SMTP password** once. Keep that page open: in the next step you'll type it straight into Netlify, and nowhere else.
5. In Netlify → **Project configuration → Environment variables** → **Add a variable** for each of these:

   | Key | Value | Secret? |
   | --- | --- | --- |
   | `APP_URL` | `https://suitebooks.online` | No |
   | `SMTP_HOST` | `smtp.improvmx.com` | No |
   | `SMTP_PORT` | `587` | No |
   | `SMTP_USER` | SENDER_EMAIL (the full address) | No |
   | `SMTP_PASS` | the ImprovMX SMTP password from step 4 | **Yes** |

6. **Deploys → Trigger deploy → Deploy project**, and wait for **Published**.

## Part 4 · The domain suitebooks.online (10 min, plus waiting)

**First find out where the domain's DNS is managed.** Go to **https://ap.www.namecheap.com/domains/list/** → **Manage** next to `suitebooks.online` → **Domain** tab → **Nameservers**:
- **Namecheap BasicDNS** (or "Namecheap Web Hosting DNS") → DNS is in **Namecheap**. Follow **4A**.
- **Custom DNS** listing `dns1.p0X.nsone.net`, `dns2.p0X.nsone.net`, … → DNS is in **Netlify**. Follow **4B**.
- Anything else → stop and ask the user where the domain's DNS is managed.

Write down which one it is.

**In Netlify, either way:**
1. **Domain management** → **Add a domain** (may say "Add custom domain") → `suitebooks.online` → **Verify** → **Add domain**. If asked, also add `www.suitebooks.online`.
2. If asked "Netlify DNS or external DNS", choose **external DNS** for 4A and **Netlify DNS** for 4B.

**4A · DNS in Namecheap**
1. Namecheap → `suitebooks.online` → **Advanced DNS** → **Host Records**.
2. Delete **only** these, if present: `CNAME Record | www | parkingpage.namecheap.com` and `URL Redirect Record | @ | …`.
3. **Add new record** → **A Record** · Host `@` · Value `75.2.60.5` · TTL Automatic → ✔ save. Use the IP Netlify's domain page shows if it's different.
4. **Add new record** → **CNAME Record** · Host `www` · Value `your-project.netlify.app` (your real Netlify address, no `https://`) · TTL Automatic → ✔ save.
5. **Email records for ImprovMX.** Further down the Advanced DNS page is **Mail Settings**.
   - If it says **Email Forwarding** (Namecheap's own forwarding): first check Namecheap → **Domain** tab → **Redirect Email** for any forwards the user relies on, and recreate each one as an alias in ImprovMX (Part 3). Switching ends Namecheap's forwarding. Then set Mail Settings to **Custom MX** and add `mx1.improvmx.com` (priority `10`) and `mx2.improvmx.com` (priority `20`). This also removes Namecheap's locked forwarding SPF record, which is expected.
   - In **Host Records**, add a **TXT Record** · Host `@` · Value `v=spf1 include:spf.improvmx.com ~all`, unless an SPF record with `include:spf.improvmx.com` already exists. Never have two `v=spf1` records.
   - Add any DKIM (and DMARC) records exactly as ImprovMX lists them for the domain.
6. ✅ The records show the A and CNAME above, and the ImprovMX records (MX `mx1.improvmx.com` / `mx2.improvmx.com`, a TXT `v=spf1 include:spf.improvmx.com …`, and any DKIM records) are still there.

**4B · DNS in Netlify**
1. Netlify → **Domain management** (team level: **Domains** in the team sidebar) → `suitebooks.online` → **DNS settings / records**.
2. Netlify adds the website records itself when the domain is added to the project. ✅ Records for `suitebooks.online` / `www` pointing at the project appear (NETLIFY or A/CNAME types).
3. ✅ The ImprovMX records are there: MX `mx1.improvmx.com` and `mx2.improvmx.com`, a TXT with `include:spf.improvmx.com`, plus any DKIM records ImprovMX listed. If Part 3 step 2 listed missing ones, **Add new record** for each, exactly as ImprovMX shows them.

**Then, either way:**
1. Netlify → **Domain management**: wait until `suitebooks.online` shows no DNS warning (usually 5–30 minutes; refresh now and then).
2. **HTTPS** section: when DNS is verified, press **Verify DNS configuration** / **Provision certificate** if the certificate isn't active yet.
3. Make `suitebooks.online` the **primary domain** (menu next to it).
4. In ImprovMX, refresh the domain. ✅ All DNS checks are green.

✅ `https://suitebooks.online` shows the Sign in page with a padlock.
✅ `https://www.suitebooks.online` redirects to `https://suitebooks.online`.
✅ `https://suitebooks.online/api/auth/v1/settings` shows `{"disable_signup":false,...}`. That means the backend is running.

If DNS isn't working after an hour, don't change anything else; tell the user. Changes can take up to 24 hours.

## Part 5 · Stripe card payments (only if the user said yes in Part 0)

Use **test mode** only. Real money comes later and only when the user asks.

1. **https://dashboard.stripe.com** → switch **Test mode** on → **Developers → API keys** → reveal the **Secret key** (`sk_test_…`).
2. In Netlify, add `STRIPE_SECRET_KEY` = that key, marked **secret**.
3. Stripe (test mode) → **Developers → Webhooks** (may be **Workbench → Webhooks**) → **Add endpoint**:
   - URL: `https://suitebooks.online/.netlify/functions/stripe-webhook`
   - Events: `checkout.session.completed` and `checkout.session.async_payment_succeeded`
   - Create it, then reveal its **Signing secret** (`whsec_…`).
4. In Netlify, add `STRIPE_WEBHOOK_SECRET` = that secret, marked **secret**.
5. **Trigger deploy** and wait for **Published**.

   ✅ `https://suitebooks.online/.netlify/functions/stripe-status` shows `{"configured":true,"mode":"test"}`.

---

## Part 6 · Test everything on https://suitebooks.online

Do these in order on **https://suitebooks.online** (not the netlify.app address). For each test, record **Pass** or **Fail**, plus what you saw if it failed. Emails usually arrive within a minute; check **Spam** too.

**T1 · Create the owner account**
1. Sign in page → **Create an account**. Business name: ask the user (or use `SuiteBooks Test`). Email: OWNER_EMAIL. Password: **ask the user to type it** (at least 8 characters).
2. ✅ "Check your email" appears.
3. ✅ An email **"Confirm your SuiteBooks account"** from "SuiteBooks" <SENDER_EMAIL> arrives at OWNER_EMAIL. Click **Confirm my email**.
4. ✅ suitebooks.online opens, signed in, on **Settings** with a "Welcome to SuiteBooks!" banner.

**T2 · Business profile and logo**
1. **Settings → Business profile**: fill in business name, email (OWNER_EMAIL), phone and address. Ask the user for the real details, or use test values. Save.
2. Upload a logo: **ask the user** for a PNG/JPG under 2 MB, or skip if they have none.
3. ✅ "Settings saved", and the logo shows in the preview.

**T3 · Email setup**
1. **Settings → Email**.
2. ✅ A green dot and "Sending from SENDER_EMAIL (your mailbox)".
3. Press **Send test email**. ✅ "Test email sent to …", and the test email arrives at the business email.

**T4 · Client**
1. **Clients → New client**: First name `Test`, Company `Test Company`, Email CLIENT_EMAIL, Address line 1 `1 Main St`, City `Denver`, State `CO`, ZIP `80202`, Country `United States` → **Create client**.
2. ✅ The client appears in the list.

**T5 · Invoice and sending it**
1. **New invoice** → Client **Test Company**. Line 1: Item `Consulting`, Rate `150.00`, Qty `2`. **Add line**: `Setup fee`, Rate `100.00`, Qty `1`.
2. ✅ Total **$400.00** (no tax).
3. **Save & send** → the email window shows To = CLIENT_EMAIL and "Attach the invoice as a PDF" ticked → **Send invoice**.
4. ✅ "Invoice sent to …", the status is **Sent**, and the **Emails** panel lists "Invoice sent".
5. ✅ The email arrives at CLIENT_EMAIL with a **View invoice** button and a PDF attachment showing the business, client, both lines and $400.00. If "Send me a copy" is on in Settings → Email, a copy also reaches the business email.

**T6 · Client's view and "Viewed" status**
1. Open the email's **View invoice** link **while signed out**: use a new Incognito window (Ctrl+Shift+N / Cmd+Shift+N). Opening it as the owner deliberately doesn't count as viewed.
2. ✅ The public invoice page shows the invoice, and the logo if uploaded.
3. In the app (signed in), refresh the invoice. ✅ The status is **Viewed**.

**T7 · PDF download** — On the invoice: **More → Download PDF**. ✅ A PDF downloads and opens.

**T8 · Partial payment, then paid**
1. **Record payment** → amount `150.00`, method **Bank transfer** → **Record payment**. ✅ **Partially paid**, Balance due $250.00.
2. **Record payment** again for the remaining $250.00. ✅ **Paid**, Balance due $0.00.

**T9 · Reminder**
1. New invoice for Test Company (`Design`, Rate `75.00`, Qty `1`) → **Save & send** → **Send invoice**.
2. Press **Send reminder** → **Send reminder**. ✅ "Reminder sent to …"; the Emails panel shows both; the reminder arrives at CLIENT_EMAIL.

**T10 · Card payment (only if Stripe was set up)**
1. **Settings → Online payments**: ✅ "Stripe connected (test mode)". Tick **Show a “Pay now” button on invoices**.
2. Open the second invoice's link in Incognito → **Pay now** → card `4242 4242 4242 4242`, expiry `12/34`, CVC `123`, any name/ZIP → **Pay**.
3. ✅ Back on the invoice page, it shows as paid within about 15 seconds.
4. ✅ In the app, that invoice is **Paid** with a "Credit card" payment.
5. ✅ Stripe → Webhooks → the endpoint shows the event delivered (200).

**T11 · Lists and export**
1. ✅ **Dashboard** shows money collected.
2. ✅ **Invoices** and **Payments** list what you created.
3. **Settings → Import & export → Open import & export → Export** tab → **Download CSV**. ✅ A CSV downloads.

**T12 · Expense** — **Expenses → Add expense**: Paid to `Office Depot`, Amount `25.00`, today, any category → save. ✅ It appears in the list.

**T13 · Forgot password**
1. Sign out (icon at the bottom left).
2. **Forgot password?** → OWNER_EMAIL → **Send reset link**. ✅ "Check your email".
3. ✅ **"Reset your SuiteBooks password"** arrives. Open its link **in this same browser**.
4. ✅ "Choose a new password". **Ask the user to type a new password** twice → **Save new password**.
5. ✅ The dashboard opens with "Password updated. You’re signed in."
6. Sign out, then sign in with the new password. ✅ Works. (The old password no longer works.)

**T14 · Theme and phone layout** — **Settings → Appearance**: Light, then Dark. ✅ Both look right. Narrow the window to phone width. ✅ The ☰ menu appears and pages stay usable.

## Part 7 · Lock it down (after all tests pass)

Anyone could otherwise sign up, and every account sends email through the user's ImprovMX address (and, with Stripe, takes payments into the user's Stripe account). Confirm with the user, then:

1. Netlify → Environment variables → add **`SIGNUPS`** = `off` → **Trigger deploy** → wait for **Published**.
2. ✅ The sign-in page no longer shows "Create an account". `https://suitebooks.online/signup` sends you back to Sign in. `https://suitebooks.online/api/auth/v1/settings` shows `"disable_signup":true`.
3. ✅ **Forgot password?** still works.

Optional, if the user agrees: make the GitHub repository private. **GitHub → infuseaico-lab/bookkeeping → Settings → General → Danger Zone → Change visibility → Private**. Netlify keeps deploying.

## Part 8 · Report back to the user

Give the user a short report:
- The live address and the Netlify address
- Where DNS is managed (Namecheap or Netlify), and the database (Netlify DB, claimed or not, or Neon directly)
- The sending address, and whether Stripe is on (test mode) or skipped
- The results table, T1–T14, Pass/Fail, with what went wrong for any Fail
- Anything that looked different from these instructions
- Reminders:
  - If Netlify DB wasn't claimed, **claim it soon** or it will be deleted.
  - Stripe is still in **test mode**. Going live means repeating Part 5 with live keys and a live webhook.
  - Delete the test client and invoices whenever they like.

Never include passwords or keys in the report.

---

## Troubleshooting

| What you see | What to do |
| --- | --- |
| Deploy log: `Migration … failed: …` | Copy the error line into your report and stop. Don't change the database by hand. |
| Deploy log says "No database connection string found" after Part 2 | Fine as long as `/api/auth/v1/settings` shows JSON: the site sets the database up on first use. If that page shows "The database isn’t connected yet", the functions can't see a database variable either. Check Environment variables for `NETLIFY_DB_URL` / `NETLIFY_DATABASE_URL` / `DATABASE_URL` (scope must include **Functions**), then Trigger deploy. |
| Deploy log: TypeScript or `npm` error | Don't edit code. Report the first red error lines and stop. |
| The app shows "The database isn’t connected yet" | Part 2 isn't finished, or the deploy after it didn't run. Trigger deploy. |
| The app shows "The database couldn’t be set up: …" | Copy the whole message into your report and stop. |
| Sign-up says "Email isn’t set up on the server yet" | `SMTP_HOST`, `SMTP_USER` or `SMTP_PASS` is missing. Fix it (Part 3), then Trigger deploy. |
| Settings → Email says "Your mail server refused the login" | Wrong `SMTP_USER` / `SMTP_PASS`. `SMTP_USER` must be the full alias address, and the password must be the ImprovMX **SMTP credential** password. Or the ImprovMX plan doesn't include SMTP; tell the user. |
| Emails sent but never arrive / land in spam | ImprovMX DNS checks (SPF/DKIM) aren't all green. Add the missing records exactly as ImprovMX lists them, wait, and test again. |
| Confirmation / reset link opens the wrong site | `APP_URL` must be exactly `https://suitebooks.online`. Fix it, Trigger deploy, request a new email. |
| Reset or confirm link shows "This link has expired" | Links work once (confirm: 24 h, reset: 1 h). Request a new one. Some mail apps open links in advance to scan them; if that keeps happening, tell the user. |
| "Too many failed sign-in attempts" | Ten wrong passwords lock sign-in for 15 minutes. Wait, or use Forgot password. |
| `/api/auth/v1/settings` shows the Sign in page instead of JSON | The deploy doesn't include the API rule. Make sure the deployed branch is `claude/wonderful-pascal-u1ie1v`, and report it. |
| Logo upload fails | Try a PNG or JPG under 2 MB. If it still fails, report the message shown. |
| Pay now doesn't mark the invoice paid | Wrong webhook URL or events, or `STRIPE_WEBHOOK_SECRET` doesn't match. Check the webhook's delivery log in Stripe. |
| suitebooks.online shows Namecheap's parking page | The parking records are still there, or DNS hasn't updated yet. Re-check Part 4A and wait. |
| Padlock / HTTPS error | DNS is still settling. Wait, then Netlify → Domain management → HTTPS → **Verify DNS configuration**. |
