import { NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { getProfile } from "@/lib/auth/get-profile";
import { buildSampleAlert } from "@/lib/email/bin-full-alert";
import { sendEmail, smtpConfig } from "@/lib/email/smtp";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

const EMAIL_RE = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;

/** Send a sample "bin full" email to the signed-in admin (or a given address) to verify SMTP. */
export async function POST(request: NextRequest) {
  const profile = await getProfile();
  if (!profile) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (profile.role !== "admin" || !profile.organization_id) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const { config, missing } = smtpConfig();
  if (!config) {
    return NextResponse.json({ error: `SMTP is not configured. Missing: ${missing.join(", ")}` }, { status: 503 });
  }

  const body = (await request.json().catch(() => ({}))) as { to?: string };
  const to = (body.to ?? profile.email ?? "").trim();
  if (!EMAIL_RE.test(to)) return NextResponse.json({ error: "Enter a valid email address." }, { status: 400 });

  const service = await createServiceClient();
  const mail = await buildSampleAlert(service, profile.organization_id, { recipientName: profile.full_name, test: true });

  try {
    const info = await sendEmail({ to, ...mail });
    await service.from("notification_log").insert({
      organization_id: profile.organization_id,
      channel: "email",
      kind: "test",
      recipients: [to],
      status: "sent",
    });
    return NextResponse.json({ success: true, to, messageId: info.messageId });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await service.from("notification_log").insert({
      organization_id: profile.organization_id,
      channel: "email",
      kind: "test",
      recipients: [to],
      status: "failed",
      error: message,
    });
    // Common Hostinger issues, explained.
    const hint = /auth|535|credentials/i.test(message)
      ? " Check SMTP_USER is the full mailbox address and SMTP_PASS is that mailbox's password."
      : /timeout|ECONN|ETIMEDOUT|ENOTFOUND/i.test(message)
        ? " Check SMTP_HOST (smtp.hostinger.com) and SMTP_PORT (465, or 587)."
        : "";
    return NextResponse.json({ error: `Send failed: ${message}.${hint}` }, { status: 502 });
  }
}
