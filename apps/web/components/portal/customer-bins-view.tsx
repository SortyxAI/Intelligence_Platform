"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  BatteryMedium,
  CheckCircle2,
  ChevronsDownUp,
  ChevronsUpDown,
  Clock,
  ExternalLink,
  Hash,
  LayoutGrid,
  MapPin,
  Scale,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { formatPercent, formatRelativeTime, cn } from "@/lib/utils";
import {
  FULL_THRESHOLD,
  STATUS_META,
  fillOf,
  isFull,
  isOffline,
  matchesView,
  type BinView,
} from "@/lib/portal/bin-status";
import { computeImpact, effectiveLabel, formatKg } from "@/lib/impact/compartment-impact";
import { useLiveRefresh } from "@/lib/portal/use-live-refresh";
import {
  FillBar,
  HeaderCount,
  LiveIndicator,
  PageHeader,
  Section,
  Segmented,
  TONES,
  fillTone,
  headerTheme,
  onDarkButton,
} from "@/components/portal/portal-ui";
import { BinImpactStrip } from "@/components/portal/impact-panel";
import { BinDayChart, seriesColor } from "@/components/portal/bin-day-chart";

type Bin = {
  id: string;
  device_id: string;
  status: string;
  latest_fill_level: number | null;
  latest_battery: number | null;
  location_name: string | null;
  bin_type: string | null;
  last_seen_at: string | null;
};

export type Compartment = {
  label: string;
  current_fill_level: number;
  compartment_index: number;
  current_weight_kg: number;
  waste_count: number;
  classification?: Record<string, unknown> | null;
};

const VIEW_LABELS: Record<BinView, string> = { all: "All", full: "Full", offline: "Offline", online: "Online" };

