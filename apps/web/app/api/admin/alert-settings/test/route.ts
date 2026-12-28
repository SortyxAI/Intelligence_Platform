import { NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { getProfile } from "@/lib/auth/get-profile";
import { buildSampleAlert, customerEmailRecipients } from "@/lib/email/bin-full-alert";
import { sendEmail, smtpConfig } from "@/lib/email/smtp";
import { ALERT_LEVELS, EMAIL_RE, type AlertLevel } from "@/lib/alerts/levels";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

/**
 * Admin: send a sample alert email to verify SMTP.
 * Body: { to?: string, customer_id?: string, level?: AlertLevel }
 *  - with `to`: send to that one address
 *  - with only `customer_id`: send to every enabled email on that customer's list
 */
export async function POST(request: NextRequest) {
  const profile = await getProfile();
  if (!profile) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (profile.role !== "admin" || !profile.organization_id) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const { config, missing } = smtpConfig();
  if (!config) return NextResponse.json({ error: `SMTP is not configured. Missing: ${missing.join(", ")}` }, { status: 503 });

  const body = (await request.json().catch(() => ({}))) as { to?: string; customer_id?: string; level?: string };
  const level: AlertLevel = (ALERT_LEVELS as readonly string[]).includes(body.level ?? "") ? (body.level as AlertLevel) : "critical";
  const service = await createServiceClient();

  let customerId: string | null = null;
  if (body.customer_id) {
    const { data: c } = await service.from("customers").select("id, organization_id").eq("id", body.customer_id).maybeSingle();
    if (!c || c.organization_id !== profile.organization_id) return NextResponse.json({ error: "Customer not found" }, { status: 404 });
    customerId = c.id;
  }

  let targets: string[];
  if (body.to !== undefined && body.to !== "") {
    const to = body.to.trim();
    if (!EMAIL_RE.test(to)) return NextResponse.json({ error: "Enter a valid email address." }, { status: 400 });
    targets = [to];
  } else if (customerId) {
    targets = (await customerEmailRecipients(service, customerId)).map((r) => r.email);
    if (!targets.length) return NextResponse.json({ error: "This customer has no enabled email recipients." }, { status: 400 });
  } else {
    if (!profile.email || !EMAIL_RE.test(profile.email)) return NextResponse.json({ error: "Enter a valid email address." }, { status: 400 });
    targets = [profile.email];
  }

  const mail = await buildSampleAlert(service, profile.organization_id, { customerId, level, recipientName: null, test: true });
  const sent: string[] = [];
  const failed: string[] = [];
  let lastError = "";
  for (const to of targets) {
    try {
      await sendEmail({ to, ...mail });
      sent.push(to);
    } catch (err) {
      failed.push(to);
      lastError = err instanceof Error ? err.message : String(err);
    }
  }

  await service.from("notification_log").insert({
    organization_id: profile.organization_id,
    customer_id: customerId,
    channel: "email",
    kind: "test",
    alert_level: level,
    recipients: sent.length ? sent : failed,
    status: sent.length === 0 ? "failed" : failed.length ? "partial" : "sent",
    error: lastError || null,
  });

  if (sent.length === 0) {
    const hint = /auth|535|credentials/i.test(lastError)
      ? " Check SMTP_USER is the full mailbox address and SMTP_PASS is that mailbox's password."
      : /timeout|ECONN|ETIMEDOUT|ENOTFOUND/i.test(lastError)
        ? " Check SMTP_HOST (smtp.hostinger.com) and SMTP_PORT (465, or 587)."
        : "";
    return NextResponse.json({ error: `Send failed: ${lastError}.${hint}` }, { status: 502 });
  }
  return NextResponse.json({ success: true, sent, failed });
}
