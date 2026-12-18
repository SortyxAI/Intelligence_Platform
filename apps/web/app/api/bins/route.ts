import { NextRequest, NextResponse } from "next/server";
import QRCode from "qrcode";
import { createServiceClient } from "@/lib/supabase/server";
import { getProfile } from "@/lib/auth/get-profile";

const BIN_TYPES = { one: 1, two: 2, three: 3, four: 4 } as const;
type BinType = keyof typeof BIN_TYPES;

function bad(error: string, status = 400) {
  return NextResponse.json({ error }, { status });
}

function finiteOrNull(v: unknown): number | null {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
}

/**
 * Create a bin (used by the shared Add Bin form in both portals).
 *
 * - Admin: bin goes into the admin's organisation; customer is optional but must
 *   belong to that organisation.
 * - Customer: the bin is always assigned to the signed-in customer — any
 *   customer_id in the body is ignored.
 *
 * Writes go through the service client after these checks, because the bins
 * RLS policy only allows admins to insert.
 */
export async function POST(request: NextRequest) {
  const profile = await getProfile();
  if (!profile) return bad("Unauthorized", 401);
  if (profile.role !== "admin" && profile.role !== "customer") return bad("Forbidden", 403);

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return bad("Invalid JSON body");
  }

  const deviceId = String(body.device_id ?? "").trim();
  const serialNumber = String(body.serial_number ?? "").trim();
  const binType = String(body.bin_type ?? "two") as BinType;
  const locationName = String(body.location_name ?? "").trim() || null;
  const deploymentDate = String(body.deployment_date ?? "").trim() || null;
  const latitude = finiteOrNull(body.latitude);
  const longitude = finiteOrNull(body.longitude);
  const binHeight = finiteOrNull(body.bin_height) ?? 100;
  const labels = Array.isArray(body.compartments) ? body.compartments.map((l) => String(l ?? "").trim()) : [];

  if (!deviceId) return bad("Device ID is required.");
  if (deviceId.length > 64) return bad("Device ID must be 64 characters or fewer.");
  if (!serialNumber) return bad("Serial number is required.");
  if (!(binType in BIN_TYPES)) return bad("Invalid bin type.");
  if (labels.length !== BIN_TYPES[binType]) return bad(`A ${BIN_TYPES[binType]}-compartment bin needs ${BIN_TYPES[binType]} compartment labels.`);
  if (labels.some((l) => !l || l.length > 80)) return bad("Enter a label (max 80 characters) for every compartment.");
  if (latitude != null && (latitude < -90 || latitude > 90)) return bad("Latitude is out of range.");
  if (longitude != null && (longitude < -180 || longitude > 180)) return bad("Longitude is out of range.");
  if (binHeight < 1 || binHeight > 500) return bad("Bin height must be between 1 and 500 cm.");
  if (deploymentDate && !/^\d{4}-\d{2}-\d{2}$/.test(deploymentDate)) return bad("Invalid deployment date.");

  const service = await createServiceClient();

  // Resolve organisation + customer from the caller, never from the body alone.
  let organizationId: string;
  let customerId: string | null;
  if (profile.role === "customer") {
    if (!profile.customer_id) return bad("Your account is not linked to a customer. Contact your administrator.", 403);
    const { data: customer } = await service
      .from("customers")
      .select("id, organization_id")
      .eq("id", profile.customer_id)
      .maybeSingle();
    if (!customer) return bad("Customer account not found.", 403);
    organizationId = customer.organization_id;
    customerId = customer.id;
  } else {
    if (!profile.organization_id) return bad("Your account has no organisation.", 403);
    organizationId = profile.organization_id;
    const requested = typeof body.customer_id === "string" && body.customer_id ? body.customer_id : null;
    if (requested) {
      const { data: customer } = await service
        .from("customers")
        .select("id")
        .eq("id", requested)
        .eq("organization_id", organizationId)
        .maybeSingle();
      if (!customer) return bad("Selected customer was not found in your organisation.");
    }
    customerId = requested;
  }

  const { data: existing } = await service.from("bins").select("id").eq("device_id", deviceId).maybeSingle();
  if (existing) return bad(`A bin with device ID "${deviceId}" already exists.`, 409);

  const qrDataUrl = await QRCode.toDataURL(deviceId, { width: 256 });

  const { data: bin, error: insertError } = await service
    .from("bins")
    .insert({
      organization_id: organizationId,
      customer_id: customerId,
      device_id: deviceId,
      serial_number: serialNumber,
      bin_type: binType,
      latitude,
      longitude,
      location_name: locationName,
      deployment_date: deploymentDate,
      bin_height: binHeight,
      qr_code: deviceId,
      qr_code_url: qrDataUrl,
      status: "unregistered",
    })
    .select("id")
    .single();

  if (insertError || !bin) {
    const dup = insertError?.code === "23505";
    return bad(dup ? `A bin with device ID "${deviceId}" already exists.` : insertError?.message ?? "Failed to create bin", dup ? 409 : 400);
  }

  const { error: compartmentsError } = await service.from("bin_compartments").insert(
    labels.map((label, compartment_index) => ({ bin_id: bin.id, label, compartment_index }))
  );
  if (compartmentsError) {
    await service.from("bins").delete().eq("id", bin.id);
    return bad(`Failed to save compartments: ${compartmentsError.message}`);
  }

  await service.from("activity_log").insert({
    organization_id: organizationId,
    bin_id: bin.id,
    user_id: profile.id,
    action: "bin_created",
    details: { device_id: deviceId, bin_type: binType, by_role: profile.role },
  });

  return NextResponse.json({ id: bin.id }, { status: 201 });
}
