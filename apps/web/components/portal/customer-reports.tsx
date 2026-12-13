"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { format, startOfYear, subDays } from "date-fns";
import { toast } from "sonner";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  BarChart3,
  Bell,
  CalendarRange,
  CheckCircle2,
  FileSpreadsheet,
  FileText,
  Gauge,
  IndianRupee,
  Leaf,
  Loader2,
  Recycle,
  RefreshCw,
  Scale,
  ShieldCheck,
  Trash2,
  Truck,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/empty-state";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { MultiSelect } from "@/components/ui/multi-select";
import { cn } from "@/lib/utils";
import { FULL_THRESHOLD } from "@/lib/portal/bin-status";
import { formatInr, formatKg } from "@/lib/impact/compartment-impact";
import type { ReportData, ReportPeriodPoint } from "@/lib/reports/report-data";
import {
  FillBar,
  PageHeader,
  Section,
  Segmented,
  StatTile,
  fillTone,
  onDarkButton,
} from "@/components/portal/portal-ui";

type Period = "all" | "7d" | "30d" | "90d" | "ytd" | "custom";

const today = () => format(new Date(), "yyyy-MM-dd");

function presetRange(p: Period): { start: string; end: string } {
  const now = new Date();
  const end = today();
  if (p === "7d") return { start: format(subDays(now, 6), "yyyy-MM-dd"), end };
  if (p === "30d")
    return { start: format(subDays(now, 29), "yyyy-MM-dd"), end };
  if (p === "90d")
    return { start: format(subDays(now, 89), "yyyy-MM-dd"), end };
  if (p === "ytd")
    return { start: format(startOfYear(now), "yyyy-MM-dd"), end };
  return { start: "", end: "" };
}

const REPORT_SECTIONS = [
  "Organisation & report details",
  "Executive summary - impact & recovery",
  "Material recovery breakdown",
  "Bin register - locations & customers",
  "Fleet trends - fill now, monthly & daily",
  "Alerts & service performance",
  "Individual bin metrics, compartments & waste classes",
  "Methodology & factors",
];

const series1 = "var(--series-1)";
const series2 = "var(--series-2)";

export type ReportBinOption = {
  id: string;
  deviceId: string;
  location: string | null;
  customerId: string | null;
};

