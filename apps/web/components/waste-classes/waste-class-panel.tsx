"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { Section, Segmented } from "@/components/ui/app-ui";
import type { HeaderTheme } from "@/lib/ui-theme";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { compareWasteClasses, wasteClassLabel } from "@sortyx/shared";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Tags } from "lucide-react";

/**
 * Waste classes: items per granular class (PLASTIC, METAL, ...) over a period, plus an
 * items-per-day (or per-month) trend. Shared by the bin detail page (one bin) and the
 * main dashboard (all bins the user can see).
 *
 * Reads bin_waste_class_daily (migration 019) under the caller's RLS: admins see their
 * organisation, customers their own bins. Refreshes live. If the migration is not applied,
 * it shows a notice instead of failing the page.
 */

export type WasteClassRange = "today" | "7d" | "30d" | "90d" | "custom";
type Row = { count_date: string; waste_class: string; item_count: number; bin_id?: string };

const PRESET_DAYS: Record<Exclude<WasteClassRange, "custom">, number> = { today: 1, "7d": 7, "30d": 30, "90d": 90 };
/** Longest custom range; keeps the fetch bounded. */
export const WASTE_CLASS_MAX_DAYS = 366;
/** Ranges longer than this chart per month instead of per day. */
const DAILY_CHART_MAX_DAYS = 92;
const PAGE = 1000; // PostgREST max rows per request
const MAX_ROWS = 200_000;
// Kiosks count per IST day; show the same calendar day the device uses.
const IST_OFFSET_MIN = 330;

export function istDateKey(offsetDays = 0): string {
  return new Date(Date.now() + IST_OFFSET_MIN * 60_000 - offsetDays * 86_400_000).toISOString().slice(0, 10);
}
function addDays(day: string, n: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
}
function daysBetween(start: string, end: string): number {
  return Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86_400_000) + 1;
}
function fmtDay(day: string, withYear = false): string {
  return new Date(`${day}T00:00:00Z`).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    ...(withYear ? { year: "numeric" } : {}),
    timeZone: "UTC",
  });
}

