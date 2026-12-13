import { createClient } from "@/lib/supabase/server";
import { requireCustomerScope } from "@/lib/portal/customer-scope";
import { CustomerReports } from "@/components/portal/customer-reports";

export const dynamic = "force-dynamic";

export default async function PortalReportsPage() {
  const { customerId, binIds } = await requireCustomerScope();
  const supabase = await createClient();
  let customerName: string | null = null;
  if (customerId) {
    const { data } = await supabase.from("customers").select("name").eq("id", customerId).maybeSingle();
    customerName = data?.name ?? null;
  }
  const { data: bins } = binIds.length
    ? await supabase.from("bins").select("id, device_id, location_name, customer_id").in("id", binIds).order("device_id")
    : { data: [] };
  return (
    <CustomerReports
      binCount={binIds.length}
      customerName={customerName}
      bins={(bins ?? []).map((b) => ({
        id: b.id,
        deviceId: b.device_id,
        location: b.location_name,
        customerId: b.customer_id,
      }))}
    />
  );
}
