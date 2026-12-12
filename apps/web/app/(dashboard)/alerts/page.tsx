import { createClient } from "@/lib/supabase/server";
import { CustomerAlertsView } from "@/components/portal/customer-alerts-view";
import { ALERT_SELECT, ALERT_LIMIT, type AlertRow } from "@/lib/portal/alerts";

export const dynamic = "force-dynamic";

/** Admin Alert Center — the same view as the customer portal, organisation-wide (RLS-bounded). */
export default async function AlertsPage() {
  const supabase = await createClient();
  const { data } = await supabase
    .from("alerts")
    .select(ALERT_SELECT)
    .order("created_at", { ascending: false })
    .limit(ALERT_LIMIT);

  return <CustomerAlertsView scope="org" binIds={[]} initialAlerts={(data as unknown as AlertRow[]) ?? []} />;
}
