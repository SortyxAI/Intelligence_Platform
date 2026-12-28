import { NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { getProfile } from "@/lib/auth/get-profile";
import { buildSampleAlert } from "@/lib/email/bin-full-alert";
import { ALERT_LEVELS, type AlertLevel } from "@/lib/alerts/levels";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Render the alert email in the browser: ?customer_id=…&level=critical|high|medium|low */
export async function GET(request: NextRequest) {
  const profile = await getProfile();
  if (!profile) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const isAdmin = profile.role === "admin";
  if (!isAdmin && profile.role !== "customer") return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const service = await createServiceClient();
  const sp = request.nextUrl.searchParams;
  const levelParam = sp.get("level") ?? "";
  const level: AlertLevel = (ALERT_LEVELS as readonly string[]).includes(levelParam) ? (levelParam as AlertLevel) : "critical";

  // Customers preview with their own data; admins may pick any customer in their org.
  let customerId: string | null = isAdmin ? sp.get("customer_id") : profile.customer_id;
  let orgId = profile.organization_id;
  if (customerId) {
    const { data: c } = await service.from("customers").select("id, organization_id").eq("id", customerId).maybeSingle();
    if (!c || (isAdmin && c.organization_id !== profile.organization_id)) customerId = null;
    else orgId = c.organization_id;
  }
  if (!orgId) return NextResponse.json({ error: "No organisation" }, { status: 400 });

  const mail = await buildSampleAlert(service, orgId, { customerId, level, recipientName: profile.full_name });
  return new NextResponse(mail.html, {
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
  });
}
