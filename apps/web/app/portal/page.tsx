import { createClient } from "@/lib/supabase/server";
import { requireCustomerScope, scopedIds } from "@/lib/portal/customer-scope";
import { isFull, isOffline } from "@/lib/portal/bin-status";
import type { ImpactCompartment } from "@/lib/impact/compartment-impact";
import { CustomerDashboard } from "@/components/portal/customer-dashboard";

export const dynamic = "force-dynamic";

const ACTIVITY_LIMIT = 30;

export default async function PortalPage() {
  const { profile, customerId, binIds } = await requireCustomerScope();
  const supabase = await createClient();
  const ids = scopedIds(binIds);

  const [binsRes, alertCountRes, alertsRes, activityRes, compartmentsRes] = await Promise.all([
    customerId
      ? supabase
          .from("bins")
          .select("id, device_id, latitude, longitude, status, latest_fill_level, latest_battery, location_name, bin_type, last_seen_at")
          .eq("customer_id", customerId)
          .order("device_id")
      : Promise.resolve({ data: [] as never[] }),
    supabase
      .from("alerts")
      .select("id", { count: "exact", head: true })
      .in("bin_id", ids)
      .is("resolved_at", null),
    supabase
      .from("alerts")
      .select("id, alert_type, severity, message, created_at, bin_id, bins(device_id)")
      .in("bin_id", ids)
      .is("resolved_at", null)
      .order("created_at", { ascending: false })
      .limit(6),
    supabase
      .from("activity_log")
      .select("id, action, details, created_at, bin_id, bins(device_id)")
      .in("bin_id", ids)
      .order("created_at", { ascending: false })
      .limit(ACTIVITY_LIMIT),
    // Compartments of the customer's own bins only — feeds the all-bins Impact & Recovery total.
    supabase
      .from("bin_compartments")
      .select("bin_id, label, compartment_index, current_weight_kg, classification")
      .in("bin_id", ids),
  ]);

  const bins = binsRes.data ?? [];

  const compartmentsByBin: Record<string, ImpactCompartment[]> = {};
  for (const c of compartmentsRes.data ?? []) {
    (compartmentsByBin[c.bin_id] ??= []).push({
      label: c.label,
      compartment_index: c.compartment_index,
      current_weight_kg: Number(c.current_weight_kg) || 0,
      classification: (c.classification as Record<string, unknown> | null) ?? null,
    });
  }

  return (
    <CustomerDashboard
      profile={profile}
      binIds={binIds}
      bins={bins}
      alerts={alertsRes.data ?? []}
      activity={activityRes.data ?? []}
      alertCount={alertCountRes.count ?? 0}
      fullBins={bins.filter(isFull).length}
      offlineBins={bins.filter(isOffline).length}
      compartmentsByBin={compartmentsByBin}
    />
  );
}
