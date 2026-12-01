# SuiteBooks: get invoice emails delivered (for Claude in Chrome, round 2)

**What we know.** ImprovMX's outbound spam filter refused invoice INV-0001. It scored 7.2 the first time and 5.7 after the reply-to fix; the limit is 5. DNS is fine (MX, SPF, DKIM, DMARC all green), and test emails do arrive.

**What the developer changed:**
- The invoice email no longer has a remote logo image; the logo is still in the attached PDF. It now has real text with the invoice details and the business's contact lines, a plain-text version that matches, and readable colours.
- The app introduces itself to the mail server as `suitebooks.online`.
- Scored with SpamAssassin, the same kind of filter: the old email scored **7.0** and the new one scores **2.0**. The only points left are for the `.online` domain.
- A slow mail server now shows a clear message instead of "Request failed (504)".
- If the mail server refuses a recipient, the app shows an error instead of "sent".

Your job: **Part A**, resend and confirm delivery. Only if ImprovMX still refuses it, do **Part B** (switch sending to Resend). Then **Part C** (finish go-live).

## Rules

1. Passwords and keys go only into the forms named below. Never repeat them in chat, in a URL, or in your report.
2. **Ask the user** whenever a site asks for a password or verification code, wants payment or a plan upgrade, or wants you to accept terms.
3. In DNS, only **add** the records Part B lists. Don't edit or delete any existing record (MX, SPF, DKIM, DMARC stay as they are).
4. Each refused attempt counts against the domain's reputation, so **send at most two invoice emails in Part A**.

---

## Part A · Resend with the new email (about 10 min)

1. Netlify → **suitebooks** → **Deploys**. ✅ The top deploy is **Published**, and its message starts with **"Invoice emails pass spam filters"** (or a newer one). If not, wait for it, or **Trigger deploy → Deploy project**.
2. Open https://suitebooks.online → **Settings → Email**.
   - ✅ "Replies go to" is still `billing@suitebooks.online`.
   - ✅ The status line says "Sending from billing@suitebooks.online (your mailbox)".
3. **Invoices → INV-0001 → Resend** (or **More → Resend invoice**) → leave the message as it is → **Send invoice**. Write down the exact message the app shows.
4. Wait 2 minutes. In **ImprovMX → Logs**, find this send and write down its status and spam score.
5. Check **edygal@gmail.com**. If you can't, ask the user to check: Inbox, Spam and All Mail.

**Results:**
- **ImprovMX shows it delivered, and it arrived** → skip Part B, go to Part C.
- **Delivered but in Spam** → ask the user to mark it **Not spam**, then go to Part C. That improves with time.
- **Refused again by ImprovMX** (score ≥ 5): **don't** resend again. Note the score and the reasons ImprovMX lists, then do **Part B**.
- **The app showed an error** → copy it exactly, then do Part B.

## Part B · Send through Resend instead (about 15 min, only if Part A failed)

Resend is an email service built for apps. It has no outbound spam filter like ImprovMX's, and its free plan covers a small business. **ImprovMX stays exactly as it is for receiving mail** (`billing@` still forwards to Gmail); only sending moves. SuiteBooks already supports Resend; it just needs the settings.

1. **Ask the user** to sign up or sign in at **https://resend.com** (Google or GitHub sign-in is fine).
2. Resend → **Domains → Add domain** → `suitebooks.online`. For region, pick the default (US East). Resend then shows DNS records to add, usually:
   - a **TXT** record with host `resend._domainkey` (DKIM);
   - on the **`send`** subdomain: an **MX** record pointing to `feedback-smtp.…amazonses.com` (priority 10) and a **TXT** record `v=spf1 include:amazonses.com ~all`;
   - optionally a DMARC record. **Skip that one**: `_dmarc` already exists. Don't change it.
3. Add those records in **Namecheap → Domain List → Manage `suitebooks.online` → Advanced DNS**:
   - **TXT records:** under **Host Records → Add new record → TXT Record**. Host is exactly what Resend shows **without** `.suitebooks.online` at the end (e.g. `resend._domainkey`, `send`). Value is exactly what Resend shows. TTL Automatic. ✔ save.
   - **The MX record on `send`:** in the **Mail Settings** (Custom MX) section, **Add new record**. Host `send`, value as Resend shows, priority `10`. ✔ save. **Don't** touch the existing `@` MX records for ImprovMX.
   - ✅ The ImprovMX records (`@` MX ×2, SPF TXT, `dkimprovmx1/2._domainkey`, `_dmarc`) are all still there, unchanged.
4. Back in Resend → the domain → **Verify DNS records**. Wait until all records show **Verified** (usually a few minutes; refresh).
5. Resend → **API Keys → Create API key**:
   - Name `SuiteBooks`.
   - Permission **Sending access**.
   - Domain `suitebooks.online`.
   - Create. The key starts with `re_` and is shown once. Keep the page open.
6. Netlify → suitebooks → **Project configuration → Environment variables → Add a variable**:

   | Key | Value | Secret? |
   | --- | --- | --- |
   | `RESEND_API_KEY` | the `re_…` key from step 5 | **Yes** (tick "Contains secret values") |
   | `EMAIL_FROM` | `billing@suitebooks.online` | No |

   Leave the `SMTP_…` variables in place; SuiteBooks uses Resend automatically when it's set up.
7. **Deploys → Trigger deploy → Deploy project** and wait for **Published**.
8. suitebooks.online → **Settings → Email**:
   - ✅ The status reads "Sending from billing@suitebooks.online (Resend)".
   - Press **Send test email**. ✅ "Test email sent to …", and it arrives in infuseaico@gmail.com.
9. **Invoices → INV-0001 → Resend → Send invoice**.
   - ✅ The app says "Invoice sent to edygal@gmail.com".
   - ✅ Resend → **Emails** shows it **Delivered**.
   - ✅ It arrives at edygal@gmail.com. If it's in Spam, ask the user to mark it **Not spam**.

If Resend shows the email as **Bounced** or **Complained**, or the app shows an error, copy the message exactly and stop.

## Part C · Finish going live

When an invoice has arrived, continue with **Part 6 (tests T1–T14)** and **Part 7 (lock it down)** of `GO-LIVE-CLAUDE-CHROME.md`, skipping T10 (no Stripe) and any test already done. Ask the user for that file if you don't have it.

## Report

- Which part worked (A, or B with Resend).
- The app's messages, the ImprovMX score from Part A, and the Resend status if you did Part B.
- Every DNS record you added: type, host, and the first 20 characters of the value. Confirm that no existing record was changed.
- T1–T14 results.

If nothing here works, stop and report everything you saw.
