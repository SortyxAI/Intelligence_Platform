import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getProfile } from "@/lib/auth/get-profile";
import { createServiceClient } from "@/lib/supabase/server";
import type { Profile } from "@/lib/auth/rbac";

export type AlertScope = {
  profile: Profile;
  service: SupabaseClient;
  customer: { id: string; name: string; organization_id: string; email: string | null };
  isAdmin: boolean;
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Which customer's alert settings the caller may read/change.
 * - Customer users: always their own customer (any requested id is ignored).
 * - Admins: the requested customer, which must belong to their organisation.
 * Returns a ready NextResponse on failure.
 */
export async function resolveAlertScope(requestedCustomerId?: string | null): Promise<AlertScope | NextResponse> {
  const profile = await getProfile();
  if (!profile) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const isAdmin = profile.role === "admin";
  if (!isAdmin && profile.role !== "customer") return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  let customerId: string | null;
  if (isAdmin) {
    customerId = requestedCustomerId && UUID_RE.test(requestedCustomerId) ? requestedCustomerId : null;
    if (!customerId) return NextResponse.json({ error: "customer_id is required" }, { status: 400 });
  } else {
    customerId = profile.customer_id;
    if (!customerId) return NextResponse.json({ error: "Your account is not linked to a customer." }, { status: 403 });
  }

  const service = await createServiceClient();
  const { data: customer } = await service
    .from("customers")
    .select("id, name, organization_id, email")
    .eq("id", customerId)
    .maybeSingle();

  if (!customer || (isAdmin && customer.organization_id !== profile.organization_id)) {
    return NextResponse.json({ error: "Customer not found" }, { status: 404 });
  }
  return { profile, service, customer, isAdmin };
}

/** Make sure a settings row exists (customers created before migration 021 ran, etc.). */
export async function ensureSettingsRow(service: SupabaseClient, customer: { id: string; organization_id: string }) {
  await service
    .from("customer_alert_settings")
    .upsert({ customer_id: customer.id, organization_id: customer.organization_id }, { onConflict: "customer_id", ignoreDuplicates: true });
}
