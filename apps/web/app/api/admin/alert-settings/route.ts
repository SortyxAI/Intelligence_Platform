import { NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { getProfile } from "@/lib/auth/get-profile";
import { smtpStatus } from "@/lib/email/smtp";
import { DEFAULT_FULL_ALERT_THRESHOLD } from "@/lib/email/bin-full-alert";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function requireAdmin() {
  const profile = await getProfile();
  if (!profile) return { error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  if (profile.role !== "admin" || !profile.organization_id) {
    return { error: NextResponse.json({ error: "Forbidden" }, { status: 403 }) };
  }
  return { profile, orgId: profile.organization_id };
}

/** Current alert settings, SMTP status (no secrets) and recent deliveries. */
export async function GET() {
  const auth = await requireAdmin();
  if ("error" in auth) return auth.error;
  const service = await createServiceClient();

  const [{ data: org, error: orgError }, { data: recent }] = await Promise.all([
    service
      .from("organizations")
      .select("full_alert_threshold, full_alert_email_enabled")
      .eq("id", auth.orgId)
      .maybeSingle(),
    service
      .from("notification_log")
      .select("id, kind, status, recipients, fill_level, error, created_at, bins(device_id)")
      .eq("organization_id", auth.orgId)
      .order("created_at", { ascending: false })
      .limit(8),
  ]);

  return NextResponse.json({
    // If migration 020 hasn't been applied yet, say so instead of failing.
    migrationApplied: !orgError,
    threshold: Number(org?.full_alert_threshold ?? DEFAULT_FULL_ALERT_THRESHOLD),
    enabled: org?.full_alert_email_enabled ?? true,
    smtp: smtpStatus(),
    recent: recent ?? [],
  });
}

export async function PATCH(request: NextRequest) {
  const auth = await requireAdmin();
  if ("error" in auth) return auth.error;

  let body: { threshold?: unknown; enabled?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const update: Record<string, unknown> = {};
  if (body.threshold !== undefined) {
    const t = Number(body.threshold);
    if (!Number.isFinite(t) || t < 50 || t > 100) {
      return NextResponse.json({ error: "Threshold must be between 50 and 100." }, { status: 400 });
    }
    update.full_alert_threshold = Math.round(t);
  }
  if (body.enabled !== undefined) {
    if (typeof body.enabled !== "boolean") return NextResponse.json({ error: "enabled must be true or false" }, { status: 400 });
    update.full_alert_email_enabled = body.enabled;
  }
  if (Object.keys(update).length === 0) return NextResponse.json({ error: "Nothing to update" }, { status: 400 });

  const service = await createServiceClient();
  const { error } = await service.from("organizations").update(update).eq("id", auth.orgId);
  if (error) return NextResponse.json({ error: error.message }, { status: 400 });

  await service.from("activity_log").insert({
    organization_id: auth.orgId,
    user_id: auth.profile.id,
    action: "alert_settings_updated",
    details: update,
  });
  return NextResponse.json({ success: true, ...update });
}

