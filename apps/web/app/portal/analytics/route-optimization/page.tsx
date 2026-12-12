import { createClient } from "@/lib/supabase/server";
import { requireCustomerScope } from "@/lib/portal/customer-scope";
import { PageHeader } from "@/components/portal/portal-ui";
import { RouteOptimizationClient } from "@/components/analytics/route-optimization-client";

export default async function PortalRouteOptimizationPage() {
  const { customerId } = await requireCustomerScope();
  const supabase = await createClient();

  // Strictly the customer's own bins; no assignment → no bins.
  const { data: bins } = customerId
    ? await supabase
        .from("bins")
        .select("id, device_id, latitude, longitude, status, latest_fill_level, location_name")
        .eq("customer_id", customerId)
        .not("latitude", "is", null)
        .not("longitude", "is", null)
    : { data: [] };

  return (
    <div className="space-y-6 animate-fade-in">
      <PageHeader
        eyebrow="Logistics"
        title="Route Optimization"
        description="Plan the most efficient collection route for your bins"
      />
      <RouteOptimizationClient bins={(bins ?? []) as any[]} themed />
    </div>
  );
}
