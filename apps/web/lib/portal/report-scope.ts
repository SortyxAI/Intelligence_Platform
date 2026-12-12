import type { SupabaseClient } from "@supabase/supabase-js";
import { NO_MATCH } from "./no-match";

/**
 * Data boundary for API routes that use the service-role client (which bypasses RLS).
 *
 * - admin    → the admin's organization
 * - customer → ONLY bins assigned to the customer's customer_id (never the org)
 *
 * Callers must filter every query with `applyBinScope` / `binIds`.
 */
export type ReportScope =
  | { role: "admin"; organizationId: string; customerId: null; customerName: null; binIds: string[] }
  | { role: "customer"; organizationId: string | null; customerId: string | null; customerName: string | null; binIds: string[] };

export async function resolveReportScope(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  userClient: SupabaseClient<any, any, any>,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  service: SupabaseClient<any, any, any>,
  userId: string
): Promise<ReportScope | { error: string; status: number }> {
  const { data: profile } = await userClient
    .from("profiles")
    .select("role, organization_id, customer_id")
    .eq("id", userId)
    .single();

  if (!profile) return { error: "Profile not found", status: 403 };

  if (profile.role === "admin") {
    if (!profile.organization_id) return { error: "No organization", status: 400 };
    const { data: bins } = await service.from("bins").select("id").eq("organization_id", profile.organization_id);
    return {
      role: "admin",
      organizationId: profile.organization_id,
      customerId: null,
      customerName: null,
      binIds: (bins ?? []).map((b: { id: string }) => b.id),
    };
  }

  // Customer: never fall back to organization scope.
  let binIds: string[] = [];
  let customerName: string | null = null;
  if (profile.customer_id) {
    const [{ data: bins }, { data: customer }] = await Promise.all([
      service.from("bins").select("id").eq("customer_id", profile.customer_id),
      service.from("customers").select("name").eq("id", profile.customer_id).maybeSingle(),
    ]);
    binIds = (bins ?? []).map((b: { id: string }) => b.id);
    customerName = customer?.name ?? null;
  }
  return {
    role: "customer",
    organizationId: profile.organization_id ?? null,
    customerId: profile.customer_id ?? null,
    customerName,
    binIds,
  };
}

export function isScopeError(s: unknown): s is { error: string; status: number } {
  return typeof s === "object" && s !== null && "error" in s;
}

/** IDs safe to pass to `.in("bin_id", …)` — never empty (empty would be invalid SQL). */
export function scopeIds(scope: ReportScope): string[] {
  return scope.binIds.length > 0 ? scope.binIds : [NO_MATCH];
}
