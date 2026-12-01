# SuiteBooks: find out why invoice emails aren't arriving, and fix it (for Claude in Chrome)

The user sent an invoice from SuiteBooks and it never arrived. Your job: find out where the email is getting stuck, fix it, prove that emails now arrive, and then finish the go-live tests.

The setup:
- **The app** is at **https://suitebooks.online**, hosted on **Netlify** (project `suitebooks`).
- **Email** goes out through **ImprovMX** SMTP from `billing@suitebooks.online`. Replies forward to `infuseaico@gmail.com`.
- **DNS** for `suitebooks.online` is in **Namecheap → Advanced DNS**.
- **No code changes are needed.** Don't edit anything in GitHub.

## Rules

1. Passwords and keys go only into the forms named below. Never repeat them in chat, in a URL, or in your report.
2. **Ask the user** whenever a site asks for a password or verification code, wants payment or a plan upgrade, or wants you to accept terms. Wait for them.
3. Change only what this file says. In DNS, touch only the `_dmarc` record, and only if step 5 tells you to.
4. Write down what you see at each step (no secret values). You'll report it at the end.

---

## Step 1 · Make sure the latest version is live

1. Netlify → **suitebooks** → **Deploys**.
2. ✅ The top deploy is **Published**, and its commit message starts with **"Dropdowns never cut off; report refused email recipients"** (or a newer one).
   - If it's still building, wait for **Published**.
   - If an older commit is on top, press **Trigger deploy → Deploy project** and wait for **Published**.

This version shows an error when the mail server refuses an email, and logs every send, so the next steps can see what happens.

## Step 2 · Check the email settings in Netlify

Netlify → suitebooks → **Project configuration → Environment variables**. ✅ All of these exist, with exactly these values (the password is hidden, which is fine):

| Key | Must be |
| --- | --- |
| `APP_URL` | `https://suitebooks.online` |
| `SMTP_HOST` | `smtp.improvmx.com` |
| `SMTP_PORT` | `587` |
| `SMTP_USER` | `billing@suitebooks.online`: the **full address**, not just `billing` |
| `SMTP_PASS` | present (value hidden) |

