"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { DeleteButton } from "@/components/ui/delete-button";
import { cn, formatRelativeTime } from "@/lib/utils";
import { BIN_FILTERS, FULL_THRESHOLD, STATUS_META, isOffline, type BinFilter } from "@/lib/portal/bin-status";
import {
  FillBar,
  HeaderCount,
  PageHeader,
  Section,
  Segmented,
  StatusPill,
  TONES,
  fillTone,
  headerTheme,
  onDarkButton,
} from "@/components/ui/app-ui";
import {
  ArrowUpRight,
  Grid3X3,
  Layers,
  List,
  MapPin,
  Pencil,
  Plus,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Table2,
  Timer,
  Trash2,
  User,
  X,
} from "lucide-react";

type Bin = {
  id: string;
  device_id: string;
  status: string;
  serial_number: string | null;
  bin_type: string | null;
  location_name: string | null;
  last_seen_at: string | null;
  latest_fill_level: number | null;
  customers: { name: string } | { name: string }[] | null;
};

type Compartment = {
  label: string;
  current_fill_level: number;
  compartment_index: number;
  current_weight_kg: number;
  waste_count: number;
};


const FILTER_LABEL: Record<BinFilter, string> = {
  all: "All",
  full: "Full",
  active: "Online",
  offline: "Offline",
  unregistered: "Not connected",
  maintenance: "Maintenance",
  decommissioned: "Decommissioned",
};

const DEFAULT_LABELS: Record<string, string[]> = {
  one: ["Recyclable"],
  two: ["Recyclable", "Non-Recyclable"],
  three: ["Recyclable", "Non-Recyclable", "Food Waste"],
  four: ["Plastic", "General", "Paper", "Metal"],
};

const fill = (b: Bin) => b.latest_fill_level ?? 0;
const customerOf = (b: Bin) =>
  (Array.isArray(b.customers) ? b.customers[0]?.name : b.customers?.name) ?? null;
const typeLabel = (t: string | null) => ({ one: "1-bin", two: "2-bin", three: "3-bin", four: "4-bin" })[t ?? "two"] ?? "2-bin";

function matches(b: Bin, f: BinFilter) {
  if (f === "all") return true;
  if (f === "full") return fill(b) >= FULL_THRESHOLD;
  // "Offline" matches the dashboard KPI: offline or never connected.
  if (f === "offline") return isOffline({ status: b.status, latest_fill_level: b.latest_fill_level });
  return b.status === f;
}

