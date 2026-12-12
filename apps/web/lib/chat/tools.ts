import { createServiceClient } from "@/lib/supabase/server";
import { NO_MATCH } from "@/lib/portal/no-match";

export type ToolResponse = {
  result: unknown;
  summary: string;
};

/**
 * Data boundary for the assistant. The tools use the service-role client (RLS is
 * bypassed), so EVERY query below is filtered by this scope:
 *  - admin    → their organization
 *  - customer → only bins assigned to their customer_id
 */
export type ChatScope =
  | { role: "admin"; organizationId: string }
  | { role: "customer"; customerId: string | null; binIds: string[] };

type Service = Awaited<ReturnType<typeof createServiceClient>>;

const idsOf = (scope: Extract<ChatScope, { role: "customer" }>) =>
  scope.binIds.length > 0 ? scope.binIds : [NO_MATCH];

function binsQuery(supabase: Service, scope: ChatScope, select: string) {
  const q = supabase.from("bins").select(select);
  return scope.role === "admin" ? q.eq("organization_id", scope.organizationId) : q.in("id", idsOf(scope));
}

function alertsQuery(supabase: Service, scope: ChatScope, select: string) {
  const q = supabase.from("alerts").select(select);
  return scope.role === "admin" ? q.eq("organization_id", scope.organizationId) : q.in("bin_id", idsOf(scope));
}

async function findBin(supabase: Service, scope: ChatScope, deviceId: string, select = "id, device_id") {
  const { data } = await binsQuery(supabase, scope, select).ilike("device_id", `%${deviceId}%`).limit(1);
  return (data?.[0] as unknown as Record<string, unknown> | undefined) ?? null;
}

export async function execGetDashboardStats(scope: ChatScope): Promise<ToolResponse> {
  const supabase = await createServiceClient();
  const [binsRes, alertsRes, customersRes] = await Promise.all([
    binsQuery(supabase, scope, "status"),
    alertsQuery(supabase, scope, "severity, resolved_at").is("resolved_at", null),
    scope.role === "admin"
      ? supabase.from("customers").select("id, name").eq("organization_id", scope.organizationId)
      : Promise.resolve({ data: null }),
  ]);
  const bins = (binsRes.data ?? []) as unknown as { status: string }[];
  const activeAlerts = alertsRes.data ?? [];
  const customers = customersRes.data;

  const totalBins = bins.length;
  const activeBins = bins.filter((b) => b.status === "active").length;
  const offlineBins = bins.filter((b) => b.status === "offline").length;
  const maintenanceBins = bins.filter((b) => b.status === "maintenance").length;

  const result: Record<string, unknown> = { totalBins, activeBins, offlineBins, maintenanceBins, activeAlerts };
  if (customers) result.customers = customers;

  return {
    result,
    summary:
      `${totalBins} total bins, ${activeBins} active, ${offlineBins} offline, ${maintenanceBins} in maintenance. ` +
      `${activeAlerts.length} unresolved alerts.` +
      (customers ? ` ${customers.length} customers.` : ""),
  };
}

export async function execGetBins(
  scope: ChatScope,
  filters: {
    status?: string;
    customer_name?: string;
    fill_min?: number;
    fill_max?: number;
    location?: string;
    device_id?: string;
  }
): Promise<ToolResponse> {
  const supabase = await createServiceClient();
  const select =
    scope.role === "admin"
      ? "id, device_id, status, bin_type, latitude, longitude, location_name, latest_fill_level, latest_battery, last_seen_at, customers(name)"
      : "id, device_id, status, bin_type, latitude, longitude, location_name, latest_fill_level, latest_battery, last_seen_at";
  let query = binsQuery(supabase, scope, select);

  if (filters.status) query = query.eq("status", filters.status);
  if (filters.device_id) query = query.ilike("device_id", `%${filters.device_id}%`);
  if (filters.fill_min != null) query = query.gte("latest_fill_level", filters.fill_min);
  if (filters.fill_max != null) query = query.lte("latest_fill_level", filters.fill_max);
  if (filters.location) query = query.ilike("location_name", `%${filters.location}%`);
  if (filters.customer_name && scope.role === "admin") {
    const { data: matching } = await supabase
      .from("customers")
      .select("id")
      .eq("organization_id", scope.organizationId)
      .ilike("name", `%${filters.customer_name}%`);
    const ids = matching?.map((c) => c.id) ?? [];
    if (ids.length > 0) query = query.in("customer_id", ids);
  }

  const { data } = await query.order("latest_fill_level", { ascending: false });
  const bins = data ?? [];

  return {
    result: bins,
    summary: `Found ${bins.length} bin${bins.length !== 1 ? "s" : ""}.`,
  };
}

