import { NextRequest, NextResponse } from "next/server";
import { resolveAlertScope } from "@/lib/alerts/scope";
import { EMAIL_RE } from "@/lib/alerts/levels";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_RECIPIENTS = 25;

/** POST — add an email recipient: { customer_id?, address, label? } */
export async function POST(request: NextRequest) {
  let body: { customer_id?: string; address?: string; label?: string };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const scope = await resolveAlertScope(body.customer_id);
  if (scope instanceof NextResponse) return scope;
  const { service, customer, profile } = scope;

  const address = String(body.address ?? "").trim();
  const label = String(body.label ?? "").trim() || null;
  if (!EMAIL_RE.test(address) || address.length > 254) return NextResponse.json({ error: "Enter a valid email address." }, { status: 400 });
  if (label && label.length > 80) return NextResponse.json({ error: "Name must be 80 characters or fewer." }, { status: 400 });

  const { data: existing } = await service
    .from("customer_alert_recipients")
    .select("id, address")
    .eq("customer_id", customer.id)
    .eq("channel", "email");
  if ((existing ?? []).some((r) => String(r.address).trim().toLowerCase() === address.toLowerCase())) {
    return NextResponse.json({ error: `${address} is already on the list.` }, { status: 409 });
  }
  if ((existing ?? []).length >= MAX_RECIPIENTS) {
    return NextResponse.json({ error: `You can add up to ${MAX_RECIPIENTS} email addresses.` }, { status: 400 });
  }

  const { data, error } = await service
    .from("customer_alert_recipients")
    .insert({
      customer_id: customer.id,
      organization_id: customer.organization_id,
      channel: "email",
      address,
      label,
      created_by: profile.id,
    })
    .select("id, channel, address, label, enabled, created_at, updated_at")
    .single();
  if (error) {
    const dup = error.code === "23505";
    return NextResponse.json({ error: dup ? `${address} is already on the list.` : error.message }, { status: dup ? 409 : 400 });
  }

  await service.from("activity_log").insert({
    organization_id: customer.organization_id,
    user_id: profile.id,
    action: "alert_recipient_added",
    details: { customer_id: customer.id, address },
  });
  return NextResponse.json({ recipient: data }, { status: 201 });
}
