import { createClient } from "@/lib/supabase/server";
import { requireCustomerScope, scopedIds } from "@/lib/portal/customer-scope";
import { parseView } from "@/lib/portal/bin-status";
import { EXPECTED_COMPARTMENT_LABELS } from "@/lib/impact/compartment-impact";
import { CustomerBinsView, type Compartment } from "@/components/portal/customer-bins-view";

export const dynamic = "force-dynamic";

export default async function PortalBinsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { customerId, binIds } = await requireCustomerScope();
  const supabase = await createClient();
  const sp = await searchParams;

  const [binsRes, compartmentsRes] = await Promise.all([
    customerId
      ? supabase
          .from("bins")
          .select("id, device_id, status, latest_fill_level, latest_battery, location_name, bin_type, last_seen_at")
          .eq("customer_id", customerId)
          .order("device_id")
      : Promise.resolve({ data: [] as never[] }),
    // Scoped explicitly to the customer's own bins — never the whole table.
    supabase
      .from("bin_compartments")
      .select("bin_id, label, current_fill_level, compartment_index, current_weight_kg, waste_count, classification")
      .in("bin_id", scopedIds(binIds)),
  ]);

  const compartmentsByBin: Record<string, Compartment[]> = {};
  for (const c of compartmentsRes.data ?? []) {
    (compartmentsByBin[c.bin_id] ??= []).push({
      label: c.label,
      compartment_index: c.compartment_index,
      current_fill_level: Number(c.current_fill_level) || 0,
      current_weight_kg: Number(c.current_weight_kg) || 0,
      waste_count: c.waste_count ?? 0,
      classification: (c.classification as Record<string, unknown> | null) ?? null,
    });
  }

  return (
    <CustomerBinsView
      binIds={binIds}
      bins={binsRes.data ?? []}
      compartmentsByBin={compartmentsByBin}
      expectedLabels={EXPECTED_COMPARTMENT_LABELS}
      initialView={parseView(sp.view)}
    />
  );
}
