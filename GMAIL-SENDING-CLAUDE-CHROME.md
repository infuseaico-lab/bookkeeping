# SuiteBooks: send emails from Gmail instead of ImprovMX (for Claude in Chrome)

**Decision:** SuiteBooks sends its emails (invoices, reminders, test emails, sign-up and password-reset emails) from the user's Gmail, **infuseaico@gmail.com**. ImprovMX's outbound spam filter keeps refusing mail from the new `suitebooks.online` domain.

**What stays the same:**
- ImprovMX keeps **receiving** mail: `billing@suitebooks.online` still forwards to Gmail.
- No DNS records change.
- No code changes.

**What changes:** clients see the sender as **"Infuse AI Inc" <infuseaico@gmail.com>**. Gmail allows roughly 500 emails a day, and every email SuiteBooks sends also appears in Gmail's **Sent** folder.

## Rules

1. The Gmail app password goes **only** into Netlify's `SMTP_PASS` field. Never repeat it in chat, in a URL, or in your report.
2. **Ask the user** whenever Google asks for their password or a verification code, or to turn on 2-Step Verification. They do those steps themselves.
3. Don't change DNS records or ImprovMX settings, and don't delete any Netlify variable except as listed below.

---

## Step 1 · Create a Gmail app password (the user signs in; about 3 min)

1. Open **https://myaccount.google.com/apppasswords**, signed in as **infuseaico@gmail.com**.
   - If Google asks for the password or a code, **ask the user** to complete it.
   - If the page says app passwords aren't available, 2-Step Verification is off. **Ask the user** to turn it on at https://myaccount.google.com/signinoptions/twosv, then come back to the app passwords page.
2. App name: `SuiteBooks` → **Create**.
3. Google shows a 16-letter password once (four groups of four letters). **Keep that dialog open**; you'll type it into Netlify in step 2, without the spaces.

## Step 2 · Point SuiteBooks at Gmail (Netlify; about 3 min)

Netlify → **suitebooks** → **Project configuration → Environment variables**. Edit the existing variables (⋯ → **Edit**) so they read:

| Key | New value | Notes |
| --- | --- | --- |
| `SMTP_HOST` | `smtp.gmail.com` | was smtp.improvmx.com |
| `SMTP_PORT` | `465` | was 587 |
| `SMTP_USER` | `infuseaico@gmail.com` | was billing@suitebooks.online |
| `SMTP_PASS` | the 16-letter app password from step 1, **no spaces** | keep "Contains secret values" ticked |

- If a variable **`SMTP_FROM`** exists, **delete it**: Gmail only sends as the signed-in address.
- If **`EMAIL_PROVIDER`**, **`RESEND_API_KEY`** or **`EMAIL_FROM`** exist, write down their names and **ask the user** before touching them. Normally none of these exist.
- Leave `APP_URL` and the database variables alone.

Then **Deploys → Trigger deploy → Deploy project**, and wait for **Published**.

## Step 3 · Check the email settings in the app

1. https://suitebooks.online → sign in → **Settings → Email**.
2. ✅ The status reads **"Sending from infuseaico@gmail.com (your mailbox)"**.
3. **Replies go to**: clear the field (leave it **empty**), so replies go straight to the sender address. Keep **Sender name** as the business name. Press **Save email settings**.
4. Press **Send test email**.
   - ✅ "Test email sent to …", and it arrives in infuseaico@gmail.com.
   - "Your mail server refused the login…" → the app password was mistyped, or has spaces. Redo step 1 (create a new one) and step 2's `SMTP_PASS`, then redeploy.
   - Any other message → copy it exactly and stop.

## Step 4 · Send INV-0001 to the client

1. **First ask the user:** "Did you already send the Gmail draft with the INV-0001 link to edygal@gmail.com?"
   - **Yes** → don't email INV-0001 again. Go to step 5.
   - **No** → delete that draft in Gmail, then continue below.
2. SuiteBooks → **Invoices → INV-0001 → Resend** (or **More → Resend invoice**). Keep "Attach the invoice as a PDF" ticked and leave "Send as plain text" unticked → **Send invoice**.
3. ✅ The app says "Invoice sent to edygal@gmail.com", and the **Emails** panel lists it.
4. ✅ Gmail's **Sent** folder shows it from infuseaico@gmail.com, with the PDF attached.
5. Ask the user to confirm it arrived at edygal@gmail.com (Inbox, or Spam).

## Step 5 · Finish going live

Continue with **Part 6 (tests T1–T14)** and **Part 7 (lock it down)** of `GO-LIVE-CLAUDE-CHROME.md` (ask the user for it if you don't have it). Adjustments:
- Skip **T10** (no Stripe) and any test already done.
- **T1:** the owner account already exists, so mark it done.
- **T3, T5, T9, T13:** emails now come from **infuseaico@gmail.com**, not billing@suitebooks.online. That's expected. For the "client" address, use a plus address such as `infuseaico+client@gmail.com`. Gmail delivers mail sent to yourself, though it may only show under **All Mail** / **Sent**; check there.
- Nothing is blocked any more: run T5 and T9 fully.

## Report

- Steps 1–4 results: the test email, how INV-0001 was handled (resent, or link already sent), and whether the client received it.
- The variables you changed, and whether `SMTP_FROM` existed. Names only, never the password.
- T1–T14 results.
- Confirmation that DNS and ImprovMX were not changed.
