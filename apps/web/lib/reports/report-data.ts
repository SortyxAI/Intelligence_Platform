import type { SupabaseClient } from "@supabase/supabase-js";
import type { ReportScope } from "@/lib/portal/report-scope";
import {
  computeImpact,
  effectiveLabel,
  resolveMaterialClass,
  MATERIAL_CLASSES,
  type ImpactBin,
  type ImpactSummary,
} from "@/lib/impact/compartment-impact";
import { FULL_THRESHOLD, STATUS_META } from "@/lib/portal/bin-status";
import { NO_MATCH } from "@/lib/portal/no-match";
import { compareWasteClasses, wasteClassLabel } from "@sortyx/shared";

/**
 * Builds the commercial report: one data object that the PDF, CSV and on-screen
 * preview all render, so every format shows the same numbers.
 *
 * Waste collected
 * ---------------
 * Telemetry reports each compartment's *current* weight, so summing readings would
 * count the same waste many times. Collected weight is instead the sum of weight
 * increases between consecutive readings of a compartment. A drop of more than half
 * the previous weight is treated as the bin being emptied (a collection), after which
 * the new weight counts as freshly deposited. Smaller drops are sensor noise and ignored.
 * In an all-time report the first reading counts in full (bins start empty); in a dated
 * report it is the baseline for that period.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = SupabaseClient<any, any, any>;

export type ReportRange = {
  /** Inclusive local dates, yyyy-MM-dd. */
  startDate: string;
  endDate: string;
  allTime: boolean;
  /** Minutes to add to UTC to get the reader's local time (e.g. 330 for IST). */
  utcOffsetMinutes: number;
};

export type ReportBin = {
  id: string;
  deviceId: string;
  serialNumber: string;
  binType: string;
  binTypeLabel: string;
  status: string;
  statusLabel: string;
  location: string;
  latitude: number | null;
  longitude: number | null;
  customerName: string;
  deploymentDate: string | null;
  lastSeenAt: string | null;
  currentFill: number;
  battery: number | null;
  compartments: {
    index: number;
    label: string;
    materialClass: string;
    recyclable: boolean;
    currentFill: number;
    currentWeightKg: number;
    collectedKg: number;
  }[];
  metrics: {
    collectedKg: number;
    recyclableKg: number;
    nonRecyclableKg: number;
    co2eSavedKg: number;
    materialValueInr: number;
    diversionRate: number;
    readings: number;
    avgFill: number | null;
    peakFill: number | null;
    fullEvents: number;
    collections: number;
    alerts: number;
    openAlerts: number;
    lastReadingAt: string | null;
  };
  monthly: { month: string; collectedKg: number }[];
};

export type ReportPeriodPoint = {
  key: string;
  label: string;
  collectedKg: number;
  recyclableKg: number;
  nonRecyclableKg: number;
  co2eSavedKg: number;
  materialValueInr: number;
  avgFill: number | null;
  readings: number;
};

/** Items per granular waste class (migration 019), summed over the report period. */
export type ReportWasteClasses = {
  /** False when the waste-class tables are not deployed (section is then omitted). */
  available: boolean;
  totalItems: number;
  byClass: { code: string; label: string; items: number; sharePct: number }[];
  byBin: { binId: string; deviceId: string; items: number; counts: Record<string, number> }[];
};

export type ReportData = {
  generatedAt: string;
  range: ReportRange & { days: number };
  scope: {
    role: "admin" | "customer";
    title: string;
    customerFilter: string | null;
    /** Device ids when the report was limited to selected bins; null → all bins in scope. */
    binFilter: string[] | null;
  };
  organization: {
    name: string;
    slug: string | null;
    since: string | null;
    customerCount: number | null;
  };
  customer: {
    name: string;
    email: string | null;
    phone: string | null;
    address: string | null;
  } | null;
  fleet: {
    total: number;
    byStatus: { status: string; label: string; count: number }[];
    byType: { type: string; label: string; count: number }[];
    avgFill: number;
    fullNow: number;
    firstDeployment: string | null;
  };
  impact: ImpactSummary;
  totals: {
    readings: number;
    collections: number;
    fullEvents: number;
    alerts: number;
    openAlerts: number;
    resolvedAlerts: number;
    avgResolveHours: number | null;
    activeDays: number;
    avgDailyKg: number;
  };
  alertsByType: {
    type: string;
    label: string;
    count: number;
    open: number;
    high: number;
  }[];
  monthly: ReportPeriodPoint[];
  daily: ReportPeriodPoint[];
  /** True when the daily series was trimmed to the last DAILY_WINDOW days of the range. */
  dailyTrimmed: boolean;
  bins: ReportBin[];
  wasteClasses: ReportWasteClasses;
  methodology: {
    label: string;
    co2eFactor: number | null;
    ratePerKg: number | null;
    basis: string;
  }[];
  truncated: boolean;
};

