# Bin-full email alerts (Hostinger SMTP · alerts@sortyx.com)

When a bin's fill level reaches the alert level (default **90%**), the customer
assigned to that bin receives a branded HTML email from **alerts@sortyx.com**.

```
bridge writes bins.latest_fill_level
        │
        ▼
Postgres trigger bins_full_email_check  (migration 020)
  • fill ≥ threshold, customer assigned, not yet emailed this cycle
  • calls the app once via pg_net (secret from Supabase Vault)
        │  POST /api/notifications/bin-full   Authorization: Bearer <secret>
        ▼
Next.js route on Vercel (Node runtime)
  • re-checks everything, claims the bin (no double sends)
  • renders the email, sends through smtp.hostinger.com:465
  • logs to notification_log + activity_log
```

**Who receives it:** the customer's contact email (Admin → Customers) plus every
portal user of that customer whose *Email* notification toggle is on.
Each address gets its own email.

**How often:** once per fill cycle. The alert re-arms automatically when the bin drops
below *threshold − 20* (70% by default), i.e. after it has been emptied.
If sending fails, it retries at most every 15 minutes while the bin stays full.

**Where to manage it:** Admin → Settings → *Bin-full email alerts*: on/off,
threshold (50–100%), a setup checklist, **Send test**, **Preview**, and the recent
delivery log.

---

## 1. Hostinger: create the mailbox

1. hPanel → **Emails** → choose `sortyx.com` → **Create email account** →
   `alerts@sortyx.com` with a strong password. (Needs a Hostinger email plan on the
   domain; *Hostinger Business Email* / *Titan* plans have different hosts — see the table.)
2. Note the SMTP settings (hPanel → Emails → *Configuration settings*):

   | Setting | Hostinger Email | Titan (if your plan shows Titan) |
   |---|---|---|
   | Host | `smtp.hostinger.com` | `smtp.titan.email` |
   | Port | `465` (SSL/TLS) — or `587` (STARTTLS) | `465` / `587` |
   | Username | `alerts@sortyx.com` (full address) | same |
   | Password | the mailbox password | same |

3. Check your plan's **daily sending limit** in hPanel. A few alert emails per bin
   per day is far below it, but very large fleets may need a higher plan.

## 2. DNS for deliverability (so alerts don't land in spam)

In hPanel → **Domains → DNS / Nameservers** (or wherever `sortyx.com` DNS lives):

| Record | Name | Value |
|---|---|---|
| SPF (TXT) | `@` | `v=spf1 include:_spf.mail.hostinger.com ~all` — merge into an existing SPF record rather than adding a second one |
| DKIM (CNAME/TXT) | as shown in hPanel → Emails → *DNS records* / *Authentication* | copy exactly from hPanel |
| DMARC (TXT) | `_dmarc` | `v=DMARC1; p=none; rua=mailto:dmarc@sortyx.com` (tighten to `quarantine` once reports look clean) |
| MX | `@` | Hostinger's MX records (already present if the mailbox works) |

Hostinger's hPanel shows a ✓ next to SPF/DKIM when they're correct. Allow up to
a few hours for DNS to propagate. Use <https://www.mail-tester.com> with the
**Send test** button to check the score.

## 3. Vercel (Hobby/free tier is fine)

Project → **Settings → Environment Variables** → add for **Production** (and
Preview if you test there):

| Name | Value | Notes |
|---|---|---|
| `SMTP_HOST` | `smtp.hostinger.com` | |
| `SMTP_PORT` | `465` | use `587` if 465 is blocked for you |
| `SMTP_USER` | `alerts@sortyx.com` | |
| `SMTP_PASS` | *mailbox password* | mark **Sensitive** |
| `ALERT_FROM_EMAIL` | `Sortyx Alerts <alerts@sortyx.com>` | must be the same mailbox as `SMTP_USER` |
| `ALERT_WEBHOOK_SECRET` | output of `openssl rand -hex 32` | mark **Sensitive**; same value goes into Supabase Vault |
| `APP_URL` | `https://<your-domain-or-app>.vercel.app` | links + logo in the email |
| `ALERT_TIMEZONE` | `Asia/Kolkata` | optional; any IANA zone (e.g. `Asia/Thimphu`) |
| `ALERT_REPLY_TO` | `support@sortyx.com` | optional |

Then **redeploy** (env changes apply to new deployments only).

Free-tier notes:
- Outbound SMTP over TLS on ports 465/587 works from Vercel Functions (use these, never port 25).
- The send route runs on the Node runtime with `maxDuration = 30` s — within Hobby limits.
- No Vercel Cron is needed (Hobby cron only runs daily); alerts are pushed in real time by the database trigger.
- One function invocation per alert — negligible against Hobby's monthly allowance.

## 4. Supabase

1. Run `supabase/migrations/020_bin_full_email_alerts.sql` (SQL editor or `supabase db push`).
   It enables `pg_net`, adds the settings/state columns, the `notification_log` table and the trigger.
2. Store the webhook URL and secret in **Vault** (SQL editor):

   ```sql
   select vault.create_secret('https://<your-app>.vercel.app/api/notifications/bin-full', 'bin_alert_webhook_url');
   select vault.create_secret('<same value as ALERT_WEBHOOK_SECRET>', 'bin_alert_webhook_secret');
   ```

   To change one later: `select vault.update_secret(id, '<new value>') from vault.secrets where name = 'bin_alert_webhook_url';`

   Until both secrets exist the trigger does nothing (telemetry is never affected).

## 5. Verify

1. Admin → **Settings** → *Bin-full email alerts*: all four checklist items green.
2. **Send test** → you receive a "[TEST]" email from alerts@sortyx.com.
3. **Preview the alert email** opens the real template with your fullest bin.
4. End-to-end: make sure a test bin is assigned to a customer with an email, then
   let it report ≥ 90% (or temporarily lower the threshold). The email arrives within
   seconds and appears under *Recent emails*.

Debugging: `select * from net._http_response order by created desc limit 5;` shows
what the trigger's calls returned (401 = secret mismatch, 503 = `ALERT_WEBHOOK_SECRET`
missing in Vercel, 502 = SMTP error — message is in `notification_log.error`).

## Existing Resend emails from the MQTT bridge

The bridge (`services/mqtt-bridge`) still has an older path that emails admins and
the customer through **Resend** at 85% if `RESEND_API_KEY` is set. To avoid duplicate
emails, leave `RESEND_API_KEY` unset on the bridge (the bridge's in-app alerts,
Telegram and WhatsApp are unaffected).
