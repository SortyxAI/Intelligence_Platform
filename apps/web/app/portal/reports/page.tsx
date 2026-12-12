import { createClient } from "@/lib/supabase/server";
import { requireCustomerScope } from "@/lib/portal/customer-scope";
import { CustomerReports } from "@/components/portal/customer-reports";

export const dynamic = "force-dynamic";

export default async function PortalReportsPage() {
  const { customerId, binIds } = await requireCustomerScope();
  let customerName: string | null = null;
  if (customerId) {
    const supabase = await createClient();
    const { data } = await supabase.from("customers").select("name").eq("id", customerId).maybeSingle();
    customerName = data?.name ?? null;
  }
  return <CustomerReports binCount={binIds.length} customerName={customerName} />;
}