export const DAILY_WINDOW = 62;
const MAX_TELEMETRY_ROWS = 250_000;
const PAGE = 1000;

export const BIN_TYPE_LABEL: Record<string, string> = {
  one: "Single stream",
  two: "2-compartment",
  three: "3-compartment",
  four: "4-compartment",
};

export const ALERT_LABEL: Record<string, string> = {
  full_bin: "Bin full",
  offline: "Offline",
  sensor_failure: "Sensor failure",
  camera_failure: "Camera failure",
  low_battery: "Low battery",
  ad_expiry: "Ad expiry",
};

type CompartmentReading = {
  index?: number;
  fillLevel?: number;
  weightKg?: number;
};

type TelemetryRow = {
  bin_id: string;
  recorded_at: string;
  fill_level: number | string | null;
  weight_kg: number | string | null;
  compartments: CompartmentReading[] | null;
};

const num = (v: unknown): number | null => {
  const n =
    typeof v === "number" ? v : typeof v === "string" ? parseFloat(v) : NaN;
  return Number.isFinite(n) ? n : null;
};
const r1 = (n: number) => Math.round(n * 10) / 10;
const r2 = (n: number) => Math.round(n * 100) / 100;
const r3 = (n: number) => Math.round(n * 1000) / 1000;

/** Local calendar keys for a timestamp, using the reader's UTC offset. */
function localKeys(iso: string, offsetMin: number) {
  const d = new Date(new Date(iso).getTime() + offsetMin * 60_000);
  const day = d.toISOString().slice(0, 10);
  return { day, month: day.slice(0, 7) };
}

/** UTC instant of local midnight for a yyyy-MM-dd date. */
export function localMidnightUtc(date: string, offsetMin: number) {
  return new Date(Date.parse(`${date}T00:00:00Z`) - offsetMin * 60_000);
}

function addDays(date: string, n: number) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function daysBetween(a: string, b: string) {
  return (
    Math.round(
      (Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) /
        86_400_000,
    ) + 1
  );
}

const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];
export const monthLabel = (key: string) =>
  `${MONTHS[Number(key.slice(5, 7)) - 1]} ${key.slice(0, 4)}`;
export const dayLabel = (key: string) =>
  `${Number(key.slice(8, 10))} ${MONTHS[Number(key.slice(5, 7)) - 1]}`;

function monthKeys(startDate: string, endDate: string) {
  const out: string[] = [];
  let y = Number(startDate.slice(0, 4));
  let m = Number(startDate.slice(5, 7));
  const endKey = endDate.slice(0, 7);
  for (;;) {
    const key = `${y}-${String(m).padStart(2, "0")}`;
    out.push(key);
    if (key >= endKey || out.length > 240) break;
    m++;
    if (m > 12) {
      m = 1;
      y++;
    }
  }
  return out;
}

/** Earliest local date with data in scope (telemetry, else bin creation), for all-time reports. */
export async function earliestDataDate(
  service: Db,
  scope: ReportScope,
  binIds: string[],
  offsetMin: number,
) {
  const ids = binIds.length ? binIds : [NO_MATCH];
  const t = service
    .from("telemetry_events")
    .select("recorded_at")
    .order("recorded_at", { ascending: true })
    .limit(1);
  const b = service
    .from("bins")
    .select("created_at")
    .order("created_at", { ascending: true })
    .limit(1);
  const [{ data: tel }, { data: bin }] = await Promise.all([
    t.in("bin_id", ids),
    b.in("id", ids),
  ]);
  const candidates = [tel?.[0]?.recorded_at, bin?.[0]?.created_at].filter(
    Boolean,
  ) as string[];
  if (!candidates.length) return null;
  const earliest = candidates.sort()[0];
  return localKeys(earliest, offsetMin).day;
}