export function BinListClient({
  bins,
  compartmentsByBin,
  authenticatedIds,
  canManage,
  initialFilter = "all",
}: {
  bins: Bin[];
  compartmentsByBin: Record<string, Compartment[]>;
  authenticatedIds: Set<string>;
  canManage: boolean;
  initialFilter?: BinFilter;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [search, setSearch] = useState("");
  const [view, setView] = useState<"grid" | "table">("grid");
  const [filter, setFilter] = useState<BinFilter>(initialFilter);

  function changeFilter(f: BinFilter) {
    setFilter(f);
    router.replace(f === "all" ? pathname : `${pathname}?filter=${f}`, { scroll: false });
  }

  const counts = useMemo(() => {
    const c = {} as Record<BinFilter, number>;
    for (const f of BIN_FILTERS) c[f] = bins.filter((b) => matches(b, f)).length;
    return c;
  }, [bins]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return bins.filter((b) => {
      if (!matches(b, filter)) return false;
      if (!q) return true;
      return [b.device_id, b.serial_number, b.location_name, customerOf(b)].some((v) => v?.toLowerCase().includes(q));
    });
  }, [bins, search, filter]);

  function getCompartments(bin: Bin): Compartment[] {
    const existing = compartmentsByBin[bin.id] ?? [];
    if (existing.length > 0) return existing.slice().sort((a, b) => a.compartment_index - b.compartment_index);
    return (DEFAULT_LABELS[bin.bin_type ?? "two"] ?? DEFAULT_LABELS.two).map((label, i) => ({
      label,
      compartment_index: i,
      current_fill_level: fill(bin),
      current_weight_kg: 0,
      waste_count: 0,
    }));
  }

  const online = bins.length - counts.offline;
  const filtering = search.trim() !== "" || filter !== "all";

  return (
    <div className="space-y-6 animate-fade-in">
      <PageHeader
        eyebrow="Fleet"
        title="Bins"
        theme="indigo"
        description={
          <span>
            {bins.length} bin{bins.length !== 1 ? "s" : ""} deployed · {online} online
            {counts.full > 0 && <span className="ml-1 text-amber-300">· {counts.full} full</span>}
          </span>
        }
        actions={
          canManage && (
            <Button asChild size="sm" className="bg-white text-slate-900 hover:bg-white/90">
              <Link href="/bins/new">
                <Plus className="mr-1.5 h-4 w-4" />
                Add bin
              </Link>
            </Button>
          )
        }
      />

      <Section
        id="bin-list"
        title="Filter & Search"
        description={`Showing ${filtered.length} of ${bins.length} bin${bins.length !== 1 ? "s" : ""}`}
        icon={SlidersHorizontal}
        theme="teal"
        action={
          <div className="flex items-center gap-1 rounded-lg bg-white/10 p-0.5 ring-1 ring-inset ring-white/15" role="tablist" aria-label="Layout">
            {(
              [
                ["grid", Grid3X3, "Card view"],
                ["table", List, "Table view"],
              ] as const
            ).map(([v, Icon, label]) => (
              <button
                key={v}
                type="button"
                role="tab"
                aria-selected={view === v}
                aria-label={label}
                title={label}
                onClick={() => setView(v)}
                className={cn(
                  "rounded-md p-1.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60",
                  view === v ? "bg-white text-slate-900" : "text-white/75 hover:bg-white/10 hover:text-white"
                )}
              >
                <Icon className="h-4 w-4" />
              </button>
            ))}
          </div>
        }
      >
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <Segmented
            ariaLabel="Filter bins"
            value={filter}
            onChange={changeFilter}
            options={BIN_FILTERS.map((f) => ({ value: f, label: FILTER_LABEL[f], count: counts[f] }))}
          />
          <div className="relative w-full lg:max-w-xs">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              placeholder="Search device, location, customer…"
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

      {filtered.length === 0 ? (
        <div className="rounded-xl border bg-card card-shadow">
          <EmptyState
            icon={Trash2}
            title={filtering ? "No bins match your filters" : "No bins deployed"}
            description={filtering ? "Try adjusting your search or filters" : "Create your first bin deployment"}
            action={
              !filtering && canManage ? (
                <Button asChild>
                  <Link href="/bins/new">
                    <Plus className="mr-1.5 h-4 w-4" />
                    Add bin
                  </Link>
                </Button>
              ) : undefined
            }
          />
        </div>
      ) : view === "grid" ? (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {filtered.map((bin, i) => (
            <BinTile
              key={bin.id}
              bin={bin}
              compartments={getCompartments(bin)}
              authenticated={authenticatedIds.has(bin.id)}
              canManage={canManage}
              theme={headerTheme(i)}
            />
          ))}
        </div>
      ) : (
        <Section
          title="Bin Table"
          description="Fill, status and last report for each bin"
          icon={Table2}
          theme="graphite"
          badge={<HeaderCount>{filtered.length}</HeaderCount>}
          contentClassName="p-0 sm:p-0"
        >
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px]">
              <thead>
                <tr className="border-b bg-muted/40 text-left text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                  <th className="px-4 py-3">Device ID</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Location</th>
                  <th className="px-4 py-3">Type</th>
                  <th className="px-4 py-3">Customer</th>
                  <th className="px-4 py-3">Last seen</th>
                  <th className="px-4 py-3 text-right">Fill</th>
                  {canManage && <th className="w-20 px-4 py-3 text-right">Actions</th>}
                </tr>
              </thead>
              <tbody>
                {filtered.map((bin) => {
                  const meta = STATUS_META[bin.status] ?? { label: bin.status, variant: "neutral" as const };
                  const f = fill(bin);
                  return (
                    <tr key={bin.id} className="border-b text-sm transition-colors last:border-0 hover:bg-accent/30">
                      <td className="px-4 py-3">
                        <Link href={`/bins/${bin.id}`} className="inline-flex items-center gap-1.5 font-mono text-xs font-semibold hover:text-primary">
                          {bin.device_id}
                          {authenticatedIds.has(bin.id) && (
                            <ShieldCheck className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" aria-label="Authenticated" />
                          )}
                        </Link>
                      </td>
                      <td className="px-4 py-3">
                        <Badge variant={meta.variant} className="text-[10px]">
                          {meta.label}
                        </Badge>
                      </td>
                      <td className="px-4 py-3 text-xs text-muted-foreground">{bin.location_name ?? "—"}</td>
                      <td className="px-4 py-3 text-xs">{typeLabel(bin.bin_type)}</td>
                      <td className="px-4 py-3 text-xs">{customerOf(bin) ?? <span className="text-muted-foreground">Unassigned</span>}</td>
                      <td className="px-4 py-3 text-xs text-muted-foreground">{bin.last_seen_at ? formatRelativeTime(bin.last_seen_at) : "—"}</td>
                      <td className="px-4 py-3 text-right">
                        <div className="flex items-center justify-end gap-2">
                          <FillBar value={f} className="w-16" />
                          <span className={cn("w-9 text-right text-xs font-semibold tabular-nums", f >= 60 && TONES[fillTone(f)].text)}>
                            {Math.round(f)}%
                          </span>
                        </div>
                      </td>
                      {canManage && (
                        <td className="px-4 py-3 text-right">
                          <div className="flex items-center justify-end gap-1">
                            <Button variant="ghost" size="icon-sm" asChild aria-label={`Edit ${bin.device_id}`}>
                              <Link href={`/bins/${bin.id}/edit`}>
                                <Pencil className="h-3.5 w-3.5" />
                              </Link>
                            </Button>
                            <DeleteButton
                              id={bin.id}
                              path="bins"
                              description={`Permanently delete bin ${bin.device_id} and all of its data: compartments, telemetry history, alerts, waste records and activity. This cannot be undone.`}
                            />
                          </div>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Section>
      )}
    </div>
  );
}

/* ----------------------------------------------------------------------------
 * Grid tile — same dark-header card language as the portal Bin Cards.
 * ------------------------------------------------------------------------- */
function BinTile({
  bin,
  compartments,
  authenticated,
  canManage,
  theme,
}: {
  bin: Bin;
  compartments: Compartment[];
  authenticated: boolean;
  canManage: boolean;
  theme: ReturnType<typeof headerTheme>;
}) {
  const f = fill(bin);
  const meta = STATUS_META[bin.status] ?? { label: bin.status, variant: "neutral" as const };
  const offline = isOffline({ status: bin.status, latest_fill_level: bin.latest_fill_level });
  const weight = compartments.reduce((s, c) => s + (Number(c.current_weight_kg) || 0), 0);

  return (
    <article className="group flex flex-col overflow-hidden rounded-xl border bg-card card-shadow transition-all duration-200 hover:-translate-y-0.5 hover:card-shadow-lg">
      <div className={cn("flex items-center justify-between gap-2 px-4 py-3 text-white", `hdr-${theme}`)}>
        <Link
          href={`/bins/${bin.id}`}
          className="flex min-w-0 items-center gap-2 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60"
        >
          <span className="truncate font-mono text-sm font-semibold text-white">{bin.device_id}</span>
          {authenticated && <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-emerald-300" aria-label="Authenticated" />}
          <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-white/50 transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5 group-hover:text-white" />
        </Link>
        <StatusPill status={bin.status} label={meta.label} />
      </div>

      <div className="flex flex-1 flex-col gap-4 p-4">
        <div className="flex items-end justify-between gap-3">
          <div>
            <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Overall fill</p>
            <p
              className={cn(
                "mt-0.5 text-2xl font-semibold leading-none tabular-nums",
                offline ? "text-muted-foreground" : f >= 60 ? TONES[fillTone(f)].text : "text-foreground"
              )}
            >
              {Math.round(f)}%
            </p>
          </div>
          <div className="text-right text-[11px] text-muted-foreground">
            <p className="tabular-nums">{weight.toLocaleString("en-IN", { maximumFractionDigits: 1 })} kg</p>
            <p>{typeLabel(bin.bin_type)}</p>
          </div>
        </div>
        <FillBar value={f} />

        <ul className="space-y-1.5">
          {compartments.map((c) => (
            <li key={c.compartment_index} className="flex items-center gap-2 text-xs">
              <span className="w-24 shrink-0 truncate text-muted-foreground" title={c.label}>
                {c.label}
              </span>
              <FillBar value={c.current_fill_level} className="h-1 flex-1" />
              <span className="w-9 shrink-0 text-right font-medium tabular-nums">{Math.round(c.current_fill_level)}%</span>
            </li>
          ))}
        </ul>

        <div className="mt-auto space-y-1 border-t pt-3 text-[11px] text-muted-foreground">
          <p className="flex items-center gap-1.5 truncate">
            <MapPin className="h-3 w-3 shrink-0" />
            {bin.location_name ?? "No location set"}
          </p>
          <div className="flex items-center justify-between gap-2">
            <span className="flex min-w-0 items-center gap-1.5 truncate">
              <User className="h-3 w-3 shrink-0" />
              {customerOf(bin) ?? "Unassigned"}
            </span>
            <span className="flex shrink-0 items-center gap-1">
              <Timer className="h-3 w-3" />
              {bin.last_seen_at ? formatRelativeTime(bin.last_seen_at) : "Never"}
            </span>
          </div>
        </div>
      </div>

      {canManage && (
        <div className="flex items-center justify-between gap-2 border-t bg-muted/30 px-4 py-2">
          <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
            <Layers className="h-3 w-3" />
            {compartments.length} compartment{compartments.length !== 1 ? "s" : ""}
          </span>
          <div className="flex items-center gap-1">
            <Button variant="ghost" size="icon-sm" asChild aria-label={`Edit ${bin.device_id}`}>
              <Link href={`/bins/${bin.id}/edit`}>
                <Pencil className="h-3.5 w-3.5" />
              </Link>
            </Button>
            <DeleteButton
              id={bin.id}
              path="bins"
              description={`Permanently delete bin ${bin.device_id} and all of its data: compartments, telemetry history, alerts, waste records and activity. This cannot be undone.`}
            />
          </div>
        </div>
      )}
    </article>
  );
}