/** Reports page. The export API scopes the data server-side; `scope` only changes the wording. */
export function CustomerReports({
  binCount,
  customerName,
  scope = "customer",
  customers = [],
  bins = [],
}: {
  binCount: number;
  customerName: string | null;
  scope?: "customer" | "org";
  /** Admin only: customers to filter the report by. */
  customers?: { id: string; name: string }[];
  /** Bins the user can report on, for the bin filter (none selected → all bins). */
  bins?: ReportBinOption[];
}) {
  const org = scope === "org";
  const [period, setPeriod] = useState<Period>("all");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [customerId, setCustomerId] = useState("all");
  const [binIds, setBinIds] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState<"csv" | "pdf" | null>(null);
  const [data, setData] = useState<ReportData | null>(null);
  const [trend, setTrend] = useState<"monthly" | "daily">("monthly");

  const rangeInvalid =
    period !== "all" && (!startDate || !endDate || startDate > endDate);

  const query = useCallback(
    (fmt: string) => {
      const p = new URLSearchParams({
        format: fmt,
        tz_offset: String(-new Date().getTimezoneOffset()),
      });
      if (period !== "all") {
        p.set("start_date", startDate);
        p.set("end_date", endDate);
      }
      if (org && customerId !== "all") p.set("customer_id", customerId);
      if (binIds.length) p.set("bin_ids", binIds.join(","));
      return `/api/reports/export?${p}`;
    },
    [period, startDate, endDate, org, customerId, binIds],
  );

  const load = useCallback(async () => {
    if (rangeInvalid) return;
    setLoading(true);
    try {
      const res = await fetch(query("json"));
      if (!res.ok) throw new Error((await res.json().catch(() => null))?.error);
      setData(await res.json());
    } catch (e) {
      toast.error(
        e instanceof Error && e.message
          ? e.message
          : "Could not load report data",
      );
    } finally {
      setLoading(false);
    }
  }, [query, rangeInvalid]);

  // Bins offered in the filter: the chosen customer's bins (admins), else every bin in scope.
  const binOptions = useMemo(
    () =>
      bins
        .filter((b) => !org || customerId === "all" || b.customerId === customerId)
        .map((b) => ({ value: b.id, label: b.deviceId, hint: b.location })),
    [bins, org, customerId],
  );

  // Changing customer drops selected bins that are not that customer's.
  function chooseCustomer(id: string) {
    setCustomerId(id);
    if (id !== "all") {
      const keep = new Set(
        bins.filter((b) => b.customerId === id).map((b) => b.id),
      );
      setBinIds((cur) => cur.filter((b) => keep.has(b)));
    }
  }

  // Reload whenever the criteria change (custom dates wait for an explicit "Load").
  // Bin picks are debounced so ticking several bins loads once.
  const binKey = binIds.join(",");
  useEffect(() => {
    if (period === "custom") return;
    const t = setTimeout(() => load(), binKey ? 500 : 0);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [period, customerId, binKey]);

  function choosePeriod(p: Period) {
    setPeriod(p);
    if (p === "custom") {
      setStartDate(data?.range.startDate ?? presetRange("30d").start);
      setEndDate(data?.range.endDate ?? today());
    } else {
      const r = presetRange(p);
      setStartDate(r.start);
      setEndDate(r.end);
    }
  }

  async function exportReport(kind: "csv" | "pdf") {
    if (rangeInvalid) return;
    setExporting(kind);
    try {
      const res = await fetch(query(kind));
      if (!res.ok) throw new Error();
      const blob = await res.blob();
      const name =
        res.headers
          .get("Content-Disposition")
          ?.match(/filename="([^"]+)"/)?.[1] ?? `sortyx-report.${kind}`;
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = name;
      a.click();
      URL.revokeObjectURL(url);
      toast.success(`${kind.toUpperCase()} report downloaded`);
    } catch {
      toast.error("Export failed. Please try again.");
    } finally {
      setExporting(null);
    }
  }

  const imp = data?.impact;
  const points =
    trend === "monthly" ? (data?.monthly ?? []) : (data?.daily ?? []);
  const hasTrend = points.some((p) => p.collectedKg > 0);
  const rangeLabel = data
    ? `${data.range.allTime ? "All data · " : ""}${data.range.startDate} → ${data.range.endDate}`
    : "Loading…";
  const exportDisabled = !!exporting || rangeInvalid || !data;

  const exportButtons = (
    <div className="flex gap-2">
      <Button
        size="sm"
        variant="ghost"
        className={onDarkButton}
        disabled={exportDisabled}
        onClick={() => exportReport("csv")}
      >
        {exporting === "csv" ? (
          <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
        ) : (
          <FileSpreadsheet className="mr-1.5 h-4 w-4" />
        )}
        CSV
      </Button>
      <Button
        size="sm"
        disabled={exportDisabled}
        onClick={() => exportReport("pdf")}
      >
        {exporting === "pdf" ? (
          <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
        ) : (
          <FileText className="mr-1.5 h-4 w-4" />
        )}
        PDF
      </Button>
    </div>
  );

  return (
    <div className="space-y-6 animate-fade-in">
      <PageHeader
        eyebrow="Insights"
        title="Reports"
        theme="indigo"
        description={`A professional waste intelligence and impact report for ${org ? "your organisation or any customer" : "your bins"}, in PDF or CSV.`}
        actions={
          <Badge
            variant="outline"
            className="gap-1.5 border-white/15 bg-white/10 px-2.5 py-1 text-emerald-200"
          >
            <ShieldCheck className="h-3.5 w-3.5" />
            {org ? "Organisation · " : customerName ? `${customerName} · ` : ""}
            {binCount} bin{binCount !== 1 ? "s" : ""}
            {org ? "" : " only"}
          </Badge>
        }
      />

      <Section
        title="Report Criteria"
        description="Defaults to all data since the first reading, for all bins"
        icon={CalendarRange}
        theme="teal"
      >
        <div className="flex flex-col gap-4 xl:flex-row xl:items-end">
          <div className="space-y-2">
            <Label className="text-xs text-muted-foreground">Period</Label>
            <Segmented
              ariaLabel="Report period"
              value={period}
              onChange={choosePeriod}
              options={[
                { value: "all", label: "All data" },
                { value: "7d", label: "7 days" },
                { value: "30d", label: "30 days" },
                { value: "90d", label: "90 days" },
                { value: "ytd", label: "This year" },
                { value: "custom", label: "Custom" },
              ]}
            />
          </div>
          {period === "custom" && (
            <div className="grid grid-cols-2 gap-3 sm:max-w-md">
              <div className="space-y-2">
                <Label
                  htmlFor="rep-start"
                  className="text-xs text-muted-foreground"
                >
                  Start date
                </Label>
                <Input
                  id="rep-start"
                  type="date"
                  value={startDate}
                  max={endDate || undefined}
                  onChange={(e) => setStartDate(e.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label
                  htmlFor="rep-end"
                  className="text-xs text-muted-foreground"
                >
                  End date
                </Label>
                <Input
                  id="rep-end"
                  type="date"
                  value={endDate}
                  min={startDate || undefined}
                  max={today()}
                  onChange={(e) => setEndDate(e.target.value)}
                />
              </div>
            </div>
          )}
        </div>
        <div className="mt-4 flex flex-col gap-4 sm:flex-row sm:flex-wrap sm:items-end">
          {org && customers.length > 0 && (
            <div className="space-y-2 sm:w-64">
              <Label className="text-xs text-muted-foreground">Customer</Label>
              <Select value={customerId} onValueChange={chooseCustomer}>
                <SelectTrigger aria-label="Customer">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">
                    All customers (organisation)
                  </SelectItem>
                  {customers.map((c) => (
                    <SelectItem key={c.id} value={c.id}>
                      {c.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          <div className="space-y-2 sm:w-72">
            <Label className="text-xs text-muted-foreground">Bins</Label>
            <MultiSelect
              ariaLabel="Bins"
              noun="bin"
              allLabel={
                org && customerId !== "all" ? "All bins (customer)" : "All bins"
              }
              options={binOptions}
              selected={binIds}
              onChange={setBinIds}
              disabled={binOptions.length === 0}
            />
          </div>
          <Button
            onClick={load}
            disabled={loading || rangeInvalid}
            variant="outline"
            className="sm:ml-auto"
          >
            {loading ? (
              <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
            ) : (
              <RefreshCw className="mr-1.5 h-4 w-4" />
            )}
            {period === "custom" ? "Load data" : "Refresh"}
          </Button>
        </div>
        {rangeInvalid && (
          <p className="mt-2 text-xs text-destructive">
            Start date must be on or before the end date.
          </p>
        )}
      </Section>

      {!data ? (
        <div className="flex items-center justify-center gap-2 rounded-xl border bg-card py-16 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> Preparing report…
        </div>
      ) : (
        <div
          className={cn(
            "space-y-6 transition-opacity",
            loading && "opacity-60",
          )}
        >
          <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
            <StatTile
              label="Waste collected"
              value={formatKg(imp!.totalWeightKg)}
              icon={Scale}
              tone="sky"
              emphasize
              hint={`${formatKg(data.totals.avgDailyKg)} per day on average`}
            />
            <StatTile
              label="Diverted from landfill"
              value={formatKg(imp!.recyclableWeightKg)}
              icon={Recycle}
              tone="emerald"
              hint={`${imp!.diversionRate}% diversion rate`}
            />
            <StatTile
              label="CO₂e avoided"
              value={formatKg(imp!.co2eSavedKg)}
              icon={Leaf}
              tone="emerald"
              emphasize
              hint="Recyclable streams only"
            />
            <StatTile
              label="Recovery value"
              value={formatInr(imp!.materialValueInr)}
              icon={IndianRupee}
              tone="violet"
              emphasize
              hint="Indicative material value"
            />
            <StatTile
              label="Bins in report"
              value={data.fleet.total}
              icon={Trash2}
              tone="primary"
              hint={`${data.fleet.fullNow} full now`}
            />
            <StatTile
              label="Avg fill now"
              value={`${data.fleet.avgFill}%`}
              icon={Gauge}
              tone={fillTone(data.fleet.avgFill)}
              hint={`Reached full ${data.totals.fullEvents} time${data.totals.fullEvents === 1 ? "" : "s"}`}
            />
            <StatTile
              label="Collections"
              value={data.totals.collections}
              icon={Truck}
              tone="amber"
              hint="Emptying events detected"
            />
            <StatTile
              label="Alerts raised"
              value={data.totals.alerts}
              icon={Bell}
              tone="red"
              hint={`${data.totals.openAlerts} still open`}
            />
          </div>

          <Section
            title="Waste Collected Over Time"
            description={`All bins · ${rangeLabel}${trend === "daily" && data.dailyTrimmed ? " (last 62 days)" : ""}`}
            icon={BarChart3}
            theme="indigo"
          >
            <div className="mb-3">
              <Segmented
                ariaLabel="Trend granularity"
                value={trend}
                onChange={setTrend}
                options={[
                  { value: "monthly", label: "Monthly" },
                  { value: "daily", label: "Daily" },
                ]}
              />
            </div>
            {!hasTrend ? (
              <EmptyState
                icon={BarChart3}
                title="No collections recorded in this period"
                description="Bins report weight as waste is deposited; try a wider period."
                className="py-10"
              />
            ) : (
              <TrendChart points={points} />
            )}
          </Section>

          <div className="grid gap-6 lg:grid-cols-5">
            <Section
              title="Material Recovery"
              description="Share of collected weight"
              icon={Recycle}
              theme="teal"
              className="lg:col-span-3"
              contentClassName="p-0 sm:p-0"
            >
              {imp!.byClass.length === 0 ? (
                <EmptyState
                  icon={Recycle}
                  title="No material data yet"
                  className="py-10"
                />
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b bg-muted/30 text-left text-xs text-muted-foreground">
                        <th className="px-5 py-2.5 font-medium">Stream</th>
                        <th className="px-3 py-2.5 text-right font-medium">
                          Weight
                        </th>
                        <th className="px-3 py-2.5 text-right font-medium">
                          CO₂e avoided
                        </th>
                        <th className="px-5 py-2.5 text-right font-medium">
                          Value
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {imp!.byClass.map((c) => (
                        <tr key={c.key} className="border-b last:border-0">
                          <td className="px-5 py-2.5 text-xs font-medium">
                            {c.label}
                            {!c.recyclable && (
                              <span className="ml-1.5 text-muted-foreground">
                                (residual)
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-2.5 text-right text-xs tabular-nums">
                            {formatKg(c.weightKg)}
                          </td>
                          <td className="px-3 py-2.5 text-right text-xs tabular-nums">
                            {c.recyclable ? formatKg(c.co2eKg) : "—"}
                          </td>
                          <td className="px-5 py-2.5 text-right text-xs tabular-nums">
                            {c.recyclable ? formatInr(c.valueInr) : "—"}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Section>

            <Section
              title="Report Contents"
              description="Included in the PDF and CSV"
              icon={FileText}
              theme="graphite"
              className="lg:col-span-2"
              action={exportButtons}
            >
              <ul className="space-y-2">
                {REPORT_SECTIONS.map((s, i) => (
                  <li key={s} className="flex items-start gap-2 text-sm">
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                    <span>
                      <span className="mr-1 text-muted-foreground tabular-nums">
                        {i + 1}.
                      </span>
                      {s}
                    </span>
                  </li>
                ))}
              </ul>
              <p className="mt-3 text-xs text-muted-foreground">{rangeLabel}</p>
            </Section>
          </div>

          <Section
            title="Bin Performance"
            theme="graphite"
            description={rangeLabel}
            icon={Trash2}
            action={exportButtons}
            contentClassName="p-0 sm:p-0"
          >
            {data.bins.length === 0 ? (
              <EmptyState
                icon={Trash2}
                title="No bins in this report"
                className="py-12"
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b bg-muted/30 text-left text-xs text-muted-foreground">
                      <th className="px-5 py-2.5 font-medium">Device</th>
                      {org && (
                        <th className="px-3 py-2.5 font-medium">Customer</th>
                      )}
                      <th className="px-3 py-2.5 font-medium">Location</th>
                      <th className="px-3 py-2.5 text-right font-medium">
                        Collected
                      </th>
                      <th className="px-3 py-2.5 text-right font-medium">
                        CO₂e avoided
                      </th>
                      <th className="w-40 px-3 py-2.5 font-medium">Fill now</th>
                      <th className="px-3 py-2.5 text-right font-medium">
                        Collections
                      </th>
                      <th className="px-5 py-2.5 text-right font-medium">
                        Alerts
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.bins.map((b) => (
                      <tr
                        key={b.id}
                        className="border-b last:border-0 hover:bg-accent/30"
                      >
                        <td className="px-5 py-2.5">
                          <p className="font-mono text-xs font-medium">
                            {b.deviceId}
                          </p>
                          <p className="text-[11px] text-muted-foreground">
                            {b.binTypeLabel} · {b.statusLabel}
                          </p>
                        </td>
                        {org && (
                          <td className="px-3 py-2.5 text-xs">
                            {b.customerName}
                          </td>
                        )}
                        <td className="px-3 py-2.5 text-xs text-muted-foreground">
                          {b.location || "—"}
                        </td>
                        <td className="px-3 py-2.5 text-right text-xs font-medium tabular-nums">
                          {formatKg(b.metrics.collectedKg)}
                        </td>
                        <td className="px-3 py-2.5 text-right text-xs tabular-nums">
                          {formatKg(b.metrics.co2eSavedKg)}
                        </td>
                        <td className="px-3 py-2.5">
                          <div className="flex items-center gap-2">
                            <FillBar value={b.currentFill} className="w-20" />
                            <span
                              className={cn(
                                "text-xs tabular-nums",
                                b.currentFill >= FULL_THRESHOLD &&
                                  "font-semibold text-red-700 dark:text-red-400",
                              )}
                            >
                              {Math.round(b.currentFill)}%
                            </span>
                          </div>
                        </td>
                        <td className="px-3 py-2.5 text-right text-xs tabular-nums">
                          {b.metrics.collections}
                        </td>
                        <td className="px-5 py-2.5 text-right text-xs tabular-nums">
                          {b.metrics.alerts}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Section>
        </div>
      )}
    </div>
  );
}

function TrendChart({ points }: { points: ReportPeriodPoint[] }) {
  const data = useMemo(() => points.map((p) => ({ ...p })), [points]);
  return (
    <div>
      <ul className="mb-3 flex flex-wrap gap-x-4 gap-y-1" aria-label="Legend">
        <li className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <span
            className="h-2.5 w-2.5 rounded-sm"
            style={{ background: series1 }}
            aria-hidden
          />{" "}
          Recyclable (diverted)
        </li>
        <li className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <span
            className="h-2.5 w-2.5 rounded-sm"
            style={{ background: series2 }}
            aria-hidden
          />{" "}
          Residual / non-recyclable
        </li>
      </ul>
      <div className="h-64">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart
            data={data}
            margin={{ top: 8, right: 8, bottom: 0, left: 0 }}
            barCategoryGap="28%"
          >
            <CartesianGrid vertical={false} stroke="hsl(var(--border))" />
            <XAxis
              dataKey="label"
              tickLine={false}
              axisLine={false}
              minTickGap={12}
              tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }}
            />
            <YAxis
              tickLine={false}
              axisLine={false}
              width={56}
              tickFormatter={(v: number) => `${v.toLocaleString("en-IN")} kg`}
              tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }}
            />
            <Tooltip
              cursor={{ fill: "hsl(var(--muted))", fillOpacity: 0.5 }}
              content={<TrendTooltip />}
            />
            <Bar
              dataKey="recyclableKg"
              stackId="w"
              fill={series1}
              maxBarSize={24}
              stroke="hsl(var(--card))"
              strokeWidth={1}
              isAnimationActive={false}
            />
            <Bar
              dataKey="nonRecyclableKg"
              stackId="w"
              fill={series2}
              maxBarSize={24}
              radius={[4, 4, 0, 0]}
              stroke="hsl(var(--card))"
              strokeWidth={1}
              isAnimationActive={false}
            />
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}

function TrendTooltip({
  active,
  payload,
}: {
  active?: boolean;
  payload?: { payload: ReportPeriodPoint }[];
}) {
  if (!active || !payload?.length) return null;
  const p = payload[0].payload;
  const rows: [string, string, string | null][] = [
    ["Recyclable", formatKg(p.recyclableKg), series1],
    ["Residual", formatKg(p.nonRecyclableKg), series2],
    ["CO₂e avoided", formatKg(p.co2eSavedKg), null],
    ["Recovery value", formatInr(p.materialValueInr), null],
    ["Avg fill", p.avgFill != null ? `${p.avgFill}%` : "—", null],
  ];
  return (
    <div className="rounded-lg border bg-popover px-3 py-2 text-xs text-popover-foreground shadow-lg">
      <p className="mb-1 font-semibold">
        {p.label} · {formatKg(p.collectedKg)}
      </p>
      {rows.map(([k, v, color]) => (
        <p key={k} className="flex items-center gap-2">
          <span
            className="h-2 w-2 rounded-full"
            style={{ background: color ?? "transparent" }}
            aria-hidden
          />
          <span className="text-muted-foreground">{k}</span>
          <span className="ml-auto pl-3 font-semibold tabular-nums">{v}</span>
        </p>
      ))}
    </div>
  );
}
