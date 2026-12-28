import type { SupabaseClient } from "@supabase/supabase-js";
import { renderBinFullEmail, type BinFullEmailData } from "./bin-full-email";
import { appUrl, sendEmail } from "./smtp";
import { effectiveLabel } from "@/lib/impact/compartment-impact";
import {
  ALERT_LEVELS,
  ALERT_LEVEL_RANK,
  EMAIL_RE,
  levelForFill,
  settingsFromRow,
  type AlertLevel,
  type AlertSettings,
} from "@/lib/alerts/levels";

/** Kept for older callers: the default critical level. */
export const DEFAULT_FULL_ALERT_THRESHOLD = 90;

type Service = SupabaseClient;

export type AlertResult =
  | { status: "sent" | "partial"; level: AlertLevel; recipients: string[]; failed: string[] }
  | { status: "skipped"; reason: string }
  | { status: "failed"; level: AlertLevel; error: string; recipients: string[] };

export async function loadCustomerAlertSettings(service: Service, customerId: string): Promise<AlertSettings> {
  const { data } = await service.from("customer_alert_settings").select("*").eq("customer_id", customerId).maybeSingle();
  return settingsFromRow(data);
}

/** Enabled email recipients for a customer (de-duplicated, valid addresses only). */
export async function customerEmailRecipients(service: Service, customerId: string): Promise<{ email: string; name: string | null }[]> {
  const { data } = await service
    .from("customer_alert_recipients")
    .select("address, label, enabled")
    .eq("customer_id", customerId)
    .eq("channel", "email")
    .eq("enabled", true)
    .order("created_at");
  const seen = new Set<string>();
  const out: { email: string; name: string | null }[] = [];
  for (const r of data ?? []) {
    const email = String(r.address ?? "").trim();
    const key = email.toLowerCase();
    if (!EMAIL_RE.test(email) || seen.has(key)) continue;
    seen.add(key);
    // A label like "Primary contact" isn't a name; only greet real names.
    const name = r.label && !/contact|team|desk|office|ops|facilit/i.test(r.label) ? r.label : null;
    out.push({ email, name });
  }
  return out;
}

async function loadBin(service: Service, binId: string) {
  const { data: bin } = await service
    .from("bins")
    .select(
      "id, organization_id, customer_id, device_id, location_name, latitude, longitude, bin_type, latest_fill_level, latest_battery, last_seen_at, alert_level_notified"
    )
    .eq("id", binId)
    .maybeSingle();
  if (!bin) return null;

  const [{ data: org }, { data: customer }, { data: comps }] = await Promise.all([
    service.from("organizations").select("id, name, full_alert_email_enabled").eq("id", bin.organization_id).maybeSingle(),
    bin.customer_id
      ? service.from("customers").select("id, name, email").eq("id", bin.customer_id).maybeSingle()
      : Promise.resolve({ data: null }),
    service
      .from("bin_compartments")
      .select("compartment_index, label, current_fill_level, current_weight_kg, classification")
      .eq("bin_id", bin.id)
      .order("compartment_index"),
  ]);
  return { bin, org, customer, comps: comps ?? [] };
}

type Loaded = NonNullable<Awaited<ReturnType<typeof loadBin>>>;

function emailData(loaded: Loaded, level: AlertLevel, threshold: number, recipientName: string | null, test = false): BinFullEmailData {
  const { bin, org, customer, comps } = loaded;
  return {
    appUrl: appUrl(),
    organizationName: org?.name ?? "Sortyx",
    customerName: customer?.name ?? "Unassigned",
    recipientName,
    level,
    threshold,
    timeZone: process.env.ALERT_TIMEZONE || "Asia/Kolkata",
    test,
    bin: {
      id: bin.id,
      deviceId: bin.device_id,
      locationName: bin.location_name,
      latitude: bin.latitude,
      longitude: bin.longitude,
      binType: bin.bin_type,
      fill: Number(bin.latest_fill_level ?? 0),
      battery: bin.latest_battery != null ? Number(bin.latest_battery) : null,
      lastSeenAt: bin.last_seen_at,
    },
    compartments: comps.map((c) => ({
      label: effectiveLabel(bin.bin_type, c),
      fill: Number(c.current_fill_level ?? 0),
      weightKg: Number(c.current_weight_kg ?? 0),
    })),
  };
}

async function log(service: Service, row: Record<string, unknown>) {
  await service.from("notification_log").insert({ channel: "email", ...row });
}

/**
 * Send the fill-level alert email for one bin: the highest enabled level the bin
 * has reached, if it is above the level already notified this fill cycle.
 * Claims the level on the bin before sending (no double sends); releases the
 * claim if every send fails so the trigger retries.
 */
