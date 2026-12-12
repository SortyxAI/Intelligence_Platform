"use client";

import { useCallback, useEffect, useState } from "react";
import { format, subDays, subMonths } from "date-fns";
import { toast } from "sonner";
import {
  Activity,
  BarChart3,
  Bell,
  CalendarRange,
  Download,
  FileSpreadsheet,
  FileText,
  Gauge,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/empty-state";
import { EnvironmentalImpact } from "@/components/environment/environmental-impact";
import { cn } from "@/lib/utils";
import { FULL_THRESHOLD, STATUS_META } from "@/lib/portal/bin-status";
import { FillBar, PageHeader, Section, Segmented, StatTile, onDarkButton } from "@/components/portal/portal-ui";

type Period = "daily" | "weekly" | "monthly" | "custom";

type ReportRow = {
  device_id: string;
  location: string;
  status: string;
  avg_fill_percent: number;
  telemetry_points: number;
};

type SummaryData = {
  rows: ReportRow[];
  alert_count: number;
  start_date: string;
  end_date: string;
};

const today = () => format(new Date(), "yyyy-MM-dd");

function presetStart(p: Period) {
  const now = new Date();
  if (p === "daily") return format(subDays(now, 1), "yyyy-MM-dd");
  if (p === "monthly") return format(subMonths(now, 1), "yyyy-MM-dd");
  return format(subDays(now, 7), "yyyy-MM-dd");
}

/** Reports page. The export API scopes the data server-side; `scope` only changes the wording. */
export function CustomerReports({
  binCount,
  customerName,
  scope = "customer",
}: {
  binCount: number;
  customerName: string | null;
  scope?: "customer" | "org";
}) {
  const org = scope === "org";
  const [period, setPeriod] = useState<Period>("weekly");
  const [startDate, setStartDate] = useState(presetStart("weekly"));
  const [endDate, setEndDate] = useState(today());
  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState<"csv" | "pdf" | null>(null);
  const [summary, setSummary] = useState<SummaryData | null>(null);

  const rangeInvalid = !startDate || !endDate || startDate > endDate;

  const params = useCallback(
    () => new URLSearchParams({ start_date: startDate, end_date: endDate }),
    [startDate, endDate]
  );

  const load = useCallback(async () => {
    if (rangeInvalid) return;
    setLoading(true);
    try {
      const res = await fetch(`/api/reports/export?format=json&${params()}`);
      if (!res.ok) throw new Error();
      setSummary(await res.json());
    } catch {
      toast.error("Could not load report data");
    } finally {
      setLoading(false);
    }
  }, [params, rangeInvalid]);

  // Load once on arrival so the page is never empty.
  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function choosePeriod(p: Period) {
    setPeriod(p);
    if (p !== "custom") {
      setStartDate(presetStart(p));
      setEndDate(today());
    }
  }

  async function exportReport(kind: "csv" | "pdf") {
    if (rangeInvalid) return;
    setExporting(kind);
    try {
      const res = await fetch(`/api/reports/export?format=${kind}&${params()}`);
      if (!res.ok) throw new Error();
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `sortyx-report-${startDate}_to_${endDate}.${kind}`;
      a.click();
      URL.revokeObjectURL(url);
      toast.success(`${kind.toUpperCase()} downloaded`);
    } catch {
      toast.error("Export failed. Please try again.");
    } finally {
      setExporting(null);
    }
  }

  const rows = summary?.rows ?? [];
  const points = rows.reduce((s, r) => s + r.telemetry_points, 0);
  const avgFill = rows.length ? Math.round(rows.reduce((s, r) => s + r.avg_fill_percent, 0) / rows.length) : 0;

  return (
    <div className="space-y-6 animate-fade-in">
      <PageHeader
        eyebrow="Insights"
        title="Reports"
        theme="indigo"
        description={`Performance, alerts and environmental impact for ${org ? "every bin in your organisation" : "your bins"}.`}
        actions={
          <Badge variant="outline" className="gap-1.5 border-white/15 bg-white/10 px-2.5 py-1 text-emerald-200">
            <ShieldCheck className="h-3.5 w-3.5" />
            {org ? "Organisation · " : customerName ? `${customerName} · ` : ""}
            {binCount} bin{binCount !== 1 ? "s" : ""}
            {org ? "" : " only"}
          </Badge>
        }
      />

      <Section title="Report Period" description="Choose a preset or a custom date range" icon={CalendarRange} theme="teal">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-end">
          <div className="space-y-2">
            <Label className="text-xs text-muted-foreground">Period</Label>
            <Segmented
              ariaLabel="Report period"
              value={period}
              onChange={choosePeriod}
              options={[
                { value: "daily", label: "24 hours" },
                { value: "weekly", label: "7 days" },
                { value: "monthly", label: "30 days" },
                { value: "custom", label: "Custom" },
              ]}
            />
          </div>
          <div className="grid flex-1 grid-cols-2 gap-3 sm:max-w-md">
            <div className="space-y-2">
              <Label htmlFor="rep-start" className="text-xs text-muted-foreground">
                Start date
              </Label>
              <Input
                id="rep-start"
                type="date"
                value={startDate}
                max={endDate || undefined}
                onChange={(e) => {
                  setStartDate(e.target.value);
                  setPeriod("custom");
                }}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="rep-end" className="text-xs text-muted-foreground">
                End date
              </Label>
              <Input
                id="rep-end"
                type="date"
                value={endDate}
                min={startDate || undefined}
                max={today()}
                onChange={(e) => {
                  setEndDate(e.target.value);
                  setPeriod("custom");
                }}
              />
            </div>
          </div>
          <Button onClick={load} disabled={loading || rangeInvalid} className="lg:ml-auto">
            {loading ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-1.5 h-4 w-4" />}
            Load data
          </Button>
        </div>
        {rangeInvalid && (
          <p className="mt-2 text-xs text-destructive">Start date must be on or before the end date.</p>
        )}
      </Section>

      <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
        <StatTile label="Bins in report" value={rows.length} icon={Trash2} tone="primary" />
        <StatTile label="Avg fill" value={`${avgFill}%`} icon={Gauge} tone={avgFill >= FULL_THRESHOLD ? "red" : avgFill >= 60 ? "amber" : "emerald"} emphasize />
        <StatTile label="Alerts raised" value={summary?.alert_count ?? 0} icon={Bell} tone="red" />
        <StatTile label="Data points" value={points.toLocaleString()} icon={Activity} tone="sky" />
      </div>

      <Section
        title="Bin Performance"
        theme="graphite"
        description={summary ? `${summary.start_date} → ${summary.end_date}` : "Load a period to see results"}
        icon={BarChart3}
        action={
          <div className="flex gap-2">
            <Button size="sm" variant="ghost" className={onDarkButton} disabled={!!exporting || rangeInvalid || rows.length === 0} onClick={() => exportReport("csv")}>
              {exporting === "csv" ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <FileSpreadsheet className="mr-1.5 h-4 w-4" />}
              CSV
            </Button>
            <Button size="sm" disabled={!!exporting || rangeInvalid || rows.length === 0} onClick={() => exportReport("pdf")}>
              {exporting === "pdf" ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <FileText className="mr-1.5 h-4 w-4" />}
              PDF
            </Button>
          </div>
        }
        contentClassName="p-0 sm:p-0"
      >
        {loading && !summary ? (
          <div className="flex items-center justify-center gap-2 py-14 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading…
          </div>
        ) : rows.length === 0 ? (
          <EmptyState icon={Download} title="No data for this period" description="Try a wider date range" className="py-12" />
        ) : (
          <div className={cn("overflow-x-auto transition-opacity", loading && "opacity-60")}>
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b bg-muted/30 text-left text-xs text-muted-foreground">
                  <th className="px-5 py-2.5 font-medium">Device</th>
                  <th className="px-3 py-2.5 font-medium">Location</th>
                  <th className="px-3 py-2.5 font-medium">Status</th>
                  <th className="w-48 px-3 py-2.5 font-medium">Avg fill</th>
                  <th className="px-5 py-2.5 text-right font-medium">Data points</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.device_id} className="border-b last:border-0 hover:bg-accent/30">
                    <td className="px-5 py-2.5 font-mono text-xs font-medium">{r.device_id}</td>
                    <td className="px-3 py-2.5 text-xs text-muted-foreground">{r.location || "—"}</td>
                    <td className="px-3 py-2.5 text-xs">{STATUS_META[r.status]?.label ?? r.status}</td>
                    <td className="px-3 py-2.5">
                      <div className="flex items-center gap-2">
                        <FillBar value={r.avg_fill_percent} className="w-24" />
                        <span
                          className={cn(
                            "text-xs tabular-nums",
                            r.avg_fill_percent >= FULL_THRESHOLD && "font-semibold text-red-700 dark:text-red-400"
                          )}
                        >
                          {r.avg_fill_percent}%
                        </span>
                      </div>
                    </td>
                    <td className="px-5 py-2.5 text-right text-xs tabular-nums">{r.telemetry_points}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>

      <EnvironmentalImpact themed themeIndex={0} />
    </div>
  );
}
