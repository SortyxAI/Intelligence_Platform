import { NextRequest, NextResponse } from "next/server";
import { resolveAlertScope, ensureSettingsRow } from "@/lib/alerts/scope";
import {
  ALERT_LEVELS,
  CHANNELS,
  settingsFromRow,
  settingsToRow,
  validateLevels,
  type AlertSettings,
  type LevelRules,
} from "@/lib/alerts/levels";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function load(scope: Exclude<Awaited<ReturnType<typeof resolveAlertScope>>, NextResponse>) {
  const { service, customer } = scope;
  await ensureSettingsRow(service, customer);
  const [{ data: row, error }, { data: recipients }, { data: recent }] = await Promise.all([
    service.from("customer_alert_settings").select("*").eq("customer_id", customer.id).maybeSingle(),
    service
      .from("customer_alert_recipients")
      .select("id, channel, address, label, enabled, created_at, updated_at")
      .eq("customer_id", customer.id)
      .order("created_at"),
    service
      .from("notification_log")
      .select("id, kind, status, alert_level, recipients, fill_level, error, created_at, bins(device_id)")
      .eq("customer_id", customer.id)
      .order("created_at", { ascending: false })
      .limit(10),
  ]);
  return {
    migrationApplied: !error,
    customer: { id: customer.id, name: customer.name, email: customer.email },
    settings: settingsFromRow(row),
    recipients: recipients ?? [],
    recent: recent ?? [],
  };
}

/** GET /api/alert-settings?customer_id=… (admins) — customers get their own. */
export async function GET(request: NextRequest) {
  const scope = await resolveAlertScope(request.nextUrl.searchParams.get("customer_id"));
  if (scope instanceof NextResponse) return scope;
  return NextResponse.json(await load(scope));
}

/** PUT — replace the level rules and channel switches. */
export async function PUT(request: NextRequest) {
  let body: { customer_id?: string; levels?: LevelRules; channels?: Partial<AlertSettings["channels"]> };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const scope = await resolveAlertScope(body.customer_id);
  if (scope instanceof NextResponse) return scope;
  const { service, customer, profile } = scope;

  const { data: currentRow } = await service.from("customer_alert_settings").select("*").eq("customer_id", customer.id).maybeSingle();
  const current = settingsFromRow(currentRow);

  const levels = { ...current.levels };
  if (body.levels) {
    for (const l of ALERT_LEVELS) {
      const v = body.levels[l];
      if (!v) continue;
      levels[l] = { threshold: Number(v.threshold), enabled: Boolean(v.enabled) };
    }
  }
  const errors = validateLevels(levels);
  if (Object.keys(errors).length) {
    return NextResponse.json({ error: "Check the alert levels.", fieldErrors: errors }, { status: 400 });
  }

  const channels = { ...current.channels };
  if (body.channels) {
    for (const c of CHANNELS) if (typeof body.channels[c] === "boolean") channels[c] = body.channels[c] as boolean;
  }
  // Only email delivers today; the other channels are stored for later but cannot be switched on yet.
  channels.whatsapp = false;
  channels.sms = false;
  channels.telegram = false;

  const { error } = await service.from("customer_alert_settings").upsert(
    {
      customer_id: customer.id,
      organization_id: customer.organization_id,
      ...settingsToRow({ levels, channels }),
      updated_by: profile.id,
    },
    { onConflict: "customer_id" }
  );
  if (error) return NextResponse.json({ error: error.message }, { status: 400 });

  await service.from("activity_log").insert({
    organization_id: customer.organization_id,
    user_id: profile.id,
    action: "alert_settings_updated",
    details: { customer_id: customer.id, customer: customer.name, levels, email_enabled: channels.email },
  });

  return NextResponse.json(await load(scope));
}