export async function execGetAlerts(
  scope: ChatScope,
  filters: {
    severity?: string;
    bin_device_id?: string;
    from_date?: string;
    to_date?: string;
    resolved?: boolean;
    limit?: number;
  }
): Promise<ToolResponse> {
  const supabase = await createServiceClient();
  let query = alertsQuery(supabase, scope, "id, alert_type, severity, message, created_at, resolved_at, bins(device_id)");

  if (filters.severity) query = query.eq("severity", filters.severity);
  if (filters.bin_device_id) {
    const bin = await findBin(supabase, scope, filters.bin_device_id);
    query = query.eq("bin_id", (bin?.id as string) ?? NO_MATCH);
  }
  if (filters.from_date) query = query.gte("created_at", filters.from_date);
  if (filters.to_date) query = query.lte("created_at", filters.to_date);
  if (filters.resolved === true) query = query.not("resolved_at", "is", null);
  if (filters.resolved === false) query = query.is("resolved_at", null);

  query = query.order("created_at", { ascending: false });
  if (filters.limit) query = query.limit(filters.limit);

  const { data } = await query;
  const alerts = data ?? [];

  return {
    result: alerts,
    summary: `Found ${alerts.length} alert${alerts.length !== 1 ? "s" : ""}.`,
  };
}

export async function execGetTelemetry(
  scope: ChatScope,
  filters: {
    bin_device_id?: string;
    from_date?: string;
    to_date?: string;
    limit?: number;
  }
): Promise<ToolResponse> {
  const supabase = await createServiceClient();
  if (!filters.bin_device_id) {
    return { result: [], summary: "Please specify a bin device ID to query telemetry." };
  }

  const bin = await findBin(supabase, scope, filters.bin_device_id);
  if (!bin) return { result: [], summary: `No bin found matching "${filters.bin_device_id}".` };

  let query = supabase
    .from("telemetry_events")
    .select("recorded_at, fill_level, weight_kg, waste_count, battery_percent, camera_status, sensor_health, internet_status")
    .eq("bin_id", bin.id as string);

  if (filters.from_date) query = query.gte("recorded_at", filters.from_date);
  if (filters.to_date) query = query.lte("recorded_at", filters.to_date);
  query = query.order("recorded_at", { ascending: false });
  if (filters.limit) query = query.limit(filters.limit);

  const { data } = await query;
  const telemetry = data ?? [];

  return {
    result: telemetry,
    summary: `Found ${telemetry.length} telemetry record${telemetry.length !== 1 ? "s" : ""} for ${bin.device_id}.`,
  };
}

export async function execGetCustomers(scope: ChatScope): Promise<ToolResponse> {
  const supabase = await createServiceClient();
  const base = supabase.from("customers").select("id, name, email, phone, bins(device_id, status)");
  const { data } =
    scope.role === "admin"
      ? await base.eq("organization_id", scope.organizationId)
      : await base.eq("id", scope.customerId ?? NO_MATCH);

  const customers = (data ?? []).map((c) => {
    const binList = c.bins as { device_id: string; status: string }[] | null;
    return {
      ...c,
      bin_count: binList?.length ?? 0,
      active_bins: binList?.filter((b) => b.status === "active").length ?? 0,
    };
  });

  return {
    result: customers,
    summary: `Found ${customers.length} customer${customers.length !== 1 ? "s" : ""}.`,
  };
}

export async function execGetCompartments(
  scope: ChatScope,
  filters: { bin_device_id?: string }
): Promise<ToolResponse> {
  const supabase = await createServiceClient();
  if (!filters.bin_device_id) {
    return { result: [], summary: "Please specify a bin device ID to query compartments." };
  }

  const bin = await findBin(supabase, scope, filters.bin_device_id, "id, device_id, bin_type");
  if (!bin) return { result: [], summary: `No bin found matching "${filters.bin_device_id}".` };

  const { data: compartments } = await supabase
    .from("bin_compartments")
    .select("compartment_index, label, current_fill_level, current_weight_kg, waste_count")
    .eq("bin_id", bin.id as string)
    .order("compartment_index");

  return {
    result: { bin: bin.device_id, bin_type: bin.bin_type, compartments: compartments ?? [] },
    summary: compartments?.length
      ? `${bin.device_id} has ${compartments.length} compartment${compartments.length !== 1 ? "s" : ""}.`
      : `No compartments found for ${bin.device_id}.`,
  };
}
