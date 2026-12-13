import { createClient } from "@/lib/supabase/server";
import { CustomerReports } from "@/components/portal/customer-reports";

export const dynamic = "force-dynamic";

/** Admin reports — same view as the portal; /api/reports/export scopes admins to their organisation. */
export default async function ReportsPage() {
  const supabase = await createClient();
  const [{ count }, { data: customers }, { data: bins }] = await Promise.all([
    supabase.from("bins").select("id", { count: "exact", head: true }),
    supabase.from("customers").select("id, name").order("name"),
    supabase.from("bins").select("id, device_id, location_name, customer_id").order("device_id"),
  ]);
  return (
    <CustomerReports
      scope="org"
      binCount={count ?? 0}
      customerName={null}
      customers={customers ?? []}
      bins={(bins ?? []).map((b) => ({
        id: b.id,
        deviceId: b.device_id,
        location: b.location_name,
        customerId: b.customer_id,
      }))}
    />
  );
}
