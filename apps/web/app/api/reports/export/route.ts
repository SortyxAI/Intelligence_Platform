import { NextRequest, NextResponse } from "next/server";
import { createClient, createServiceClient } from "@/lib/supabase/server";
import { resolveReportScope, isScopeError } from "@/lib/portal/report-scope";
import {
  buildReportData,
  earliestDataDate,
  type ReportRange,
} from "@/lib/reports/report-data";
import { renderReportPdf } from "@/lib/reports/report-pdf";
import { renderReportCsv } from "@/lib/reports/report-csv";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_BIN_FILTER = 500;

/**
 * GET /api/reports/export
 *   format       json | csv | pdf            (default json)
 *   start_date   yyyy-MM-dd  ┐ both omitted → all data from the first reading
 *   end_date     yyyy-MM-dd  ┘
 *   customer_id  admins only: limit the report to one customer's bins
 *   bin_ids      comma-separated bin ids to limit the report to (omitted or "all" → every
 *                bin in scope). Each id must be in the caller's scope (and the customer, if set).
 *   tz_offset    reader's minutes east of UTC (e.g. 330 for IST); default 330
 *
 * Customers are always limited to their own bins; admins to their organisation.
 */
export async function GET(request: NextRequest) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user)
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const q = request.nextUrl.searchParams;
  const formatType = (q.get("format") ?? "json").toLowerCase();
  if (!["json", "csv", "pdf"].includes(formatType)) {
    return NextResponse.json(
      { error: "format must be json, csv or pdf" },
      { status: 400 },
    );
  }
  const startParam = q.get("start_date");
  const endParam = q.get("end_date");
  if (
    (startParam && !DATE.test(startParam)) ||
    (endParam && !DATE.test(endParam))
  ) {
    return NextResponse.json(
      { error: "Dates must be yyyy-MM-dd" },
      { status: 400 },
    );
  }
  const tzRaw = Number(q.get("tz_offset") ?? 330);
  const utcOffsetMinutes =
    Number.isFinite(tzRaw) && Math.abs(tzRaw) <= 14 * 60
      ? Math.round(tzRaw)
      : 330;

  const service = await createServiceClient();
  const scope = await resolveReportScope(supabase, service, user.id);
  if (isScopeError(scope))
    return NextResponse.json({ error: scope.error }, { status: scope.status });

  // Admin customer filter: the customer must belong to the admin's organisation.
  let customerId: string | null = null;
  const requestedCustomer = q.get("customer_id");
  if (
    scope.role === "admin" &&
    requestedCustomer &&
    requestedCustomer !== "all"
  ) {
    const { data: c } = await service
      .from("customers")
      .select("id")
      .eq("id", requestedCustomer)
      .eq("organization_id", scope.organizationId)
      .maybeSingle();
    if (!c)
      return NextResponse.json(
        { error: "Customer not found" },
        { status: 404 },
      );
    customerId = c.id;
  }

  // Bin filter: only bins the caller may see (scope.binIds), and of the chosen customer.
  let binFilter: string[] | null = null;
  const rawBins = (q.get("bin_ids") ?? "").trim();
  if (rawBins && rawBins !== "all") {
    const requested = [...new Set(rawBins.split(",").map((s) => s.trim()).filter(Boolean))];
    if (requested.length > MAX_BIN_FILTER || requested.some((id) => !UUID.test(id)))
      return NextResponse.json({ error: "Invalid bin_ids" }, { status: 400 });
    const allowed = new Set(scope.binIds);
    if (requested.some((id) => !allowed.has(id)))
      return NextResponse.json({ error: "Bin not found" }, { status: 404 });
    if (customerId) {
      const { data } = await service
        .from("bins")
        .select("id")
        .eq("customer_id", customerId)
        .in("id", requested);
      if ((data ?? []).length !== requested.length)
        return NextResponse.json(
          { error: "Selected bins do not belong to the chosen customer" },
          { status: 400 },
        );
    }
    binFilter = requested;
  }

  const today = new Date(Date.now() + utcOffsetMinutes * 60_000)
    .toISOString()
    .slice(0, 10);
  let range: ReportRange;
  if (startParam || endParam) {
    const startDate = startParam ?? endParam!;
    const endDate = endParam && endParam < today ? endParam : today;
    if (startDate > endDate)
      return NextResponse.json(
        { error: "start_date must be on or before end_date" },
        { status: 400 },
      );
    range = { startDate, endDate, allTime: false, utcOffsetMinutes };
  } else {
    let ids = scope.binIds;
    if (binFilter) {
      ids = binFilter;
    } else if (customerId) {
      const { data } = await service
        .from("bins")
        .select("id")
        .eq("customer_id", customerId);
      ids = (data ?? []).map((b: { id: string }) => b.id);
    }
    const first = await earliestDataDate(service, scope, ids, utcOffsetMinutes);
    range = {
      startDate: first && first < today ? first : today,
      endDate: today,
      allTime: true,
      utcOffsetMinutes,
    };
  }

  let data;
  try {
    data = await buildReportData(service, scope, {
      range,
      customerId,
      binIds: binFilter,
    });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Report failed" },
      { status: 500 },
    );
  }

  if (formatType === "json") return NextResponse.json(data);

  // Audit trail of exported reports (best effort; never blocks the download).
  if (scope.organizationId) {
    const days = data.range.days;
    await service.from("reports").insert({
      organization_id: scope.organizationId,
      created_by: user.id,
      period: days <= 1 ? "daily" : days <= 7 ? "weekly" : "monthly",
      format: formatType,
      start_date: data.range.startDate,
      end_date: data.range.endDate,
      metadata: {
        bin_count: data.bins.length,
        alert_count: data.totals.alerts,
        collected_kg: data.impact.totalWeightKg,
        all_time: data.range.allTime,
        scope: scope.role,
        customer_id: scope.role === "customer" ? scope.customerId : customerId,
        bin_ids: binFilter,
      },
    });
  }

  const slug =
    data.scope.title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || "report";
  const filename = `sortyx-report-${slug}-${data.range.startDate}_to_${data.range.endDate}.${formatType}`;

  if (formatType === "pdf") {
    const pdf = await renderReportPdf(data);
    return new NextResponse(pdf, {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Cache-Control": "no-store",
      },
    });
  }

  return new NextResponse(renderReportCsv(data), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store",
    },
  });
}
