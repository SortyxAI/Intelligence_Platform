import { NextRequest, NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { createServiceClient } from "@/lib/supabase/server";
import { sendBinFullAlert } from "@/lib/email/bin-full-alert";

// nodemailer needs Node (TCP sockets), not the Edge runtime.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

function authorized(request: NextRequest): boolean {
  const secret = process.env.ALERT_WEBHOOK_SECRET;
  if (!secret) return false;
  const header = request.headers.get("authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  const a = Buffer.from(token);
  const b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Called by the Postgres trigger `bins_full_email_check` (migration 020) via
 * pg_net when a bin first reaches the alert threshold. Body: { bin_id }.
 * Re-checks everything server-side, so a replayed or stale call is harmless.
 */
export async function POST(request: NextRequest) {
  if (!process.env.ALERT_WEBHOOK_SECRET) {
    return NextResponse.json({ error: "ALERT_WEBHOOK_SECRET is not configured" }, { status: 503 });
  }
  if (!authorized(request)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  let binId: unknown;
  try {
    ({ bin_id: binId } = await request.json());
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  if (typeof binId !== "string" || !/^[0-9a-f-]{36}$/i.test(binId)) {
    return NextResponse.json({ error: "bin_id required" }, { status: 400 });
  }

  const service = await createServiceClient();
  const result = await sendBinFullAlert(service, binId);
  const code = result.status === "failed" ? 502 : 200;
  return NextResponse.json(result, { status: code });
}
