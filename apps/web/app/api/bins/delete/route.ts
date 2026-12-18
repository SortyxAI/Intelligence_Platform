import { NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { getProfile } from "@/lib/auth/get-profile";

function bad(error: string, status = 400) {
  return NextResponse.json({ error }, { status });
}

/**
 * Tables holding per-bin data, deleted explicitly before the bin row.
 * Most cascade from bins already; waste_records and activity_log are
 * ON DELETE SET NULL in the schema, so without this they would be left
 * behind as orphaned rows.
 */
const BIN_DATA_TABLES = [
  "telemetry_events",
  "alerts",
  "waste_records",
  "bin_waste_class_daily",
  "bin_ads",
  "bin_compartments",
  "activity_log",
] as const;

/**
 * Permanently delete a bin and all of its data.
 * - Admin: any bin in their organisation.
 * - Customer: only a bin assigned to their own customer account.
 */
export async function POST(request: NextRequest) {
  const profile = await getProfile();
  if (!profile) return bad("Unauthorized", 401);
  if (profile.role !== "admin" && profile.role !== "customer") return bad("Forbidden", 403);

  let id: unknown;
  try {
    ({ id } = await request.json());
  } catch {
    return bad("Invalid JSON body");
  }
  if (typeof id !== "string" || !id) return bad("id required");

  const service = await createServiceClient();

  const { data: bin } = await service
    .from("bins")
    .select("id, organization_id, customer_id, device_id")
    .eq("id", id)
    .maybeSingle();

  // Same 404 for "missing" and "not yours", so ids can't be probed.
  const allowed =
    !!bin &&
    (profile.role === "admin"
      ? bin.organization_id === profile.organization_id
      : !!profile.customer_id && bin.customer_id === profile.customer_id);
  if (!bin || !allowed) return bad("Bin not found", 404);

  for (const table of BIN_DATA_TABLES) {
    const { error } = await service.from(table).delete().eq("bin_id", bin.id);
    // A table that doesn't exist in this deployment is not a failure.
    if (error && error.code !== "42P01" && error.code !== "PGRST205") {
      return bad(`Failed to delete ${table.replace(/_/g, " ")}: ${error.message}`, 500);
    }
  }

  const { error } = await service.from("bins").delete().eq("id", bin.id);
  if (error) return bad(error.message, 500);

  // Audit entry, not linked to the (now deleted) bin.
  await service.from("activity_log").insert({
    organization_id: bin.organization_id,
    user_id: profile.id,
    action: "bin_deleted",
    details: { device_id: bin.device_id, by_role: profile.role },
  });

  return NextResponse.json({ success: true });
}
