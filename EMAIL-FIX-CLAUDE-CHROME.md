# SuiteBooks: get invoice emails delivered through ImprovMX (for Claude in Chrome)

**Stay on ImprovMX.** Don't sign up for or suggest any other email service (no Resend, SendGrid, Mailgun, etc.).

**What we know.** ImprovMX's outbound spam filter refused invoice INV-0001. It scored 7.2 the first time and 5.7 after the reply-to fix; the limit is 5. DNS is fine (MX, SPF, DKIM, DMARC all green), and test emails arrive.

**What the developer changed** (now live):
- The invoice email no longer has a remote logo image; the logo is still in the attached PDF. It now has real text with the invoice details and the business's contact lines, a matching plain-text version, and readable colours.
- The app introduces itself to the mail server as `suitebooks.online`.
- Scored with SpamAssassin, a similar filter: the old email scored **7.0** and the new one scores **2.0**. The only points left are for the `.online` domain.
- A slow mail server now shows a clear message instead of "Request failed (504)".

Your job:
- **Part 0:** check that the sending fix is live.
- **Part A:** resend and confirm delivery.
- **Part B:** only if ImprovMX still refuses it, ask ImprovMX support to review the domain, and set up the stopgap.
- **Part C:** finish the go-live tests.

## Rules

1. Passwords and keys go only into the forms named below. Never repeat them in chat, in a URL, or in your report.
2. **Ask the user** whenever a site asks for a password or verification code, wants payment or a plan upgrade, or wants you to accept terms. **Never send a message to ImprovMX support without the user's OK** on the final text.
3. Don't change any DNS record and don't change ImprovMX settings, unless this file says so.
4. **Send at most two invoice/reminder emails in total in Parts A and B.** Each refused email counts against the new domain's reputation. Test emails (Settings → Email) don't count, but keep them to one or two as well.

---

## Part 0 · Check the timeout fix (do this first)

The "Invoice emails pass spam filters" version broke sending: every email timed out before reaching ImprovMX. The fix is commit **"Fix email timeouts: stop greeting the mail server as the sender's domain"**.

1. Netlify → **suitebooks** → **Deploys**. ✅ That commit (or a newer one) is on top and **Published**. If not, **Trigger deploy → Deploy project** and wait for **Published**.
2. suitebooks.online → **Settings → Email → Send test email**.
   - ✅ "Test email sent to …" within a few seconds, ImprovMX Logs show it delivered, and it arrives in infuseaico@gmail.com. Go on to Part A.
   - ❌ It still says "The mail server didn't answer in time": **stop**. Netlify → suitebooks → **Logs → Functions → email-settings**, and copy the newest entry that starts with **"SMTP failed"**, including all the `+0.0s …` lines under it. Those lines contain no passwords. Report them and send nothing else.

**About the send limit:** the 7:34 resend never reached ImprovMX, so it doesn't count. Parts A and B together may still send **two** invoice emails.

## Part A · Resend with the new email (about 10 min)

1. Netlify → **suitebooks** → **Deploys**. ✅ The top deploy is **Published**, and its message starts with **"Invoice emails pass spam filters"**, or it's the newer runbook commit. If an older one is on top, **Trigger deploy → Deploy project** and wait for **Published**.
2. https://suitebooks.online → **Settings → Email**:
   - ✅ "Sending from billing@suitebooks.online (your mailbox)".
   - ✅ "Replies go to" is `billing@suitebooks.online`.
3. **Invoices → INV-0001 → Resend** (or **More → Resend invoice**). Leave the message as it is → **Send invoice**. Write down the exact message the app shows.
4. Wait 2 minutes, then **ImprovMX → Logs**: find this send, and write down its status and spam score, plus any reasons listed.
5. Ask the user to check **edygal@gmail.com**: Inbox, Spam, All Mail.

**Results:**
- **Delivered and it arrived** → Part C.
- **Delivered but in Spam** → ask the user to open it and press **Not spam**, then Part C. This improves as the domain gets older and more emails are opened.
- **Refused again** (score ≥ 5) → **don't resend**. Go to Part B.
- **The app shows an error** → copy it exactly, then Part B.

