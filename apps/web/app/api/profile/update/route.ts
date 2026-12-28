import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

const BOOLEAN_FIELDS = ["notify_email", "notify_telegram", "notify_whatsapp"] as const;

export async function POST(request: NextRequest) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object") return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });

  const updates: Record<string, unknown> = {};
  for (const key of BOOLEAN_FIELDS) {
    if (body[key] === undefined) continue;
    if (typeof body[key] !== "boolean") return NextResponse.json({ error: `${key} must be true or false` }, { status: 400 });
    updates[key] = body[key];
  }
  if (body.full_name !== undefined) {
    const name = body.full_name === null ? null : String(body.full_name).trim();
    if (name && name.length > 120) return NextResponse.json({ error: "Name must be 120 characters or fewer" }, { status: 400 });
    updates.full_name = name || null;
  }
  if (body.phone !== undefined) {
    const phone = body.phone === null ? null : String(body.phone).replace(/[\s-]/g, "");
    if (phone && !/^\+?[1-9]\d{7,14}$/.test(phone)) {
      return NextResponse.json({ error: "Enter the phone number in international format, e.g. +919876543210" }, { status: 400 });
    }
    updates.phone = phone || null;
    // WhatsApp can't stay on without a number.
    if (!phone) updates.notify_whatsapp = false;
  }

  if (Object.keys(updates).length === 0) {
    return NextResponse.json({ error: "No valid fields provided" }, { status: 400 });
  }

  const { error } = await supabase.from("profiles").update(updates).eq("id", user.id);
  if (error) return NextResponse.json({ error: error.message }, { status: 400 });
  return NextResponse.json({ ok: true });
}
