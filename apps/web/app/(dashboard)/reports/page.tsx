import { createClient } from "@/lib/supabase/server";
import { CustomerReports } from "@/components/portal/customer-reports";

export const dynamic = "force-dynamic";

/** Admin reports — same view as the portal; /api/reports/export scopes admins to their organisation. */
export default async function ReportsPage() {
  const supabase = await createClient();
  const [{ count }, { data: customers }] = await Promise.all([
    supabase.from("bins").select("id", { count: "exact", head: true }),
    supabase.from("customers").select("id, name").order("name"),
  ]);
  return (
    <CustomerReports
      scope="org"
      binCount={count ?? 0}
      customerName={null}
      customers={customers ?? []}
    />
  );
}