export function WasteClassPanel({
  binId,
  theme = "indigo",
  title = "Waste Classes",
  className,
}: {
  /** One bin; omit for every bin the user can see (aggregated). */
  binId?: string;
  theme?: HeaderTheme;
  title?: string;
  className?: string;
}) {
  const supabase = useMemo(() => createClient(), []);
  const aggregate = !binId;
  const [range, setRange] = useState<WasteClassRange>("today");
  const [customStart, setCustomStart] = useState(() => istDateKey(29));
  const [customEnd, setCustomEnd] = useState(() => istDateKey(0));
  const [rows, setRows] = useState<Row[]>([]);
  const [labels, setLabels] = useState<Record<string, string>>({});
  const [state, setState] = useState<"loading" | "ready" | "unavailable">("loading");
  const [truncated, setTruncated] = useState(false);
  const requestId = useRef(0);

  const today = istDateKey(0);
  const customError =
    range !== "custom"
      ? null
      : !customStart || !customEnd
        ? "Choose a start and end date."
        : customStart > customEnd
          ? "Start date must be on or before the end date."
          : customEnd > today
            ? "End date cannot be in the future."
            : daysBetween(customStart, customEnd) > WASTE_CLASS_MAX_DAYS
              ? `Choose at most ${WASTE_CLASS_MAX_DAYS} days.`
              : null;

  const { startDate, endDate } =
    range === "custom"
      ? { startDate: customStart, endDate: customEnd }
      : { startDate: istDateKey(PRESET_DAYS[range] - 1), endDate: today };
  const spanDays = daysBetween(startDate, endDate);

  const load = useCallback(async () => {
    if (customError) return;
    const id = ++requestId.current;
    const cols = aggregate ? "count_date, waste_class, item_count, bin_id" : "count_date, waste_class, item_count";
    const out: Row[] = [];
    let cut = false;
    for (let from = 0; ; from += PAGE) {
      let q = supabase
        .from("bin_waste_class_daily")
        .select(cols)
        .gte("count_date", startDate)
        .lte("count_date", endDate)
        .order("id", { ascending: true })
        .range(from, from + PAGE - 1);
      if (binId) q = q.eq("bin_id", binId);
      const { data, error } = await q;
      if (id !== requestId.current) return; // a newer request superseded this one
      if (error) {
        setState("unavailable");
        return;
      }
      out.push(...((data ?? []) as unknown as Row[]));
      if (!data || data.length < PAGE) break;
      if (out.length >= MAX_ROWS) {
        cut = true;
        break;
      }
    }
    setRows(out);
    setTruncated(cut);
    setState("ready");
  }, [supabase, binId, aggregate, startDate, endDate, customError]);

  useEffect(() => {
    load();
  }, [load]);

  // Catalog labels (admin-renamed or auto-registered classes); optional.
  useEffect(() => {
    supabase
      .from("waste_classes")
      .select("code, label")
      .then(({ data }) => {
        if (data) setLabels(Object.fromEntries(data.map((c: { code: string; label: string }) => [c.code, c.label])));
      });
  }, [supabase]);

  // Live refresh, only while the period includes today. Debounced: with many bins, updates
  // arrive in bursts.
  const loadRef = useRef(load);
  loadRef.current = load;
  const live = endDate >= today;
  useEffect(() => {
    if (!live) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const channel = supabase
      .channel(`waste-class-${binId ?? "all"}-${Math.random().toString(36).slice(2, 8)}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "bin_waste_class_daily",
          ...(binId ? { filter: `bin_id=eq.${binId}` } : {}),
        },
        () => {
          if (timer) clearTimeout(timer);
          timer = setTimeout(() => loadRef.current(), aggregate ? 1500 : 300);
        },
      )
      .subscribe();
    return () => {
      if (timer) clearTimeout(timer);
      supabase.removeChannel(channel);
    };
  }, [supabase, binId, aggregate, live]);

  const byClass = new Map<string, number>();
  const byDay = new Map<string, number>();
  const binsReporting = new Set<string>();
  for (const r of rows) {
    const n = Number(r.item_count) || 0;
    if (n <= 0) continue;
    byClass.set(r.waste_class, (byClass.get(r.waste_class) ?? 0) + n);
    byDay.set(r.count_date, (byDay.get(r.count_date) ?? 0) + n);
    if (r.bin_id) binsReporting.add(r.bin_id);
  }
  const ranked = [...byClass.entries()].sort((a, b) => b[1] - a[1] || compareWasteClasses(a[0], b[0]));
  const total = ranked.reduce((s, [, n]) => s + n, 0);
  const max = ranked[0]?.[1] ?? 0;
  const label = (code: string) => labels[code] ?? wasteClassLabel(code);

  const showTrend = spanDays > 1;
  const monthly = spanDays > DAILY_CHART_MAX_DAYS;
  const trend: { key: string; label: string; items: number }[] = [];
  if (showTrend) {
    if (monthly) {
      const byMonth = new Map<string, number>();
      for (const [d, n] of byDay) byMonth.set(d.slice(0, 7), (byMonth.get(d.slice(0, 7)) ?? 0) + n);
      for (let m = startDate.slice(0, 7); m <= endDate.slice(0, 7); ) {
        trend.push({
          key: m,
          label: new Date(`${m}-01T00:00:00Z`).toLocaleDateString("en-IN", { month: "short", year: "2-digit", timeZone: "UTC" }),
          items: byMonth.get(m) ?? 0,
        });
        const [y, mo] = m.split("-").map(Number);
        m = mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, "0")}`;
      }
    } else {
      for (let d = startDate; d <= endDate; d = addDays(d, 1)) {
        trend.push({ key: d, label: fmtDay(d), items: byDay.get(d) ?? 0 });
      }
    }
  }

  const periodText =
    range === "today"
      ? "today (IST)"
      : range === "custom"
        ? `${fmtDay(startDate, true)} – ${fmtDay(endDate, true)}`
        : `in the last ${PRESET_DAYS[range]} days`;
  const description =
    state !== "ready" || customError
      ? aggregate
        ? "Items per material class across all bins"
        : "Items per material class"
      : `${total.toLocaleString("en-IN")} item${total === 1 ? "" : "s"} ${periodText}${
          aggregate ? ` · ${binsReporting.size} bin${binsReporting.size === 1 ? "" : "s"} reporting` : ""
        }`;

  return (
    <Section
      title={title}
      description={description}
      icon={Tags}
      theme={theme}
      className={className}
    >
      {/* Period controls live in the body (readable on light card; wraps on mobile). */}
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <Segmented<WasteClassRange>
          value={range}
          onChange={setRange}
          ariaLabel="Waste class period"
          options={[
            { value: "today", label: "Today" },
            { value: "7d", label: "7 days" },
            { value: "30d", label: "30 days" },
            { value: "90d", label: "90 days" },
            { value: "custom", label: "Custom" },
          ]}
        />
      {range === "custom" && (
        <>
          <div className="space-y-1.5">
            <Label htmlFor={`wc-from-${binId ?? "all"}`} className="text-xs text-muted-foreground">
              From
            </Label>
            <Input
              id={`wc-from-${binId ?? "all"}`}
              type="date"
              className="h-9 w-40"
              value={customStart}
              max={customEnd || today}
              onChange={(e) => setCustomStart(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`wc-to-${binId ?? "all"}`} className="text-xs text-muted-foreground">
              To
            </Label>
            <Input
              id={`wc-to-${binId ?? "all"}`}
              type="date"
              className="h-9 w-40"
              value={customEnd}
              min={customStart || undefined}
              max={today}
              onChange={(e) => setCustomEnd(e.target.value)}
            />
          </div>
          {customError ? (
            <p className="pb-2 text-xs text-destructive">{customError}</p>
          ) : (
            <p className="pb-2 text-xs text-muted-foreground">
              {spanDays} day{spanDays === 1 ? "" : "s"} · IST dates
            </p>
          )}
        </>
      )}
      </div>

      {state === "loading" ? (
        <div className="h-40 animate-pulse rounded-lg bg-muted/50" />
      ) : state === "unavailable" ? (
        <EmptyState
          icon={Tags}
          title="Waste class tracking not available"
          description="Apply database migration 019_waste_class_counts.sql to enable it."
          className="py-10"
        />
      ) : customError ? null : ranked.length === 0 ? (
        <EmptyState
          icon={Tags}
          title="No classified items yet"
          description={range === "today" ? "Counts appear after the first item is sorted today" : "No items in this period"}
          className="py-10"
        />
      ) : (
        <div className={showTrend ? "grid gap-6 lg:grid-cols-2" : ""}>
          {/* Ranked bars: one hue (magnitude); the class name is the identity, in text. */}
          <ul className="space-y-1.5" aria-label="Items per waste class">
            {ranked.map(([code, n]) => {
              const pct = total > 0 ? (n / total) * 100 : 0;
              return (
                <li
                  key={code}
                  className="group grid grid-cols-[minmax(6.5rem,9rem)_1fr_auto] items-center gap-3 rounded-md px-1 py-0.5 hover:bg-muted/50"
                  title={`${label(code)}: ${n.toLocaleString("en-IN")} item${n === 1 ? "" : "s"} (${pct.toFixed(1)}%)`}
                >
                  <span className={`truncate text-xs font-medium ${code === "NONE" ? "italic text-muted-foreground" : ""}`}>
                    {label(code)}
                  </span>
                  <span className="h-2.5 overflow-hidden rounded-r bg-muted/60">
                    <span
                      className="block h-full rounded-r bg-primary/80 transition-[width] duration-500 group-hover:bg-primary"
                      style={{ width: `${Math.max((n / max) * 100, 2)}%` }}
                    />
                  </span>
                  <span className="w-24 text-right text-xs tabular-nums">
                    <span className="font-semibold">{n.toLocaleString("en-IN")}</span>
                    <span className="ml-1 text-muted-foreground">{pct.toFixed(0)}%</span>
                  </span>
                </li>
              );
            })}
            {truncated && (
              <li className="pt-1 text-[11px] text-muted-foreground">
                Showing the first {MAX_ROWS.toLocaleString("en-IN")} records; choose a shorter period for exact totals.
              </li>
            )}
          </ul>

          {showTrend && (
            <div className="h-56" aria-label={monthly ? "Items per month" : "Items per day"}>
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={trend} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" strokeOpacity={0.6} vertical={false} />
                  <XAxis dataKey="label" tick={{ fontSize: 10 }} stroke="hsl(var(--muted-foreground))" axisLine={false} tickLine={false} minTickGap={16} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 10 }} stroke="hsl(var(--muted-foreground))" axisLine={false} tickLine={false} width={40} />
                  <Tooltip
                    cursor={{ fill: "hsl(var(--muted))", opacity: 0.4 }}
                    formatter={(v) => [`${Number(v).toLocaleString("en-IN")} items`, "Sorted"]}
                    contentStyle={{
                      borderRadius: "8px",
                      border: "1px solid hsl(var(--border))",
                      background: "hsl(var(--card))",
                      color: "hsl(var(--foreground))",
                      fontSize: "12px",
                    }}
                  />
                  <Bar dataKey="items" fill="hsl(var(--primary))" fillOpacity={0.85} radius={[4, 4, 0, 0]} maxBarSize={28} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      )}
    </Section>
  );
}
