import { cache } from "react";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getProfile } from "@/lib/auth/get-profile";
import type { Profile } from "@/lib/auth/rbac";
import { NO_MATCH } from "./no-match";

/**
 * The complete data boundary for a customer session.
 *
 * Every customer-facing query MUST be filtered by `binIds` (or `customerId` for the
 * bins table itself). This is enforced in the application layer in addition to RLS
 * (see migration 018_customer_scope_rls.sql), so a mis-configured policy can never
 * leak another customer's bins, alerts, telemetry or activity.
 */
export type CustomerScope = {
  profile: Profile;
  customerId: string | null;
  binIds: string[];
};

/** Bin IDs owned by a customer. Returns [] when the customer has no assignment. */
export async function getCustomerBinIds(customerId: string | null): Promise<string[]> {
  if (!customerId) return [];
  const supabase = await createClient();
  const { data } = await supabase.from("bins").select("id").eq("customer_id", customerId);
  return (data ?? []).map((b) => b.id as string);
}

/**
 * Resolve the scope for the signed-in customer. Redirects non-customers away.
 * Cached per request so pages and nested server components share one lookup.
 */
export const requireCustomerScope = cache(async function requireCustomerScope(): Promise<CustomerScope> {
  const profile = await getProfile();
  if (!profile) redirect("/login");
  if (profile.role !== "customer") redirect("/dashboard");
  const binIds = await getCustomerBinIds(profile.customer_id);
  return { profile, customerId: profile.customer_id, binIds };
});

export function scopedIds(binIds: string[]): string[] {
  return binIds.length > 0 ? binIds : [NO_MATCH];
}
