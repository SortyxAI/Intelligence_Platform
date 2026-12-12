import { createClient } from "@/lib/supabase/server";
import { requireCustomerScope, scopedIds } from "@/lib/portal/customer-scope";
import { CustomerAlertsView } from "@/components/portal/customer-alerts-view";
import { ALERT_SELECT, ALERT_LIMIT, type AlertRow } from "@/lib/portal/alerts";

export const dynamic = "force-dynamic";

export default async function PortalAlertsPage() {
  const { binIds } = await requireCustomerScope();
  const supabase = await createClient();

  const { data } = await supabase
    .from("alerts")
    .select(ALERT_SELECT)
    .in("bin_id", scopedIds(binIds))
    .order("created_at", { ascending: false })
    .limit(ALERT_LIMIT);

  return <CustomerAlertsView binIds={binIds} initialAlerts={(data as unknown as AlertRow[]) ?? []} />;
}