export async function sendBinFullAlert(service: Service, binId: string): Promise<AlertResult> {
  const loaded = await loadBin(service, binId);
  if (!loaded) return { status: "skipped", reason: "bin not found" };
  const { bin, org, customer } = loaded;

  if (org && org.full_alert_email_enabled === false) return { status: "skipped", reason: "email alerts disabled for the organisation" };
  if (!customer) return { status: "skipped", reason: "bin has no customer" };

  const settings = await loadCustomerAlertSettings(service, customer.id);
  if (!settings.channels.email) return { status: "skipped", reason: "email alerts disabled for this customer" };

  const fill = Number(bin.latest_fill_level ?? 0);
  const level = levelForFill(settings.levels, fill);
  if (!level) return { status: "skipped", reason: `fill ${fill}% below every enabled level` };

  const previous = (bin.alert_level_notified ?? null) as AlertLevel | null;
  if (previous && ALERT_LEVEL_RANK[previous] >= ALERT_LEVEL_RANK[level]) {
    return { status: "skipped", reason: `${previous} already notified this fill cycle` };
  }

  const threshold = settings.levels[level].threshold;
  const recipients = await customerEmailRecipients(service, customer.id);
  if (recipients.length === 0) {
    await log(service, { organization_id: bin.organization_id, customer_id: customer.id, bin_id: bin.id, kind: "bin_full", alert_level: level, recipients: [], status: "skipped", fill_level: fill, error: "no email recipients configured" });
    return { status: "skipped", reason: "customer has no email recipients" };
  }

  // Claim — only one caller wins, and only if this level is above what was notified.
  const lower = ALERT_LEVELS.filter((l) => ALERT_LEVEL_RANK[l] < ALERT_LEVEL_RANK[level]);
  const { data: claimed } = await service
    .from("bins")
    .update({ alert_level_notified: level, full_alert_sent_at: new Date().toISOString() })
    .eq("id", bin.id)
    .or(`alert_level_notified.is.null${lower.length ? `,alert_level_notified.in.(${lower.join(",")})` : ""}`)
    .select("id");
  if (!claimed?.length) return { status: "skipped", reason: "already notified this fill cycle" };

  const sent: string[] = [];
  const failed: string[] = [];
  let lastError = "";
  for (const r of recipients) {
    const mail = renderBinFullEmail(emailData(loaded, level, threshold, r.name));
    try {
      await sendEmail({ to: r.email, ...mail });
      sent.push(r.email);
    } catch (err) {
      failed.push(r.email);
      lastError = err instanceof Error ? err.message : String(err);
    }
  }

  const base = { organization_id: bin.organization_id, customer_id: customer.id, bin_id: bin.id, kind: "bin_full", alert_level: level, fill_level: fill };
  if (sent.length === 0) {
    // Release the claim (back to the previous level) so the trigger retries.
    await service
      .from("bins")
      .update({ alert_level_notified: previous, full_alert_sent_at: previous ? undefined : null })
      .eq("id", bin.id)
      .eq("alert_level_notified", level);
    await log(service, { ...base, recipients: failed, status: "failed", error: lastError });
    return { status: "failed", level, error: lastError, recipients: failed };
  }

  const status = failed.length ? "partial" : "sent";
  await log(service, { ...base, recipients: sent, status, error: failed.length ? `failed: ${failed.join(", ")} — ${lastError}` : null });
  await service.from("activity_log").insert({
    organization_id: bin.organization_id,
    bin_id: bin.id,
    action: "full_alert_emailed",
    details: { device_id: bin.device_id, fill, level, threshold, recipients: sent.length },
  });
  return { status, level, recipients: sent, failed };
}

/**
 * Render the alert email (without sending) for previews and test sends:
 * the customer's fullest bin when there is one, otherwise sample data.
 */
export async function buildSampleAlert(
  service: Service,
  organizationId: string,
  opts: { customerId?: string | null; level?: AlertLevel; recipientName?: string | null; test?: boolean } = {}
) {
  const settings = opts.customerId ? await loadCustomerAlertSettings(service, opts.customerId) : null;
  const level: AlertLevel = opts.level ?? "critical";
  const threshold = settings?.levels[level].threshold ?? DEFAULT_FULL_ALERT_THRESHOLD;

  let query = service
    .from("bins")
    .select("id")
    .eq("organization_id", organizationId)
    .not("customer_id", "is", null)
    .order("latest_fill_level", { ascending: false, nullsFirst: false })
    .limit(1);
  if (opts.customerId) query = query.eq("customer_id", opts.customerId);
  const { data: real } = await query.maybeSingle();
  const loaded = real ? await loadBin(service, real.id) : null;

  if (loaded) {
    const data = emailData(loaded, level, threshold, opts.recipientName ?? null, opts.test);
    data.bin.fill = Math.max(data.bin.fill, Math.min(100, threshold + 3));
    if (data.compartments.length && !data.compartments.some((c) => c.fill >= threshold)) {
      data.compartments[0] = { ...data.compartments[0], fill: data.bin.fill };
    }
    return renderBinFullEmail(data);
  }

  const { data: org } = await service.from("organizations").select("name").eq("id", organizationId).maybeSingle();
  const { data: customer } = opts.customerId
    ? await service.from("customers").select("name").eq("id", opts.customerId).maybeSingle()
    : { data: null };
  return renderBinFullEmail({
    appUrl: appUrl(),
    organizationName: org?.name ?? "Sortyx",
    customerName: customer?.name ?? "Sample Customer",
    recipientName: opts.recipientName ?? null,
    level,
    threshold,
    timeZone: process.env.ALERT_TIMEZONE || "Asia/Kolkata",
    test: opts.test,
    bin: {
      id: "00000000-0000-0000-0000-000000000000",
      deviceId: "SRTX-001",
      locationName: "Main Lobby, Ground Floor",
      latitude: 27.4728,
      longitude: 89.639,
      binType: "two",
      fill: Math.min(100, threshold + 3),
      battery: 76,
      lastSeenAt: new Date().toISOString(),
    },
    compartments: [
      { label: "Recyclable", fill: Math.min(100, threshold + 3), weightKg: 6.4 },
      { label: "Non-Recyclable", fill: Math.max(0, threshold - 30), weightKg: 3.1 },
    ],
  });
}