- If **`SMTP_USER`** is wrong, edit it to `billing@suitebooks.online`.
- If **`SMTP_PASS` is missing**, stop and **ask the user** to add it. They copy the password for the `billing` SMTP credential from ImprovMX (reset it from the ⋯ menu if it's hidden), and add it as `SMTP_PASS` with **Contains secret values** ticked.
- If you changed anything: **Deploys → Trigger deploy → Deploy project**, and wait for **Published**.

## Step 3 · Check ImprovMX

1. **https://app.improvmx.com** → domain **suitebooks.online**.
2. Write down the status of each DNS check: **MX, SPF, DKIM, DMARC** (green or red).
3. ✅ The **SMTP Credentials** section lists `billing@suitebooks.online`.
   - If it says sending/SMTP needs a paid plan, stop and **ask the user** whether to upgrade.
4. Open **Logs** (in the domain or the account menu). Look for the invoice email the user sent earlier: from `billing@suitebooks.online`, subject "Invoice INV-…". Write down what it says:
   - **No entry at all** → the email never reached ImprovMX. Go to step 4.
   - **Delivered / Sent / 250** → it reached Gmail. Check Spam (step 6).
   - **Bounced / Rejected / Failed** → copy the reason (for example "DMARC policy", "5.7.26", "unauthenticated", "DKIM"). Go to step 5.

## Step 4 · Send a test email and read the result

1. Open **https://suitebooks.online** and sign in. **Ask the user** to type the password if you don't already have a session.
2. **Settings → Email**. ✅ A green dot and "Sending from billing@suitebooks.online (your mailbox)".
   - If it says "Not set up yet", step 2 isn't finished.
3. Press **Send test email** and write down the exact message that appears:
   - **"Test email sent to …"** → the mail server accepted it. Check the inbox (step 6) and ImprovMX Logs again (step 3.4).
   - **"Your mail server refused the login…"** → `SMTP_USER` / `SMTP_PASS` are wrong, or the plan doesn't include SMTP. Ask the user to re-copy (or reset) the ImprovMX SMTP password into `SMTP_PASS`, redeploy, and try again.
   - **"Your mail server refused to send to …"** → copy the whole message. Usually this is the same DMARC/DKIM problem; go to step 5.
   - **"Email isn't set up…"** → `SMTP_HOST`/`SMTP_USER`/`SMTP_PASS` missing. Back to step 2.
   - **Anything else** → copy it exactly.
4. Netlify → suitebooks → **Logs → Functions** → `email-settings` (and later `send-invoice`). Find the newest entry starting with **"SMTP accepted"**. Note its `accepted`, `rejected` and `response` values; don't copy anything that looks like a password. Also note any red error lines.

## Step 5 · If Gmail is refusing the emails (DMARC / DKIM)

The domain's DMARC record is `v=DMARC1; p=reject;`. That tells Gmail to **refuse** any email from @suitebooks.online that can't be verified, and the verification (DKIM) only works once ImprovMX shows DKIM as green.

1. If ImprovMX shows **DKIM red/pending**: in **Namecheap → Advanced DNS → Host Records**, check that both DKIM records exist **exactly** as ImprovMX lists them, letter for letter. Compare host (`dkimprovmx1._domainkey`, `dkimprovmx2._domainkey`), type (usually CNAME) and value. Namecheap adds `.suitebooks.online` to the host itself, so the host must **not** already include `suitebooks.online`. Fix any typo.
2. Relax DMARC while things settle: in Namecheap, edit the **TXT** record with host **`_dmarc`** and change its value to:
   ```
   v=DMARC1; p=none;
   ```
   Save. Don't touch any other record.
3. Wait 10 minutes, then in ImprovMX re-check DNS. ✅ MX, SPF and DKIM are green.
4. Go back to step 4 and send the test email again.

(Later, once emails have arrived reliably for a while, the user may tighten DMARC again to `p=quarantine` or `p=reject`. Mention this in your report; don't do it now.)

## Step 6 · Check the inbox

In Gmail for **infuseaico@gmail.com**:
1. Search `from:billing@suitebooks.online` and look in **Inbox**, **Spam**, **Promotions/Updates** and **All Mail**.
2. If it's in **Spam**: open it, press **Report not spam**, then repeat step 4 once.
3. ✅ The test email "Test email from …" arrived.

## Step 7 · Resend the invoice and confirm it arrives

1. SuiteBooks → **Invoices** → open the invoice the user sent → check the **To** address in the client's details. Which address did the user expect it at? If the client's email is wrong, fix it on the client page first.
2. Press **Resend** (or **More → Resend invoice**) → **Send invoice**. Write down the message shown.
3. ✅ The invoice email arrives within a few minutes, with a **View invoice** button and a PDF attached. Check Spam as in step 6.
4. ✅ ImprovMX Logs show it as delivered.
5. ✅ The invoice's **Emails** panel lists the send.

## Step 8 · Finish the go-live tests

When step 7 passes, continue with **Part 6 (tests T1–T14)** and **Part 7 (lock it down)** in `GO-LIVE-CLAUDE-CHROME.md`, skipping T10 (Stripe isn't set up). Skip any test already done earlier. If you don't have that file, ask the user for it.

## Step 9 · Report back to the user

A short report:
- The cause you found: for example "SMTP_USER was 'billing' instead of the full address", "Gmail refused the email because DKIM wasn't verified and DMARC was p=reject", "it was in Spam", or "the email was sent to the wrong address".
- What you changed (names of settings and records, never secret values).
- The final status of the ImprovMX DNS checks (MX, SPF, DKIM, DMARC).
- The exact messages shown in steps 4 and 7, and the `accepted` / `rejected` / `response` from the Netlify function log.
- T1–T14 results (Pass/Fail), if you got that far.
- If DMARC was relaxed to `p=none`: a reminder that it can be tightened later.

If nothing here explains it (for example, ImprovMX Logs show "delivered" but nothing is in Gmail, even in Spam and All Mail), stop and report everything you saw. The developer will take it from there.
