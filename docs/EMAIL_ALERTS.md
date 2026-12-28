# Bin alert emails (Hostinger SMTP · alerts@sortyx.com)

When a bin's fill level reaches one of its customer's **alert levels**, everyone on
that customer's email recipient list gets a branded HTML email from **alerts@sortyx.com**.

```
bridge writes bins.latest_fill_level
        │
        ▼
Postgres trigger bins_full_email_check  (migrations 020 + 021)
  • looks up the customer's alert levels (customer_alert_settings)
  • fires when the fill reaches an enabled level above the one already emailed
  • calls the app once via pg_net (secret from Supabase Vault)
        │  POST /api/notifications/bin-full   Authorization: Bearer <secret>
        ▼
Next.js route on Vercel (Node runtime)
  • re-checks everything, claims the level (no double sends)
  • renders the email, sends through smtp.hostinger.com:465
  • logs to notification_log + activity_log
```

## Alert levels (per customer)

| Level | Default | On by default |
|---|---|---|
| Critical | 90% | **yes** |
| High | 80% | no |
| Medium | 60% | no |
| Low | 50% | no |

- Each customer has its own levels and on/off toggles. Levels must go up in order:
  low < medium < high < critical, each 1–100%.
- **One email per level per fill cycle.** As a bin fills it can escalate, e.g. medium → high → critical.
  If the fill jumps past several levels, only the highest one reached is sent.
- The alert **re-arms** when the bin drops below the *lowest enabled level − 20*
  (70% with the defaults), i.e. after it has been emptied.
- If every send fails, the level is released and retried at most every 15 minutes.

**Who receives it:** the customer's email recipient list. The list is seeded with the
customer's contact email and the email of every portal user who had email notifications
on. Each address gets its own email; paused recipients are skipped (max 25 per customer).

**Where to manage it:** **Alerts → Manage alerts** (`/alerts/settings` for admins,
with a customer picker; `/portal/alerts/settings` for customer users):
- **Alert levels**: thresholds and on/off toggles.
- **Email**: channel on/off, add/edit/pause/delete recipients, preview, recent deliveries.
  Admins also get the organization-wide master switch, the SMTP checklist and **Send test**.
- **WhatsApp / Telegram**: the personal settings that used to be on the Settings page.
- **SMS**: placeholder for a future release.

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

1. Run the migrations **in order** (SQL editor or `supabase db push`):
   - `020_bin_full_email_alerts.sql`: enables `pg_net` and adds the org switch, bin state
     columns, `notification_log` and the trigger.
   - `021_customer_alert_settings.sql`: adds `customer_alert_settings` and
     `customer_alert_recipients`, seeds every existing customer (critical 90% on, the rest off,
     contact + opted-in user emails), auto-seeds new customers, and replaces the trigger
     with the level-aware version. Safe to run more than once.
2. Store the webhook URL and secret in **Vault** (SQL editor):

   ```sql
   select vault.create_secret('https://<your-app>.vercel.app/api/notifications/bin-full', 'bin_alert_webhook_url');
   select vault.create_secret('<same value as ALERT_WEBHOOK_SECRET>', 'bin_alert_webhook_secret');
   ```

   To change one later: `select vault.update_secret(id, '<new value>') from vault.secrets where name = 'bin_alert_webhook_url';`

   Until both secrets exist the trigger does nothing (telemetry is never affected).

## 5. Verify

1. Admin → **Alerts → Manage alerts** → *Email* → *Delivery*: all checklist items green.
2. **Send test** to your own address → you receive a "[TEST]" email from alerts@sortyx.com.
3. **Preview** opens the real template for the chosen level.
4. End-to-end: pick a test customer, make sure it has a recipient, then let one of its bins
   report above an enabled level (or temporarily enable *Low*). The email arrives within
   seconds and appears under *Recent deliveries*.

Debugging: `select * from net._http_response order by created desc limit 5;` shows
what the trigger's calls returned (401 = secret mismatch, 503 = `ALERT_WEBHOOK_SECRET`
missing in Vercel, 502 = SMTP error — message is in `notification_log.error`).

## Existing Resend emails from the MQTT bridge

The bridge (`services/mqtt-bridge`) still has an older path that emails admins and
the customer through **Resend** at 85% if `RESEND_API_KEY` is set. To avoid duplicate
emails, leave `RESEND_API_KEY` unset on the bridge (the bridge's in-app alerts,
Telegram and WhatsApp are unaffected).