## Part B · If ImprovMX still refuses it

### B1 · One diagnostic send without the PDF (counts as your second and last email)

Attachments from a brand-new domain can add points.
1. **INV-0001 → Resend**. In the email window, **untick "Attach the invoice as a PDF"** → **Send invoice**. The email still has the "View invoice" link, and the PDF can be downloaded from that page.
2. Check ImprovMX Logs after 2 minutes and write down the status and score.
   - **Delivered** → the PDF attachment was the problem. Tell the user. Until the domain has some history, they can send invoices with the PDF option unticked; clients download the PDF from the invoice link. Then go on with B2 anyway (so attachments work later) and Part C.
   - **Refused** → note the score, go to B2. **Don't send any more invoice emails.**

### B2 · Ask ImprovMX support to review the domain

ImprovMX's filter is theirs to adjust; they can review or allowlist outbound mail for a domain.
1. In the ImprovMX dashboard, find the **Help / Support / Contact** option (or the support email address it shows).
2. Prepare this message. Fill in the [brackets] from the logs and from what you saw, and **show the final text to the user and get their OK before sending**:

   > Subject: Outbound mail from suitebooks.online refused by spam filter – please review
   >
   > Hello,
   >
   > My domain suitebooks.online (account: [the account email shown in ImprovMX]) sends invoices to my own clients through ImprovMX SMTP, from billing@suitebooks.online. These are transactional emails, one per invoice, to people I do business with, and the volume is low.
   >
   > Your outbound filter refused these invoice emails as spam:
   > - [date/time] to [recipient], score [7.2]
   > - [date/time] to [recipient], score [5.7]
   > - [date/time] to [recipient], score [x.x]
   >
   > The flagged reasons were mainly that the domain is new and uses the .online ending. My DNS is complete: MX, SPF, DKIM and DMARC all show green in your dashboard. Test emails from the same address are delivered fine. The invoice email is now plain, text-based, with no remote images and a single link to the invoice on my own site.
   >
   > Could you please review outbound filtering for suitebooks.online, or adjust it so legitimate invoice emails from billing@suitebooks.online are delivered?
   >
   > Thank you,
   > [the user's name]

3. Send it once the user approves. Note when it was sent and any ticket number.

### B3 · Stopgap until ImprovMX answers: send the link from Gmail

The invoice's public page works without email: the client can view it and download the PDF there.
1. SuiteBooks → **INV-0001 → More → Copy public link**.
2. Tell the user they can paste that link into a normal email from their Gmail to the client: "Here is your invoice: [link]". You can draft that email in Gmail for them, but **let the user press Send**.
3. In SuiteBooks the invoice already shows as Sent. When the client opens the link, it switches to **Viewed**.

## Part C · Finish going live

Continue with **Part 6 (tests T1–T14)** and **Part 7 (lock it down)** of `GO-LIVE-CLAUDE-CHROME.md`, with these adjustments (ask the user for that file if you don't have it):
- Skip **T10** (no Stripe) and any test already done.
- **T1 (sign-up):** the owner account already exists, so mark it done if the user has signed in. Don't create test accounts.
- If invoice emails are still being refused (Part B), **don't send more invoice or reminder emails** in T5 and T9. Mark the "email arrives" checks as **Blocked – waiting on ImprovMX**, and test everything else in them: creating the invoice, status, the Emails panel, the PDF download, the public link (open it in an Incognito window → status becomes **Viewed**), and payments.
- **T13 (forgot password)** sends one account email. It goes through the same ImprovMX route, but these are short text emails like the test email, which was delivered, so run it.

## Report

- **Part A:** the app's message, the ImprovMX status and score, and whether it arrived.
- **Part B**, if done: the B1 result (with or without the PDF); whether the support message was sent, when, and any ticket number; and whether the stopgap was used.
- The T1–T14 results, with any marked **Blocked – waiting on ImprovMX**.
- Confirmation that no DNS record or ImprovMX setting was changed.