export function CustomerBinsView({
  binIds,
  bins,
  compartmentsByBin,
  expectedLabels,
  initialView = "all",
}: {
  binIds: string[];
  bins: Bin[];
  compartmentsByBin: Record<string, Compartment[]>;
  expectedLabels: Record<string, string[]>;
  initialView?: BinView;
}) {
  const [view, setView] = useState<BinView>(initialView);
  const [search, setSearch] = useState("");
  // First bin expanded, the rest collapsed.
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set(bins[0] ? [bins[0].id] : []));
  const { updatedAt } = useLiveRefresh(binIds);
  const refreshKey = updatedAt?.getTime();

  // Follow KPI links that land on this page with a different ?view=.
  useEffect(() => setView(initialView), [initialView]);

  function changeView(v: BinView) {
    setView(v);
    const url = new URL(window.location.href);
    if (v === "all") url.searchParams.delete("view");
    else url.searchParams.set("view", v);
    url.hash = "bin-list";
    window.history.replaceState(window.history.state, "", url.toString());
  }

  function getCompartments(bin: Bin): Compartment[] {
    const existing = compartmentsByBin[bin.id];
    if (existing && existing.length > 0) {
      return [...existing]
        .sort((a, b) => a.compartment_index - b.compartment_index)
        .map((c) => ({ ...c, label: effectiveLabel(bin.bin_type, c) }));
    }
    const labels = expectedLabels[bin.bin_type ?? "two"] ?? expectedLabels.two;
    return labels.map((label, i) => ({
      label,
      compartment_index: i,
      current_fill_level: 0,
      current_weight_kg: 0,
      waste_count: 0,
    }));
  }

  const fullBins = useMemo(() => bins.filter(isFull).sort((a, b) => fillOf(b) - fillOf(a)), [bins]);
  const counts: Record<BinView, number> = {
    all: bins.length,
    full: fullBins.length,
    offline: bins.filter(isOffline).length,
    online: bins.filter((b) => !isOffline(b)).length,
  };

  const q = search.trim().toLowerCase();
  const filtered = bins.filter(
    (b) =>
      matchesView(b, view) &&
      (!q || b.device_id.toLowerCase().includes(q) || (b.location_name ?? "").toLowerCase().includes(q))
  );

  const totalCompartments = bins.reduce((sum, b) => sum + getCompartments(b).length, 0);
  const allExpanded = filtered.length > 0 && filtered.every((b) => expanded.has(b.id));
  const noneExpanded = filtered.every((b) => !expanded.has(b.id));

  function setOne(id: string, open: boolean) {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (open) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  return (
    <div className="space-y-6 animate-fade-in">
      <PageHeader
        eyebrow="Fleet"
        title="My Bins"
        theme="indigo"
        description={`${bins.length} bin${bins.length !== 1 ? "s" : ""} · ${totalCompartments} compartment${totalCompartments !== 1 ? "s" : ""}`}
        actions={<LiveIndicator updatedAt={updatedAt} />}
      />

      {/* ── Full bins ─────────────────────────────────────────────── */}
      <Section
        id="full-bins"
        title="Full Bins"
        theme="teal"
        description={
          fullBins.length > 0
            ? `${fullBins.length} bin${fullBins.length !== 1 ? "s" : ""} at or above ${FULL_THRESHOLD}% — schedule collection`
            : `No bins at or above ${FULL_THRESHOLD}%`
        }
        icon={AlertTriangle}
        className={cn(view === "full" && "ring-2 ring-amber-500/40")}
        badge={fullBins.length > 0 ? <HeaderCount>{fullBins.length}</HeaderCount> : null}
        contentClassName="p-2 sm:p-2"
      >
        {fullBins.length === 0 ? (
          <div className="flex items-center gap-3 rounded-lg px-3 py-4 text-sm text-muted-foreground">
            <CheckCircle2 className="h-5 w-5 text-emerald-600 dark:text-emerald-400" />
            All bins have capacity available.
          </div>
        ) : (
          <ul className="divide-y">
            {fullBins.map((b) => {
              const fill = fillOf(b);
              const hot = getCompartments(b).filter((c) => c.current_fill_level >= FULL_THRESHOLD);
              return (
                <li key={b.id}>
                  <button
                    type="button"
                    onClick={() => {
                      setOne(b.id, true);
                      document.getElementById(`bin-${b.id}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
                    }}
                    className="grid w-full grid-cols-[1fr_auto] items-center gap-x-4 gap-y-2 rounded-lg px-3 py-3 text-left transition-colors hover:bg-accent/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_auto]"
                  >
                    <div className="min-w-0">
                      <p className="truncate font-mono text-sm font-medium">{b.device_id}</p>
                      <p className="flex items-center gap-1 truncate text-xs text-muted-foreground">
                        <MapPin className="h-3 w-3 shrink-0" />
                        {b.location_name ?? "No location"}
                      </p>
                    </div>
                    <div className="order-last col-span-2 min-w-0 sm:order-none sm:col-span-1">
                      <FillBar value={fill} />
                      <p className="mt-1 truncate text-[11px] text-muted-foreground">
                        {hot.length > 0 ? `Full: ${hot.map((c) => c.label).join(", ")}` : "Overall fill"}
                      </p>
                    </div>
                    <span className={cn("text-right text-lg font-semibold tabular-nums", TONES[fillTone(fill)].text)}>
                      {formatPercent(fill)}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </Section>

      {/* ── Bin cards toolbar ─────────────────────────────────────── */}
      <Section
        id="bin-list"
        title="Bin Cards"
        theme="graphite"
        icon={LayoutGrid}
        description={
          view === "all" ? "Every bin assigned to you" : `Showing ${VIEW_LABELS[view].toLowerCase()} bins`
        }
        badge={<HeaderCount>{filtered.length}</HeaderCount>}
        action={
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant="ghost"
              className={onDarkButton}
              disabled={filtered.length === 0 || allExpanded}
              onClick={() => setExpanded(new Set(filtered.map((b) => b.id)))}
            >
              <ChevronsUpDown className="h-4 w-4 sm:mr-1.5" />
              <span className="hidden sm:inline">Expand all</span>
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className={onDarkButton}
              disabled={filtered.length === 0 || noneExpanded}
              onClick={() => setExpanded(new Set())}
            >
              <ChevronsDownUp className="h-4 w-4 sm:mr-1.5" />
              <span className="hidden sm:inline">Collapse all</span>
            </Button>
          </div>
        }
      >
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <Segmented
            ariaLabel="Filter bins by status"
            value={view}
            onChange={changeView}
            options={(["all", "full", "offline", "online"] as BinView[]).map((v) => ({
              value: v,
              label: VIEW_LABELS[v],
              count: counts[v],
            }))}
          />
          <div className="relative w-full sm:max-w-xs">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              placeholder="Search device or location…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="h-9 pl-9 pr-8 text-sm"
              aria-label="Search bins"
            />
            {search && (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => setSearch("")}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-muted-foreground hover:text-foreground"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>
      </Section>

      {/* ── Bin cards ─────────────────────────────────────────────── */}
      {filtered.length === 0 ? (
        <div className="rounded-xl border bg-card card-shadow">
          <EmptyState
            icon={Trash2}
            title={bins.length === 0 ? "No bins assigned" : "No bins match"}
            description={
              bins.length === 0 ? "Contact your administrator to get bins assigned" : "Try another filter or search term"
            }
            className="py-12"
          />
        </div>
      ) : (
        <div className="space-y-4">
          {filtered.map((bin, i) => (
            <BinCard
              key={bin.id}
              bin={bin}
              compartments={getCompartments(bin)}
              rawCompartments={compartmentsByBin[bin.id] ?? []}
              open={expanded.has(bin.id)}
              onOpenChange={(o) => setOne(bin.id, o)}
              theme={headerTheme(i)}
              refreshKey={refreshKey}
            />
          ))}
        </div>
      )}
    </div>
  );
}

/* ============================================================================
 * Bin Card
 * ========================================================================= */

const STATUS_DOT: Record<string, string> = {
  active: "bg-emerald-400",
  offline: "bg-red-400",
  unregistered: "bg-slate-400",
  maintenance: "bg-amber-400",
  decommissioned: "bg-slate-500",
};

const GRID_COLS: Record<number, string> = {
  1: "grid-cols-1",
  2: "grid-cols-1 sm:grid-cols-2",
  3: "grid-cols-1 sm:grid-cols-3",
  4: "grid-cols-1 sm:grid-cols-2 2xl:grid-cols-4",
};

function BinCard({
  bin,
  compartments,
  rawCompartments,
  open,
  onOpenChange,
  theme,
  refreshKey,
}: {
  bin: Bin;
  compartments: Compartment[];
  rawCompartments: Compartment[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  theme: ReturnType<typeof headerTheme>;
  refreshKey?: number;
}) {
  const fill = fillOf(bin);
  const offline = isOffline(bin);
  const meta = STATUS_META[bin.status] ?? { label: bin.status, variant: "neutral" as const };
  const weight = compartments.reduce((s, c) => s + (c.current_weight_kg || 0), 0);
  const items = compartments.reduce((s, c) => s + (c.waste_count || 0), 0);

  // Same engine and formula as the dashboard total — scoped to this bin only.
  const impact = useMemo(
    () => computeImpact([{ bin_type: bin.bin_type, compartments: rawCompartments }]),
    [bin.bin_type, rawCompartments]
  );
  const series = useMemo(
    () => compartments.map((c) => ({ index: c.compartment_index, label: c.label })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [compartments.map((c) => `${c.compartment_index}:${c.label}`).join("|")]
  );

  return (
    <div id={`bin-${bin.id}`} className="scroll-anchor">
      <Section
        theme={theme}
        collapsible
        open={open}
        onOpenChange={onOpenChange}
        icon={Trash2}
        title={<span className="font-mono">{bin.device_id}</span>}
        badge={
          <span className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-2 py-0.5 text-[10px] font-medium text-white/90 ring-1 ring-inset ring-white/15">
            <span className={cn("h-1.5 w-1.5 rounded-full", STATUS_DOT[bin.status] ?? "bg-slate-400")} />
            {meta.label}
          </span>
        }
        description={
          <span className="inline-flex items-center gap-1">
            <MapPin className="h-3 w-3" />
            {bin.location_name ?? "No location"} · {compartments.length} compartment{compartments.length !== 1 ? "s" : ""}
          </span>
        }
        action={
          <div className="flex items-center gap-2">
            <span
              className={cn(
                "hidden items-center gap-1 rounded-md bg-white/10 px-2 py-1 text-xs font-semibold tabular-nums text-white sm:inline-flex",
                !offline && fill >= FULL_THRESHOLD && "bg-red-500/25 text-red-100",
                !offline && fill >= 60 && fill < FULL_THRESHOLD && "bg-amber-500/25 text-amber-100"
              )}
              title="Overall fill"
            >
              {formatPercent(fill)}
            </span>
            <Button variant="ghost" size="icon-sm" asChild className={onDarkButton}>
              <Link href={`/bins/${bin.id}`} aria-label={`Open ${bin.device_id} details`}>
                <ExternalLink className="h-3.5 w-3.5" />
              </Link>
            </Button>
          </div>
        }
        contentClassName="space-y-4 bg-muted/10"
      >
        {/* Row 1 — overall stats + compartments */}
        <div className="grid gap-4 lg:grid-cols-[minmax(240px,280px)_1fr]">
          <div className="rounded-xl border bg-card p-4">
            <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Overall</p>
            <div className="mt-3 flex items-center gap-4">
              <FillGauge value={fill} muted={offline} />
              <div className="min-w-0 space-y-1">
                <p className="text-xs text-muted-foreground">Fill level</p>
                <p className={cn("text-xs font-medium", offline ? "text-muted-foreground" : TONES[fillTone(fill)].text)}>
                  {offline ? "Not reporting" : fill >= FULL_THRESHOLD ? "Needs collection" : fill >= 60 ? "Filling up" : "Capacity available"}
                </p>
              </div>
            </div>
            <dl className="mt-4 grid grid-cols-2 gap-2">
              <MiniStat icon={Scale} label="Weight" value={formatKg(weight)} />
              <MiniStat icon={Hash} label="Items" value={items.toLocaleString()} />
              <MiniStat
                icon={BatteryMedium}
                label="Battery"
                value={bin.latest_battery != null ? `${Math.round(Number(bin.latest_battery))}%` : "—"}
              />
              <MiniStat
                icon={Clock}
                label="Last seen"
                value={bin.last_seen_at ? formatRelativeTime(bin.last_seen_at) : "Never"}
              />
            </dl>
          </div>

          <div className={cn("grid gap-3", GRID_COLS[Math.min(compartments.length, 4)] ?? GRID_COLS[4])}>
            {compartments.map((c) => (
              <CompartmentBox key={c.compartment_index} c={c} />
            ))}
          </div>
        </div>

        {/* Row 2 — 24h graph, full width (mounted only while open) */}
        {open && <BinDayChart binId={bin.id} series={series} refreshKey={refreshKey} />}

        {/* Row 3 — this bin's CO₂ / value */}
        <BinImpactStrip impact={impact} />
      </Section>
    </div>
  );
}

function CompartmentBox({ c }: { c: Compartment }) {
  const fill = Math.max(0, Math.min(100, c.current_fill_level));
  const full = fill >= FULL_THRESHOLD;
  return (
    <div className={cn("flex flex-col rounded-xl border bg-card p-3", full && "border-red-500/40")}>
      <div className="flex items-center justify-between gap-2">
        <p className="flex min-w-0 items-center gap-2 text-sm font-medium">
          <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: seriesColor(c.compartment_index) }} aria-hidden />
          <span className="truncate">{c.label}</span>
        </p>
        {full && (
          <span className="inline-flex shrink-0 items-center gap-1 rounded bg-red-50 px-1.5 py-0.5 text-[10px] font-medium text-red-700 dark:bg-red-500/15 dark:text-red-400">
            <AlertTriangle className="h-3 w-3" /> Full
          </span>
        )}
      </div>
      <div className="mt-3 flex flex-1 items-stretch gap-3">
        <div
          className="relative min-h-[96px] w-7 shrink-0 overflow-hidden rounded-md border bg-muted/50"
          role="progressbar"
          aria-label={`${c.label} fill`}
          aria-valuenow={Math.round(fill)}
          aria-valuemin={0}
          aria-valuemax={100}
        >
          <div
            className={cn("absolute inset-x-0 bottom-0 transition-[height] duration-700", TONES[fillTone(fill)].bar)}
            style={{ height: `${fill}%` }}
          />
          <div className="absolute inset-x-0 border-t border-dashed border-foreground/30" style={{ bottom: `${FULL_THRESHOLD}%` }} />
        </div>
        <div className="flex min-w-0 flex-1 flex-col justify-between gap-3">
          <div className="grid grid-cols-3 gap-2">
            <CellStat label="Fill" value={formatPercent(fill)} tone={TONES[fillTone(fill)].text} />
            <CellStat label="Weight" value={formatKg(c.current_weight_kg || 0)} />
            <CellStat label="Items" value={(c.waste_count || 0).toLocaleString()} />
          </div>
          <div>
            <div className="mb-1 flex items-center justify-between text-[11px] text-muted-foreground">
              <span>{full ? "Over full threshold" : "Space until full"}</span>
              <span className="font-medium tabular-nums text-foreground">
                {full ? `+${Math.round(fill - FULL_THRESHOLD)}%` : `${Math.round(FULL_THRESHOLD - fill)}%`}
              </span>
            </div>
            <FillBar value={fill} />
          </div>
        </div>
      </div>
    </div>
  );
}

function CellStat({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return (
    <div className="flex min-w-0 flex-col justify-center rounded-lg bg-muted/40 px-2 py-2 text-center">
      <span className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">{label}</span>
      <span className={cn("mt-0.5 truncate text-sm font-semibold tabular-nums", tone ?? "text-foreground")}>{value}</span>
    </div>
  );
}

function MiniStat({ icon: Icon, label, value }: { icon: React.ComponentType<{ className?: string }>; label: string; value: string }) {
  return (
    <div className="rounded-lg bg-muted/40 px-2.5 py-2">
      <dt className="flex items-center gap-1 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
        <Icon className="h-3 w-3" />
        {label}
      </dt>
      <dd className="mt-0.5 truncate text-sm font-semibold tabular-nums">{value}</dd>
    </div>
  );
}

function FillGauge({ value, muted }: { value: number; muted?: boolean }) {
  const v = Math.max(0, Math.min(100, value));
  const r = 30;
  const c = 2 * Math.PI * r;
  const color = muted ? "hsl(var(--muted-foreground))" : `rgb(var(--gauge-${fillTone(v)}))`;
  return (
    <div className="relative h-20 w-20 shrink-0">
      <svg viewBox="0 0 80 80" className="h-full w-full -rotate-90" aria-hidden>
        <circle cx="40" cy="40" r={r} fill="none" stroke="hsl(var(--muted))" strokeWidth="8" />
        <circle
          cx="40"
          cy="40"
          r={r}
          fill="none"
          stroke={color}
          strokeWidth="8"
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={c * (1 - v / 100)}
          className="transition-[stroke-dashoffset] duration-700"
        />
      </svg>
      <span className="absolute inset-0 flex items-center justify-center text-lg font-semibold tabular-nums">
        {Math.round(v)}%
      </span>
    </div>
  );
}