export async function buildReportData(
  service: Db,
  scope: ReportScope,
  opts: {
    range: ReportRange;
    customerId: string | null;
    /** Limit to these bins (already validated against the scope); null → all in scope. */
    binIds?: string[] | null;
  },
): Promise<ReportData> {
  const { range } = opts;
  const offset = range.utcOffsetMinutes;

  // ---- Scope: which bins ---------------------------------------------------------------------
  const binCols =
    "id, device_id, serial_number, bin_type, status, location_name, latitude, longitude, customer_id, deployment_date, last_seen_at, latest_fill_level, latest_battery, created_at";
  let binsQ = service.from("bins").select(binCols).order("device_id");
  if (scope.role === "admin") {
    binsQ = binsQ.eq("organization_id", scope.organizationId);
    if (opts.customerId) binsQ = binsQ.eq("customer_id", opts.customerId);
  } else {
    binsQ = binsQ.in("id", scope.binIds.length ? scope.binIds : [NO_MATCH]);
  }
  if (opts.binIds) {
    // Intersect with the scope above: never widens what the caller can see.
    binsQ = binsQ.in("id", opts.binIds.length ? opts.binIds : [NO_MATCH]);
  }
  const { data: binRows, error: binErr } = await binsQ;
  if (binErr) throw new Error(binErr.message);
  const bins = (binRows ?? []) as {
    id: string;
    device_id: string;
    serial_number: string;
    bin_type: string;
    status: string;
    location_name: string | null;
    latitude: number | null;
    longitude: number | null;
    customer_id: string | null;
    deployment_date: string | null;
    last_seen_at: string | null;
    latest_fill_level: number | string | null;
    latest_battery: number | string | null;
    created_at: string;
  }[];
  const binIds = bins.map((b) => b.id);
  const ids = binIds.length ? binIds : [NO_MATCH];

  const startUtc = localMidnightUtc(range.startDate, offset);
  const endUtc = new Date(
    localMidnightUtc(addDays(range.endDate, 1), offset).getTime() - 1,
  );

  // ---- Reference data --------------------------------------------------------------------------
  const orgId = scope.organizationId;
  const customerId =
    scope.role === "customer" ? scope.customerId : opts.customerId;
  const [orgRes, customersRes, compRes, alertsRes] = await Promise.all([
    orgId
      ? service
          .from("organizations")
          .select("name, slug, created_at")
          .eq("id", orgId)
          .maybeSingle()
      : Promise.resolve({ data: null }),
    scope.role === "admin"
      ? service
          .from("customers")
          .select("id, name, email, phone, address")
          .eq("organization_id", orgId)
      : customerId
        ? service
            .from("customers")
            .select("id, name, email, phone, address")
            .eq("id", customerId)
        : Promise.resolve({ data: [] }),
    service
      .from("bin_compartments")
      .select(
        "bin_id, compartment_index, label, current_fill_level, current_weight_kg, classification",
      )
      .in("bin_id", ids),
    service
      .from("alerts")
      .select("bin_id, alert_type, severity, created_at, resolved_at")
      .in("bin_id", ids)
      .gte("created_at", startUtc.toISOString())
      .lte("created_at", endUtc.toISOString())
      .limit(20_000),
  ]);

  const org = orgRes.data as {
    name: string;
    slug: string;
    created_at: string;
  } | null;
  const customers = (customersRes.data ?? []) as {
    id: string;
    name: string;
    email: string | null;
    phone: string | null;
    address: string | null;
  }[];
  const customerById = new Map(customers.map((c) => [c.id, c]));
  const compartmentRows = (compRes.data ?? []) as {
    bin_id: string;
    compartment_index: number;
    label: string;
    current_fill_level: number | string | null;
    current_weight_kg: number | string | null;
    classification: Record<string, unknown> | null;
  }[];
  const alerts = (alertsRes.data ?? []) as {
    bin_id: string;
    alert_type: string;
    severity: string;
    created_at: string;
    resolved_at: string | null;
  }[];

  // ---- Telemetry (paged; PostgREST caps a response at 1000 rows) ------------------------------
  const telemetry: TelemetryRow[] = [];
  let truncated = false;
  if (binIds.length) {
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await service
        .from("telemetry_events")
        .select("bin_id, recorded_at, fill_level, weight_kg, compartments")
        .in("bin_id", ids)
        .gte("recorded_at", startUtc.toISOString())
        .lte("recorded_at", endUtc.toISOString())
        .order("recorded_at", { ascending: true })
        .order("id", { ascending: true })
        .range(from, from + PAGE - 1);
      if (error) throw new Error(error.message);
      telemetry.push(...((data ?? []) as TelemetryRow[]));
      if (!data || data.length < PAGE) break;
      if (telemetry.length >= MAX_TELEMETRY_ROWS) {
        truncated = true;
        break;
      }
    }
  }

  // ---- Compartment metadata ----------------------------------------------------------------------
  const compsByBin = new Map<string, typeof compartmentRows>();
  for (const c of compartmentRows) {
    const list = compsByBin.get(c.bin_id) ?? [];
    list.push(c);
    compsByBin.set(c.bin_id, list);
  }
  const binById = new Map(bins.map((b) => [b.id, b]));
  const labelFor = (binId: string, index: number) => {
    const b = binById.get(binId);
    const row = compsByBin
      .get(binId)
      ?.find((c) => c.compartment_index === index);
    return effectiveLabel(b?.bin_type ?? null, {
      label: row?.label ?? "",
      compartment_index: index,
    });
  };
  const classificationFor = (binId: string, index: number) =>
    compsByBin.get(binId)?.find((c) => c.compartment_index === index)
      ?.classification ?? null;

  // ---- Walk telemetry ---------------------------------------------------------------------------
  /** kg deposited, keyed `${binId}|${index}|${day}`. */
  const deposits = new Map<string, number>();
  const prevWeight = new Map<string, number>();
  const prevFill = new Map<string, number>();
  const perBin = new Map<
    string,
    {
      readings: number;
      fillSum: number;
      fillN: number;
      peak: number | null;
      full: number;
      collections: number;
      last: string | null;
    }
  >();
  const dayFill = new Map<string, { s: number; n: number; readings: number }>();

  for (const t of telemetry) {
    const stat = perBin.get(t.bin_id) ?? {
      readings: 0,
      fillSum: 0,
      fillN: 0,
      peak: null,
      full: 0,
      collections: 0,
      last: null,
    };
    stat.readings++;
    stat.last = t.recorded_at;
    const { day } = localKeys(t.recorded_at, offset);

    const fill = num(t.fill_level);
    const df = dayFill.get(day) ?? { s: 0, n: 0, readings: 0 };
    df.readings++;
    if (fill != null) {
      stat.fillSum += fill;
      stat.fillN++;
      stat.peak = stat.peak == null ? fill : Math.max(stat.peak, fill);
      df.s += fill;
      df.n++;
      const pf = prevFill.get(t.bin_id);
      if (fill >= FULL_THRESHOLD && (pf == null || pf < FULL_THRESHOLD))
        stat.full++;
      prevFill.set(t.bin_id, fill);
    }
    dayFill.set(day, df);

    const comps = Array.isArray(t.compartments) ? t.compartments : [];
    const weighed = comps.filter(
      (c) => typeof c?.index === "number" && num(c.weightKg) != null,
    );
    const readings: { index: number; w: number }[] = weighed.length
      ? weighed.map((c) => ({
          index: c.index as number,
          w: Math.max(0, num(c.weightKg) as number),
        }))
      : num(t.weight_kg) != null
        ? [{ index: 0, w: Math.max(0, num(t.weight_kg) as number) }]
        : [];

    let emptied = false;
    for (const { index, w } of readings) {
      const k = `${t.bin_id}|${index}`;
      const prev = prevWeight.get(k);
      let dep = 0;
      if (prev == null) dep = range.allTime ? w : 0;
      else if (w >= prev) dep = w - prev;
      else if (w < prev * 0.5) {
        dep = w;
        emptied = true;
      }
      prevWeight.set(k, w);
      if (dep > 0) {
        const dk = `${t.bin_id}|${index}|${day}`;
        deposits.set(dk, (deposits.get(dk) ?? 0) + dep);
      }
    }
    if (emptied) stat.collections++;
    perBin.set(t.bin_id, stat);
  }

  // ---- Impact helpers ---------------------------------------------------------------------------
  type DepositKey = { binId: string; index: number; day: string; kg: number };
  const depositList: DepositKey[] = Array.from(deposits.entries()).map(
    ([k, kg]) => {
      const [binId, index, day] = k.split("|");
      return { binId, index: Number(index), day, kg };
    },
  );

  const impactOf = (list: DepositKey[]): ImpactSummary => {
    const grouped = new Map<string, Map<number, number>>();
    for (const d of list) {
      const m = grouped.get(d.binId) ?? new Map<number, number>();
      m.set(d.index, (m.get(d.index) ?? 0) + d.kg);
      grouped.set(d.binId, m);
    }
    const impactBins: ImpactBin[] = Array.from(grouped.entries()).map(
      ([binId, m]) => ({
        bin_type: binById.get(binId)?.bin_type ?? null,
        compartments: Array.from(m.entries()).map(([index, kg]) => ({
          label: labelFor(binId, index),
          compartment_index: index,
          current_weight_kg: kg,
          classification: classificationFor(binId, index),
        })),
      }),
    );
    return computeImpact(impactBins);
  };

  const impact = impactOf(depositList);

  // ---- Period series ----------------------------------------------------------------------------
  const point = (
    key: string,
    label: string,
    list: DepositKey[],
    fill: { s: number; n: number; readings: number }[],
  ) => {
    const imp = impactOf(list);
    const s = fill.reduce((a, f) => a + f.s, 0);
    const n = fill.reduce((a, f) => a + f.n, 0);
    return {
      key,
      label,
      collectedKg: r2(imp.totalWeightKg),
      recyclableKg: r2(imp.recyclableWeightKg),
      nonRecyclableKg: r2(imp.nonRecyclableWeightKg),
      co2eSavedKg: r2(imp.co2eSavedKg),
      materialValueInr: r2(imp.materialValueInr),
      avgFill: n ? r1(s / n) : null,
      readings: fill.reduce((a, f) => a + f.readings, 0),
    };
  };

  const months = monthKeys(range.startDate, range.endDate);
  const monthly: ReportPeriodPoint[] = months.map((m) =>
    point(
      m,
      monthLabel(m),
      depositList.filter((d) => d.day.startsWith(m)),
      Array.from(dayFill.entries())
        .filter(([d]) => d.startsWith(m))
        .map(([, v]) => v),
    ),
  );

  const totalDays = daysBetween(range.startDate, range.endDate);
  const dailyTrimmed = totalDays > DAILY_WINDOW;
  const dailyStart = dailyTrimmed
    ? addDays(range.endDate, -(DAILY_WINDOW - 1))
    : range.startDate;
  const daily: ReportPeriodPoint[] = [];
  for (let d = dailyStart; d <= range.endDate; d = addDays(d, 1)) {
    const f = dayFill.get(d);
    daily.push(
      point(
        d,
        dayLabel(d),
        depositList.filter((x) => x.day === d),
        f ? [f] : [],
      ),
    );
  }

  // ---- Per bin ----------------------------------------------------------------------------------
  const reportBins: ReportBin[] = bins.map((b) => {
    const mine = depositList.filter((d) => d.binId === b.id);
    const imp = impactOf(mine);
    const stat = perBin.get(b.id);
    const binAlerts = alerts.filter((a) => a.bin_id === b.id);
    const comps = (compsByBin.get(b.id) ?? []).sort(
      (x, y) => x.compartment_index - y.compartment_index,
    );
    return {
      id: b.id,
      deviceId: b.device_id,
      serialNumber: b.serial_number,
      binType: b.bin_type,
      binTypeLabel: BIN_TYPE_LABEL[b.bin_type] ?? b.bin_type,
      status: b.status,
      statusLabel: STATUS_META[b.status]?.label ?? b.status,
      location: b.location_name ?? "",
      latitude: num(b.latitude),
      longitude: num(b.longitude),
      customerName:
        (b.customer_id && customerById.get(b.customer_id)?.name) ||
        (b.customer_id ? "Assigned" : "Unassigned"),
      deploymentDate: b.deployment_date,
      lastSeenAt: b.last_seen_at,
      currentFill: r1(num(b.latest_fill_level) ?? 0),
      battery: num(b.latest_battery),
      compartments: comps.map((c) => {
        const label = labelFor(b.id, c.compartment_index);
        const cls = resolveMaterialClass(label);
        return {
          index: c.compartment_index,
          label,
          materialClass: cls?.label ?? "Recyclable (mixed)",
          recyclable: cls?.recyclable ?? true,
          currentFill: r1(num(c.current_fill_level) ?? 0),
          currentWeightKg: r2(num(c.current_weight_kg) ?? 0),
          collectedKg: r2(
            mine
              .filter((d) => d.index === c.compartment_index)
              .reduce((s, d) => s + d.kg, 0),
          ),
        };
      }),
      metrics: {
        collectedKg: r2(imp.totalWeightKg),
        recyclableKg: r2(imp.recyclableWeightKg),
        nonRecyclableKg: r2(imp.nonRecyclableWeightKg),
        co2eSavedKg: r2(imp.co2eSavedKg),
        materialValueInr: r2(imp.materialValueInr),
        diversionRate: imp.diversionRate,
        readings: stat?.readings ?? 0,
        avgFill: stat?.fillN ? r1(stat.fillSum / stat.fillN) : null,
        peakFill: stat?.peak != null ? r1(stat.peak) : null,
        fullEvents: stat?.full ?? 0,
        collections: stat?.collections ?? 0,
        alerts: binAlerts.length,
        openAlerts: binAlerts.filter((a) => !a.resolved_at).length,
        lastReadingAt: stat?.last ?? null,
      },
      monthly: months.map((m) => ({
        month: m,
        collectedKg: r2(
          mine.filter((d) => d.day.startsWith(m)).reduce((s, d) => s + d.kg, 0),
        ),
      })),
    };
  });

  // ---- Fleet + totals ---------------------------------------------------------------------------
  const countBy = <T extends string>(values: T[]) => {
    const m = new Map<T, number>();
    for (const v of values) m.set(v, (m.get(v) ?? 0) + 1);
    return m;
  };
  const statusCounts = countBy(bins.map((b) => b.status));
  const typeCounts = countBy(bins.map((b) => b.bin_type));
  const fills = bins.map((b) => num(b.latest_fill_level) ?? 0);

  const resolved = alerts.filter((a) => a.resolved_at);
  const resolveHours = resolved.map(
    (a) =>
      (Date.parse(a.resolved_at as string) - Date.parse(a.created_at)) /
      3_600_000,
  );
  const alertTypes = countBy(alerts.map((a) => a.alert_type));

  const activeDays = new Set(depositList.map((d) => d.day)).size;
  const deployments = bins
    .map((b) => b.deployment_date ?? b.created_at?.slice(0, 10))
    .filter(Boolean)
    .sort() as string[];

  const customer =
    customerId && customerById.get(customerId)
      ? (({ name, email, phone, address }) => ({
          name,
          email,
          phone,
          address,
        }))(customerById.get(customerId)!)
      : null;

  const title = customer
    ? customer.name
    : scope.role === "admin"
      ? (org?.name ?? "Organisation")
      : (scope.customerName ?? "Customer");

  return {
    generatedAt: new Date().toISOString(),
    range: { ...range, days: totalDays },
    scope: {
      role: scope.role,
      title,
      customerFilter: scope.role === "admin" ? (customer?.name ?? null) : null,
      binFilter: opts.binIds ? bins.map((b) => b.device_id) : null,
    },
    organization: {
      name: org?.name ?? "—",
      slug: org?.slug ?? null,
      since: org?.created_at ?? null,
      customerCount: scope.role === "admin" ? customers.length : null,
    },
    customer,
    fleet: {
      total: bins.length,
      byStatus: Array.from(statusCounts.entries()).map(([status, count]) => ({
        status,
        label: STATUS_META[status]?.label ?? status,
        count,
      })),
      byType: Array.from(typeCounts.entries()).map(([type, count]) => ({
        type,
        label: BIN_TYPE_LABEL[type] ?? type,
        count,
      })),
      avgFill: fills.length
        ? r1(fills.reduce((a, b) => a + b, 0) / fills.length)
        : 0,
      fullNow: fills.filter((f) => f >= FULL_THRESHOLD).length,
      firstDeployment: deployments[0] ?? null,
    },
    impact: {
      ...impact,
      totalWeightKg: r3(impact.totalWeightKg),
    },
    totals: {
      readings: telemetry.length,
      collections: reportBins.reduce((s, b) => s + b.metrics.collections, 0),
      fullEvents: reportBins.reduce((s, b) => s + b.metrics.fullEvents, 0),
      alerts: alerts.length,
      openAlerts: alerts.length - resolved.length,
      resolvedAlerts: resolved.length,
      avgResolveHours: resolveHours.length
        ? r1(resolveHours.reduce((a, b) => a + b, 0) / resolveHours.length)
        : null,
      activeDays,
      avgDailyKg: totalDays > 0 ? r2(impact.totalWeightKg / totalDays) : 0,
    },
    alertsByType: Array.from(alertTypes.entries())
      .map(([type, count]) => ({
        type,
        label: ALERT_LABEL[type] ?? type,
        count,
        open: alerts.filter((a) => a.alert_type === type && !a.resolved_at)
          .length,
        high: alerts.filter(
          (a) =>
            a.alert_type === type &&
            (a.severity === "high" || a.severity === "critical"),
        ).length,
      }))
      .sort((a, b) => b.count - a.count),
    monthly,
    daily,
    dailyTrimmed,
    bins: reportBins,
    wasteClasses: await buildWasteClassSummary(
      service,
      bins.map((b) => ({ id: b.id, deviceId: b.device_id })),
      range,
    ),
    methodology: MATERIAL_CLASSES.filter((c) =>
      impact.byClass.some((x) => x.key === c.key),
    ).map((c) => ({
      label: c.label,
      co2eFactor: c.co2eFactor,
      ratePerKg: c.ratePerKg,
      basis: c.basis,
    })),
    truncated,
  };
}

