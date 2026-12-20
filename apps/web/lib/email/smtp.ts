import { createHash } from "node:crypto";
import nodemailer, { type Transporter } from "nodemailer";

/**
 * SMTP configuration, from environment variables (set them in Vercel →
 * Project → Settings → Environment Variables). Defaults target Hostinger.
 *
 *   SMTP_HOST         smtp.hostinger.com
 *   SMTP_PORT         465  (SSL/TLS)  — or 587 (STARTTLS)
 *   SMTP_USER         alerts@sortyx.com   (the full mailbox address)
 *   SMTP_PASS         the mailbox password
 *   ALERT_FROM_EMAIL  "Sortyx Alerts <alerts@sortyx.com>"
 *   ALERT_REPLY_TO    optional, e.g. support@sortyx.com
 */
export type SmtpConfig = {
  host: string;
  port: number;
  secure: boolean;
  user: string;
  pass: string;
  from: string;
  replyTo?: string;
};

export const DEFAULT_FROM = "Sortyx Alerts <alerts@sortyx.com>";

export function smtpConfig(): { config: SmtpConfig | null; missing: string[] } {
  const host = process.env.SMTP_HOST?.trim() || "smtp.hostinger.com";
  const port = Number(process.env.SMTP_PORT ?? 465) || 465;
  const user = process.env.SMTP_USER?.trim() ?? "";
  const pass = process.env.SMTP_PASS ?? "";
  const missing = [!user && "SMTP_USER", !pass && "SMTP_PASS"].filter(Boolean) as string[];
  if (missing.length) return { config: null, missing };
  return {
    config: {
      host,
      port,
      // 465 = implicit TLS; 587 = STARTTLS (upgraded by nodemailer).
      secure: process.env.SMTP_SECURE ? process.env.SMTP_SECURE === "true" : port === 465,
      user,
      pass,
      from: process.env.ALERT_FROM_EMAIL?.trim() || DEFAULT_FROM,
      replyTo: process.env.ALERT_REPLY_TO?.trim() || undefined,
    },
    missing: [],
  };
}

/** Public, non-secret view of the configuration (for the admin settings card). */
export function smtpStatus() {
  const { config, missing } = smtpConfig();
  return {
    configured: !!config,
    missing,
    host: process.env.SMTP_HOST?.trim() || "smtp.hostinger.com",
    port: Number(process.env.SMTP_PORT ?? 465) || 465,
    from: process.env.ALERT_FROM_EMAIL?.trim() || DEFAULT_FROM,
    webhookSecretSet: !!process.env.ALERT_WEBHOOK_SECRET,
    appUrlSet: !!appUrl(),
  };
}

let cached: { key: string; transporter: Transporter } | null = null;

export function getTransporter(config: SmtpConfig): Transporter {
  // Includes a hash of the password so a rotated password takes effect immediately.
  const key = `${config.host}:${config.port}:${config.secure}:${config.user}:${createHash("sha256").update(config.pass).digest("hex")}`;
  if (cached?.key === key) return cached.transporter;
  const transporter = nodemailer.createTransport({
    host: config.host,
    port: config.port,
    secure: config.secure,
    requireTLS: !config.secure,
    auth: { user: config.user, pass: config.pass },
    // Serverless: keep each send short-lived and bounded.
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
    tls: { minVersion: "TLSv1.2", servername: config.host },
  });
  cached = { key, transporter };
  return transporter;
}

export type OutgoingEmail = { to: string; subject: string; html: string; text: string };

export async function sendEmail(mail: OutgoingEmail) {
  const { config, missing } = smtpConfig();
  if (!config) throw new Error(`SMTP is not configured (missing ${missing.join(", ")})`);
  return getTransporter(config).sendMail({
    from: config.from,
    replyTo: config.replyTo,
    to: mail.to,
    subject: mail.subject,
    html: mail.html,
    text: mail.text,
    headers: { "X-Entity-Ref-ID": `sortyx-${Date.now()}` },
  });
}

/** Absolute base URL of the deployed app, used for links and the logo in emails. */
export function appUrl(): string {
  const explicit = process.env.APP_URL?.trim() || process.env.NEXT_PUBLIC_APP_URL?.trim();
  if (explicit) return explicit.replace(/\/+$/, "");
  // Vercel sets these automatically.
  const vercel = process.env.VERCEL_PROJECT_PRODUCTION_URL || process.env.VERCEL_URL;
  return vercel ? `https://${vercel}` : "";
}
