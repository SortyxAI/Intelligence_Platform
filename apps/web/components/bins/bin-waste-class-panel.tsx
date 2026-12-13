"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { Section, Segmented } from "@/components/ui/app-ui";
import type { HeaderTheme } from "@/lib/ui-theme";
import { EmptyState } from "@/components/ui/empty-state";
import { compareWasteClasses, wasteClassLabel } from "@sortyx/shared";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Tags } from "lucide-react";

/**
 * Waste classes for one bin: items per granular class (PLASTIC, METAL, ...) for today,
 * the last 7 or the last 30 days, plus a daily-total trend. Reads bin_waste_class_daily
 * (migration 019) under the caller's RLS and refreshes live. If the migration is not
 * applied yet, it shows a notice instead of failing the page.
 */

type Range = "today" | "7d" | "30d";
type Row = { count_date: string; waste_class: string; item_count: number };

const RANGE_DAYS: Record<Range, number> = { today: 1, "7d": 7, "30d": 30 };
// Kiosks count per IST day; show the same calendar day the device uses.
const IST_OFFSET_MIN = 330;

function istDateKey(offsetDays = 0): string {
  return new Date(Date.now() + IST_OFFSET_MIN * 60_000 - offsetDays * 86_400_000).toISOString().slice(0, 10);
}

export function BinWasteClassPanel({ binId, theme = "indigo" }: { binId: string; theme?: HeaderTheme }) {
  const supabase = useMemo(() => createClient(), []);
  const [range, setRange] = useState<Range>("today");
  const [rows, setRows] = useState<Row[]>([]);
  const [labels, setLabels] = useState<Record<string, string>>({});
  const [state, setState] = useState<"loading" | "ready" | "unavailable">("loading");

  const startDate = istDateKey(RANGE_DAYS[range] - 1);

  const load = useCallback(async () => {
    const { data, error } = await supabase
      .from("bin_waste_class_daily")
      .select("count_date, waste_class, item_count")
      .eq("bin_id", binId)
      .gte("count_date", istDateKey(29)) // always fetch 30 days; ranges filter client-side
      .order("count_date", { ascending: true })
      .limit(5000);
    if (error) {
      setState("unavailable");
      return;
    }
    setRows((data ?? []) as Row[]);
    setState("ready");
  }, [supabase, binId]);

  useEffect(() => {
    load();
    // Catalog labels (admin-renamed or auto-registered classes); optional.
    supabase
      .from("waste_classes")
      .select("code, label")
      .then(({ data }) => {
        if (data) setLabels(Object.fromEntries(data.map((c: { code: string; label: string }) => [c.code, c.label])));
      });
    const channel = supabase
      .channel(`bin-waste-class-${binId}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "bin_waste_class_daily", filter: `bin_id=eq.${binId}` },
        () => load(),
      )
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [supabase, binId, load]);

  const inRange = rows.filter((r) => r.count_date >= startDate);
  const byClass = new Map<string, number>();
  const byDay = new Map<string, number>();
  for (const r of inRange) {
    byClass.set(r.waste_class, (byClass.get(r.waste_class) ?? 0) + Number(r.item_count));
    byDay.set(r.count_date, (byDay.get(r.count_date) ?? 0) + Number(r.item_count));
  }
  const ranked = [...byClass.entries()]
    .filter(([, n]) => n > 0)
    .sort((a, b) => b[1] - a[1] || compareWasteClasses(a[0], b[0]));
  const total = ranked.reduce((s, [, n]) => s + n, 0);
  const max = ranked[0]?.[1] ?? 0;
  const label = (code: string) => labels[code] ?? wasteClassLabel(code);

  const days: { day: string; label: string; items: number }[] = [];
  if (range !== "today") {
    for (let i = RANGE_DAYS[range] - 1; i >= 0; i--) {
      const d = istDateKey(i);
      days.push({
        day: d,
        label: new Date(`${d}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" }),
        items: byDay.get(d) ?? 0,
      });
    }
  }

  return (
    <Section
      title="Waste Classes"
      description={
        state === "ready"
          ? `${total.toLocaleString("en-IN")} item${total === 1 ? "" : "s"} ${range === "today" ? "today (IST)" : `in the last ${RANGE_DAYS[range]} days`}`
          : "Items per material class"
      }
      icon={Tags}
      theme={theme}
      action={
        <Segmented<Range>
          value={range}
          onChange={setRange}
          ariaLabel="Waste class period"
          options={[
            { value: "today", label: "Today" },
            { value: "7d", label: "7 days" },
            { value: "30d", label: "30 days" },
          ]}
        />
      }
    >
      {state === "loading" ? (
        <div className="h-40 animate-pulse rounded-lg bg-muted/50" />
      ) : state === "unavailable" ? (
        <EmptyState
          icon={Tags}
          title="Waste class tracking not available"
          description="Apply database migration 019_waste_class_counts.sql to enable it."
          className="py-10"
        />
      ) : ranked.length === 0 ? (
        <EmptyState
          icon={Tags}
          title="No classified items yet"
          description={range === "today" ? "Counts appear after the first item is sorted today" : "No items in this period"}
          className="py-10"
        />
      ) : (
        <div className={range === "today" ? "" : "grid gap-6 lg:grid-cols-2"}>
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
                  <span className="w-20 text-right text-xs tabular-nums">
                    <span className="font-semibold">{n.toLocaleString("en-IN")}</span>
                    <span className="ml-1 text-muted-foreground">{pct.toFixed(0)}%</span>
                  </span>
                </li>
              );
            })}
          </ul>

          {range !== "today" && (
            <div className="h-56" aria-label="Items per day">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={days} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" strokeOpacity={0.6} vertical={false} />
                  <XAxis dataKey="label" tick={{ fontSize: 10 }} stroke="hsl(var(--muted-foreground))" axisLine={false} tickLine={false} minTickGap={16} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 10 }} stroke="hsl(var(--muted-foreground))" axisLine={false} tickLine={false} width={32} />
                  <Tooltip
                    cursor={{ fill: "hsl(var(--muted))", opacity: 0.4 }}
                    formatter={(v) => [`${v} items`, "Sorted"]}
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
