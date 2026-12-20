import { NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { getProfile } from "@/lib/auth/get-profile";
import { buildSampleAlert } from "@/lib/email/bin-full-alert";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Render the alert email in the browser (admin only), using the fullest bin or sample data. */
export async function GET() {
  const profile = await getProfile();
  if (!profile) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (profile.role !== "admin" || !profile.organization_id) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const service = await createServiceClient();
  const mail = await buildSampleAlert(service, profile.organization_id, { recipientName: profile.full_name });
  return new NextResponse(mail.html, {
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
  });
}