/**
 * Waste-class totals for the period from bin_waste_class_daily. count_date is the
 * device's local day, compared with the report's local start/end dates. Never throws:
 * a missing table (migration 019 not applied) yields { available: false }.
 */
export async function buildWasteClassSummary(
  service: Db,
  bins: { id: string; deviceId: string }[],
  range: Pick<ReportRange, "startDate" | "endDate">,
): Promise<ReportWasteClasses> {
  const empty: ReportWasteClasses = { available: false, totalItems: 0, byClass: [], byBin: [] };
  if (!bins.length) return { ...empty, available: true };

  const labels = new Map<string, string>();
  const rows: { bin_id: string; waste_class: string; item_count: number }[] = [];
  try {
    const { data: catalog } = await service.from("waste_classes").select("code, label");
    for (const c of (catalog ?? []) as { code: string; label: string }[]) labels.set(c.code, c.label);

    const ids = bins.map((b) => b.id);
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await service
        .from("bin_waste_class_daily")
        .select("bin_id, waste_class, item_count")
        .in("bin_id", ids)
        .gte("count_date", range.startDate)
        .lte("count_date", range.endDate)
        .order("id", { ascending: true })
        .range(from, from + PAGE - 1);
      if (error) return empty;
      rows.push(...((data ?? []) as typeof rows));
      if (!data || data.length < PAGE || rows.length >= MAX_TELEMETRY_ROWS) break;
    }
  } catch {
    return empty;
  }

  const byClass = new Map<string, number>();
  const perBin = new Map<string, Record<string, number>>();
  for (const r of rows) {
    const n = Number(r.item_count) || 0;
    if (n <= 0) continue;
    byClass.set(r.waste_class, (byClass.get(r.waste_class) ?? 0) + n);
    const counts = perBin.get(r.bin_id) ?? {};
    counts[r.waste_class] = (counts[r.waste_class] ?? 0) + n;
    perBin.set(r.bin_id, counts);
  }
  const totalItems = [...byClass.values()].reduce((a, b) => a + b, 0);

  return {
    available: true,
    totalItems,
    byClass: [...byClass.entries()]
      .sort((a, b) => b[1] - a[1] || compareWasteClasses(a[0], b[0]))
      .map(([code, items]) => ({
        code,
        label: labels.get(code) ?? wasteClassLabel(code),
        items,
        sharePct: totalItems > 0 ? Math.round((items / totalItems) * 1000) / 10 : 0,
      })),
    byBin: bins
      .filter((b) => perBin.has(b.id))
      .map((b) => {
        const counts = perBin.get(b.id)!;
        return {
          binId: b.id,
          deviceId: b.deviceId,
          items: Object.values(counts).reduce((a, c) => a + c, 0),
          counts,
        };
      }),
  };
}
