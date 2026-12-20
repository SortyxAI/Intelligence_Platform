import type { SupabaseClient } from "@supabase/supabase-js";
import { renderBinFullEmail, type BinFullEmailData } from "./bin-full-email";
import { appUrl, sendEmail } from "./smtp";
import { effectiveLabel } from "@/lib/impact/compartment-impact";

export const DEFAULT_FULL_ALERT_THRESHOLD = 90;
const EMAIL_RE = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;

type Service = SupabaseClient;

export type AlertResult =
  | { status: "sent" | "partial"; recipients: string[]; failed: string[] }
  | { status: "skipped"; reason: string }
  | { status: "failed"; error: string; recipients: string[] };

type Recipient = { email: string; name: string | null };

async function loadBin(service: Service, binId: string) {
  const { data: bin } = await service
    .from("bins")
    .select(
      "id, organization_id, customer_id, device_id, location_name, latitude, longitude, bin_type, latest_fill_level, latest_battery, last_seen_at, full_alert_sent_at"
    )
    .eq("id", binId)
    .maybeSingle();
  if (!bin) return null;

  const [{ data: org }, { data: customer }, { data: comps }] = await Promise.all([
    service
      .from("organizations")
      .select("id, name, full_alert_threshold, full_alert_email_enabled")
      .eq("id", bin.organization_id)
      .maybeSingle(),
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

/**
 * Who gets the alert: the customer's contact email plus the customer's portal
 * users who haven't switched email notifications off. De-duplicated.
 */
async function customerRecipients(
  service: Service,
  customer: { id: string; name: string; email: string | null }
): Promise<Recipient[]> {
  const { data: users } = await service
    .from("profiles")
    .select("email, full_name, notify_email")
    .eq("customer_id", customer.id)
    .eq("role", "customer");

  const out = new Map<string, Recipient>();
  const optedOut = new Set(
    (users ?? []).filter((u) => u.notify_email === false && u.email).map((u) => String(u.email).toLowerCase())
  );
  const add = (email: string | null | undefined, name: string | null) => {
    const e = (email ?? "").trim();
    if (!EMAIL_RE.test(e)) return;
    const k = e.toLowerCase();
    if (!out.has(k)) out.set(k, { email: e, name });
  };
  // The contact email is the customer's address of record; respect a portal
  // user's opt-out if it is the same mailbox.
  if (customer.email && !optedOut.has(customer.email.trim().toLowerCase())) add(customer.email, null);
  for (const u of users ?? []) if (u.notify_email !== false) add(u.email, u.full_name ?? null);
  return [...out.values()];
}

function emailData(
  loaded: NonNullable<Awaited<ReturnType<typeof loadBin>>>,
  threshold: number,
  recipientName: string | null,
  test = false
): BinFullEmailData {
  const { bin, org, customer, comps } = loaded;
  return {
    appUrl: appUrl(),
    organizationName: org?.name ?? "Sortyx",
    customerName: customer?.name ?? "Unassigned",
    recipientName,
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

async function log(
  service: Service,
  row: { organization_id: string; bin_id: string | null; kind: string; recipients: string[]; status: string; fill_level?: number | null; error?: string | null }
) {
  await service.from("notification_log").insert({ channel: "email", ...row });
}

/**
 * Send the "bin is full" email for one bin, once per fill cycle.
 * Claims the bin (sets full_alert_sent_at) before sending so concurrent calls
 * can't double-send; releases the claim if every send fails so it retries.
 */
export async function sendBinFullAlert(service: Service, binId: string): Promise<AlertResult> {
  const loaded = await loadBin(service, binId);
  if (!loaded) return { status: "skipped", reason: "bin not found" };
  const { bin, org, customer } = loaded;

  const threshold = Number(org?.full_alert_threshold ?? DEFAULT_FULL_ALERT_THRESHOLD);
  const fill = Number(bin.latest_fill_level ?? 0);

  if (org && org.full_alert_email_enabled === false) return { status: "skipped", reason: "email alerts disabled" };
  if (!customer) return { status: "skipped", reason: "bin has no customer" };
  if (fill < threshold) return { status: "skipped", reason: `fill ${fill}% below ${threshold}%` };
  if (bin.full_alert_sent_at) return { status: "skipped", reason: "already sent this fill cycle" };

  const recipients = await customerRecipients(service, customer);
  if (recipients.length === 0) {
    await log(service, { organization_id: bin.organization_id, bin_id: bin.id, kind: "bin_full", recipients: [], status: "skipped", fill_level: fill, error: "no recipient email" });
    return { status: "skipped", reason: "customer has no email address" };
  }

  // Claim — only one caller wins.
  const { data: claimed } = await service
    .from("bins")
    .update({ full_alert_sent_at: new Date().toISOString() })
    .eq("id", bin.id)
    .is("full_alert_sent_at", null)
    .select("id");
  if (!claimed?.length) return { status: "skipped", reason: "already sent this fill cycle" };

  const sent: string[] = [];
  const failed: string[] = [];
  let lastError = "";
  for (const r of recipients) {
    const mail = renderBinFullEmail(emailData(loaded, threshold, r.name));
    try {
      await sendEmail({ to: r.email, ...mail });
      sent.push(r.email);
    } catch (err) {
      failed.push(r.email);
      lastError = err instanceof Error ? err.message : String(err);
    }
  }

  if (sent.length === 0) {
    // Release the claim so the trigger retries (at most every 15 minutes).
    await service.from("bins").update({ full_alert_sent_at: null }).eq("id", bin.id);
    await log(service, { organization_id: bin.organization_id, bin_id: bin.id, kind: "bin_full", recipients: failed, status: "failed", fill_level: fill, error: lastError });
    return { status: "failed", error: lastError, recipients: failed };
  }

  const status = failed.length ? "partial" : "sent";
  await log(service, {
    organization_id: bin.organization_id,
    bin_id: bin.id,
    kind: "bin_full",
    recipients: sent,
    status,
    fill_level: fill,
    error: failed.length ? `failed: ${failed.join(", ")} — ${lastError}` : null,
  });
  await service.from("activity_log").insert({
    organization_id: bin.organization_id,
    bin_id: bin.id,
    action: "full_alert_emailed",
    details: { device_id: bin.device_id, fill, threshold, recipients: sent.length },
  });
  return { status, recipients: sent, failed };
}

/** Build the alert for a bin (or sample data) without sending — for preview/test. */
export async function buildSampleAlert(
  service: Service,
  organizationId: string,
  opts: { recipientName?: string | null; test?: boolean } = {}
) {
  const { data: org } = await service
    .from("organizations")
    .select("id, name, full_alert_threshold")
    .eq("id", organizationId)
    .maybeSingle();
  const threshold = Number(org?.full_alert_threshold ?? DEFAULT_FULL_ALERT_THRESHOLD);

  // Prefer a real bin from the org (fullest first) so the preview looks real.
  const { data: real } = await service
    .from("bins")
    .select("id")
    .eq("organization_id", organizationId)
    .not("customer_id", "is", null)
    .order("latest_fill_level", { ascending: false, nullsFirst: false })
    .limit(1)
    .maybeSingle();
  const loaded = real ? await loadBin(service, real.id) : null;

  if (loaded) {
    const data = emailData(loaded, threshold, opts.recipientName ?? null, opts.test);
    // Show it as it would look when full.
    data.bin.fill = Math.max(data.bin.fill, Math.min(100, threshold + 4));
    if (data.compartments.length && !data.compartments.some((c) => c.fill >= threshold)) {
      data.compartments[0] = { ...data.compartments[0], fill: data.bin.fill };
    }
    return renderBinFullEmail(data);
  }

  return renderBinFullEmail({
    appUrl: appUrl(),
    organizationName: org?.name ?? "Sortyx",
    customerName: "Sample Customer",
    recipientName: opts.recipientName ?? null,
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
      fill: Math.min(100, threshold + 4),
      battery: 76,
      lastSeenAt: new Date().toISOString(),
    },
    compartments: [
      { label: "Recyclable", fill: Math.min(100, threshold + 4), weightKg: 6.4 },
      { label: "Non-Recyclable", fill: 58, weightKg: 3.1 },
    ],
  });
}
