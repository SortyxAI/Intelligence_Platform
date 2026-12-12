"use client";

import { useEffect, useMemo, useState } from "react";
import {
  CartesianGrid,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Activity, Loader2 } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { FULL_THRESHOLD } from "@/lib/portal/bin-status";

/** Validated categorical slots (globals.css --series-N). Colour follows compartment index. */
export const seriesColor = (compartmentIndex: number) => `var(--series-${(compartmentIndex % 4) + 1})`;

type TelemetryRow = {
  recorded_at: string;
  fill_level: number | string | null;
  compartments: { index: number; fillLevel: number }[] | null;
};

type Series = { index: number; label: string };

const HOURS = 24;

/** 24 hourly buckets ending with the current hour; each value is the mean fill in that hour. */
function bucketize(rows: TelemetryRow[], series: Series[]) {
  const now = new Date();
  const end = new Date(now);
  end.setMinutes(0, 0, 0);
  const start = end.getTime() - (HOURS - 1) * 3600_000;

  const sums = Array.from({ length: HOURS }, () => new Map<number, { s: number; n: number }>());
  for (const r of rows) {
    const t = new Date(r.recorded_at).getTime();
    const h = Math.floor((t - start) / 3600_000);
    if (h < 0 || h >= HOURS) continue;
    const comps =
      Array.isArray(r.compartments) && r.compartments.length > 0
        ? r.compartments
        : r.fill_level != null
          ? [{ index: 0, fillLevel: Number(r.fill_level) }]
          : [];
    for (const c of comps) {
      if (typeof c?.fillLevel !== "number" || typeof c?.index !== "number") continue;
      const m = sums[h].get(c.index) ?? { s: 0, n: 0 };
      m.s += c.fillLevel;
      m.n += 1;
      sums[h].set(c.index, m);
    }
  }

  return sums.map((m, h) => {
    const at = new Date(start + h * 3600_000);
    const point: Record<string, number | string | null> = {
      hour: at.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false }),
      ts: at.getTime(),
    };
    for (const s of series) {
      const v = m.get(s.index);
      point[`c${s.index}`] = v ? Math.round((v.s / v.n) * 10) / 10 : null;
    }
    return point;
  });
}

export function BinDayChart({
  binId,
  series,
  refreshKey,
}: {
  binId: string;
  series: Series[];
  /** Changes whenever live telemetry arrives → re-fetch. */
  refreshKey?: number;
}) {
  const [rows, setRows] = useState<TelemetryRow[] | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const supabase = createClient();
      const since = new Date(Date.now() - HOURS * 3600_000).toISOString();
      // RLS restricts telemetry to the customer's own bins; binId comes from the scoped list.
      const { data, error } = await supabase
        .from("telemetry_events")
        .select("recorded_at, fill_level, compartments")
        .eq("bin_id", binId)
        .gte("recorded_at", since)
        .order("recorded_at", { ascending: false })
        .limit(1000);
      if (cancelled) return;
      if (error) setError(true);
      else {
        setError(false);
        setRows((data as TelemetryRow[]) ?? []);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [binId, refreshKey]);

  const data = useMemo(() => (rows ? bucketize(rows, series) : []), [rows, series]);
  const latest = useMemo(() => {
    const out: Record<number, number | null> = {};
    for (const s of series) {
      out[s.index] = null;
      for (let i = data.length - 1; i >= 0; i--) {
        const v = data[i][`c${s.index}`];
        if (typeof v === "number") {
          out[s.index] = v;
          break;
        }
      }
    }
    return out;
  }, [data, series]);
  const hasData = data.some((p) => series.some((s) => typeof p[`c${s.index}`] === "number"));

  return (
    <div className="rounded-xl border bg-card p-3 sm:p-4">
      <div className="mb-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <p className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          <Activity className="h-3.5 w-3.5" />
          Fill level · last 24 hours
        </p>
        {/* Legend doubles as direct labels: name + latest value in text ink. */}
        <ul className="flex flex-wrap gap-x-4 gap-y-1" aria-label="Compartments">
          {series.map((s) => (
            <li key={s.index} className="flex items-center gap-1.5 text-xs">
              <span className="h-0.5 w-4 rounded-full" style={{ background: seriesColor(s.index) }} aria-hidden />
              <span className="text-muted-foreground">{s.label}</span>
              <span className="font-semibold tabular-nums text-foreground">
                {latest[s.index] != null ? `${Math.round(latest[s.index]!)}%` : "—"}
              </span>
            </li>
          ))}
        </ul>
      </div>

      <div className="h-[220px] w-full">
        {rows === null && !error ? (
          <div className="flex h-full items-center justify-center gap-2 text-xs text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading readings…
          </div>
        ) : error ? (
          <div className="flex h-full items-center justify-center text-xs text-muted-foreground">
            Could not load readings.
          </div>
        ) : !hasData ? (
          <div className="flex h-full flex-col items-center justify-center gap-1 text-center">
            <p className="text-sm font-medium">No readings in the last 24 hours</p>
            <p className="text-xs text-muted-foreground">The chart fills in as this bin reports telemetry.</p>
          </div>
        ) : (
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={data} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
              <CartesianGrid vertical={false} stroke="hsl(var(--border))" strokeDasharray="0" />
              <XAxis
                dataKey="hour"
                interval={2}
                tickLine={false}
                axisLine={false}
                tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }}
              />
              <YAxis
                domain={[0, 100]}
                ticks={[0, 25, 50, 75, 100]}
                tickFormatter={(v) => `${v}%`}
                tickLine={false}
                axisLine={false}
                width={44}
                tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }}
              />
              <ReferenceLine
                y={FULL_THRESHOLD}
                stroke="hsl(var(--muted-foreground))"
                strokeDasharray="4 4"
                strokeOpacity={0.6}
                label={{
                  value: `Full ${FULL_THRESHOLD}%`,
                  position: "insideTopRight",
                  fontSize: 10,
                  fill: "hsl(var(--muted-foreground))",
                }}
              />
              <Tooltip
                cursor={{ stroke: "hsl(var(--muted-foreground))", strokeOpacity: 0.4 }}
                content={<ChartTooltip series={series} />}
              />
              {series.map((s) => (
                <Line
                  key={s.index}
                  type="monotone"
                  dataKey={`c${s.index}`}
                  name={s.label}
                  stroke={seriesColor(s.index)}
                  strokeWidth={2}
                  dot={false}
                  activeDot={{ r: 4, strokeWidth: 2, stroke: "hsl(var(--card))" }}
                  connectNulls
                  isAnimationActive={false}
                />
              ))}
            </LineChart>
          </ResponsiveContainer>
        )}
      </div>
    </div>
  );
}

function ChartTooltip({
  active,
  payload,
  label,
  series,
}: {
  active?: boolean;
  payload?: { dataKey: string; value: number | null }[];
  label?: string;
  series: Series[];
}) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-lg border bg-popover px-3 py-2 text-xs text-popover-foreground shadow-lg">
      <p className="mb-1 font-semibold">{label}</p>
      {series.map((s) => {
        const v = payload.find((p) => p.dataKey === `c${s.index}`)?.value;
        return (
          <p key={s.index} className="flex items-center gap-2">
            <span className="h-2 w-2 rounded-full" style={{ background: seriesColor(s.index) }} aria-hidden />
            <span className="text-muted-foreground">{s.label}</span>
            <span className="ml-auto pl-3 font-semibold tabular-nums">{v != null ? `${Math.round(v)}%` : "—"}</span>
          </p>
        );
      })}
    </div>
  );
}
