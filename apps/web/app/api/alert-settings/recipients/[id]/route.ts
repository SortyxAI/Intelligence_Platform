import { NextRequest, NextResponse } from "next/server";
import { resolveAlertScope } from "@/lib/alerts/scope";
import { EMAIL_RE } from "@/lib/alerts/levels";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/** Load the recipient and check it belongs to the caller's customer (same 404 either way). */
async function scoped(request: NextRequest, id: string, customerIdHint?: string | null) {
  const scope = await resolveAlertScope(customerIdHint ?? request.nextUrl.searchParams.get("customer_id"));
  if (scope instanceof NextResponse) return scope;
  const { data: recipient } = await scope.service
    .from("customer_alert_recipients")
    .select("id, customer_id, address")
    .eq("id", id)
    .maybeSingle();
  if (!recipient || recipient.customer_id !== scope.customer.id) {
    return NextResponse.json({ error: "Recipient not found" }, { status: 404 });
  }
  return { ...scope, recipient };
}

/** PATCH — update { address?, label?, enabled? } */
export async function PATCH(request: NextRequest, { params }: Ctx) {
  const { id } = await params;
  let body: { customer_id?: string; address?: string; label?: string | null; enabled?: boolean };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const s = await scoped(request, id, body.customer_id);
  if (s instanceof NextResponse) return s;

  const update: Record<string, unknown> = {};
  if (body.address !== undefined) {
    const address = String(body.address).trim();
    if (!EMAIL_RE.test(address) || address.length > 254) return NextResponse.json({ error: "Enter a valid email address." }, { status: 400 });
    const { data: others } = await s.service
      .from("customer_alert_recipients")
      .select("id, address")
      .eq("customer_id", s.customer.id)
      .eq("channel", "email");
    if ((others ?? []).some((r) => r.id !== id && String(r.address).trim().toLowerCase() === address.toLowerCase())) {
      return NextResponse.json({ error: `${address} is already on the list.` }, { status: 409 });
    }
    update.address = address;
  }
  if (body.label !== undefined) {
    const label = String(body.label ?? "").trim() || null;
    if (label && label.length > 80) return NextResponse.json({ error: "Name must be 80 characters or fewer." }, { status: 400 });
    update.label = label;
  }
  if (body.enabled !== undefined) {
    if (typeof body.enabled !== "boolean") return NextResponse.json({ error: "enabled must be true or false" }, { status: 400 });
    update.enabled = body.enabled;
  }
  if (Object.keys(update).length === 0) return NextResponse.json({ error: "Nothing to update" }, { status: 400 });

  const { data, error } = await s.service
    .from("customer_alert_recipients")
    .update(update)
    .eq("id", id)
    .select("id, channel, address, label, enabled, created_at, updated_at")
    .single();
  if (error) {
    const dup = error.code === "23505";
    return NextResponse.json({ error: dup ? "That address is already on the list." : error.message }, { status: dup ? 409 : 400 });
  }
  await s.service.from("activity_log").insert({
    organization_id: s.customer.organization_id,
    user_id: s.profile.id,
    action: "alert_recipient_updated",
    details: { customer_id: s.customer.id, from: s.recipient.address, ...update },
  });
  return NextResponse.json({ recipient: data });
}

/** DELETE */
export async function DELETE(request: NextRequest, { params }: Ctx) {
  const { id } = await params;
  const s = await scoped(request, id);
  if (s instanceof NextResponse) return s;
  const { error } = await s.service.from("customer_alert_recipients").delete().eq("id", id);
  if (error) return NextResponse.json({ error: error.message }, { status: 400 });
  await s.service.from("activity_log").insert({
    organization_id: s.customer.organization_id,
    user_id: s.profile.id,
    action: "alert_recipient_removed",
    details: { customer_id: s.customer.id, address: s.recipient.address },
  });
  return NextResponse.json({ success: true });
}
