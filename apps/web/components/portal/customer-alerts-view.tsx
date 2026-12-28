"use client";

import { useCallback, useMemo, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import {
  AlertOctagon,
  Bell,
  BellRing,
  CheckCircle2,
  Eye,
  Loader2,
  MapPin,
  Search,
  ShieldAlert,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { EmptyState } from "@/components/ui/empty-state";
import { formatDate, formatRelativeTime, cn } from "@/lib/utils";
import { useLiveRefresh } from "@/lib/portal/use-live-refresh";
import { ALERT_LIMIT, ALERT_SELECT, binOf, type AlertRow } from "@/lib/portal/alerts";
import { NO_MATCH } from "@/lib/portal/no-match";
import { LiveIndicator, PageHeader, Section, Segmented, StatTile } from "@/components/portal/portal-ui";
import { onDarkButton } from "@/lib/ui-theme";

const SEVERITY: Record<string, { label: string; dot: string; border: string; rank: number }> = {
  critical: { label: "Critical", dot: "bg-red-500", border: "border-l-red-500", rank: 0 },
  high: { label: "High", dot: "bg-orange-500", border: "border-l-orange-500", rank: 1 },
  medium: { label: "Medium", dot: "bg-amber-500", border: "border-l-amber-500", rank: 2 },
  low: { label: "Low", dot: "bg-sky-500", border: "border-l-sky-500", rank: 3 },
};

type Status = "active" | "acknowledged" | "resolved" | "all";
type Sev = "all" | "critical" | "high" | "medium" | "low";

const isActive = (a: AlertRow) => !a.resolved_at;

/**
 * Alert Center. `scope="customer"` (default) is restricted to `binIds` on every read and
 * write; `scope="org"` is the admin console view across the organisation (RLS-bounded).
 */
export function CustomerAlertsView({
  binIds,
  initialAlerts,
  scope = "customer",
}: {
  binIds: string[];
  initialAlerts: AlertRow[];
  scope?: "customer" | "org";
}) {
  const org = scope === "org";
  const [alerts, setAlerts] = useState<AlertRow[]>(initialAlerts);
  const [status, setStatus] = useState<Status>("active");
  const [severity, setSeverity] = useState<Sev>("all");
  const [type, setType] = useState("all");
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);

  const ids = binIds.length > 0 ? binIds : [NO_MATCH];

  const load = useCallback(async () => {
    const supabase = createClient();
    let query = supabase.from("alerts").select(ALERT_SELECT);
    if (!org) query = query.in("bin_id", ids);
    const { data, error } = await query.order("created_at", { ascending: false }).limit(ALERT_LIMIT);
    if (!error) setAlerts((data as unknown as AlertRow[]) ?? []);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [org, ids.join(",")]);

  const { updatedAt } = useLiveRefresh(org ? null : binIds, {
    watch: [{ table: "alerts", column: "bin_id" }],
    onChange: load,
    debounceMs: 400,
  });

  async function update(alertIds: string[], action: "acknowledge" | "resolve") {
    if (alertIds.length === 0) return;
    setBusy(true);
    const supabase = createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    const now = new Date().toISOString();
    const patch =
      action === "acknowledge"
        ? { acknowledged_at: now, acknowledged_by: user?.id }
        : { resolved_at: now, resolved_by: user?.id };
    // Double-scoped: the alert ids AND the customer's own bins.
    let q = supabase.from("alerts").update(patch).in("id", alertIds);
    if (!org) q = q.in("bin_id", ids);
    const { error } = await q;
    setBusy(false);
    if (error) {
      toast.error(`Could not ${action} alert${alertIds.length > 1 ? "s" : ""}`);
      return;
    }
    toast.success(
      `${alertIds.length} alert${alertIds.length > 1 ? "s" : ""} ${action === "acknowledge" ? "acknowledged" : "resolved"}`
    );
    setSelected(new Set());
    load();
  }

  const active = alerts.filter(isActive);
  const stats = {
    active: active.length,
    critical: active.filter((a) => a.severity === "critical" || a.severity === "high").length,
    unacknowledged: active.filter((a) => !a.acknowledged_at).length,
    resolved7d: alerts.filter((a) => a.resolved_at && Date.now() - new Date(a.resolved_at).getTime() < 7 * 86400000).length,
  };

  const types = useMemo(() => Array.from(new Set(alerts.map((a) => a.alert_type))).sort(), [alerts]);

  const q = search.trim().toLowerCase();
  const filtered = alerts
    .filter((a) => {
      if (status === "active" && !isActive(a)) return false;
      if (status === "acknowledged" && !(isActive(a) && a.acknowledged_at)) return false;
      if (status === "resolved" && isActive(a)) return false;
      if (severity !== "all" && a.severity !== severity) return false;
      if (type !== "all" && a.alert_type !== type) return false;
      if (q) {
        const b = binOf(a);
        const hay = `${a.message} ${a.alert_type} ${b?.device_id ?? ""} ${b?.location_name ?? ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    })
    .sort((a, b) => {
      if (status !== "resolved") {
        const r = (SEVERITY[a.severity]?.rank ?? 9) - (SEVERITY[b.severity]?.rank ?? 9);
        if (r !== 0 && isActive(a) && isActive(b)) return r;
      }
      return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
    });

  const selectable = filtered.filter(isActive);
  const allSelected = selectable.length > 0 && selectable.every((a) => selected.has(a.id));

  function toggle(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  return (
    <div className="space-y-6 animate-fade-in">
      <PageHeader
        eyebrow="Monitoring"
        title="Alerts"
        theme="indigo"
        description={
          org
            ? "Alerts across every bin in your organisation — acknowledge to signal you're on it, resolve once handled."
            : "Alerts raised by your bins — acknowledge to signal you're on it, resolve once handled."
        }
        actions={<LiveIndicator updatedAt={updatedAt} />}
      />

      <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
        <StatTile label="Active" value={stats.active} icon={BellRing} tone="red" emphasize={stats.active > 0} />
        <StatTile label="Critical / High" value={stats.critical} icon={AlertOctagon} tone="amber" emphasize={stats.critical > 0} />
        <StatTile label="Unacknowledged" value={stats.unacknowledged} icon={ShieldAlert} tone="violet" />
        <StatTile label="Resolved (7 days)" value={stats.resolved7d} icon={CheckCircle2} tone="emerald" />
      </div>

      <Section
        title="Alert Center"
        description={`${filtered.length} alert${filtered.length !== 1 ? "s" : ""} shown`}
        icon={Bell}
        theme="teal"
        action={
          <Button variant="ghost" size="sm" asChild className={cn("h-8 text-xs", onDarkButton)}>
            <Link href={org ? "/alerts/settings" : "/portal/alerts/settings"}>
              <SlidersHorizontal className="h-3.5 w-3.5 sm:mr-1.5" />
              <span className="hidden sm:inline">Manage alerts</span>
              <span className="sr-only sm:hidden">Manage alerts</span>
            </Link>
          </Button>
        }
      >
        {/* Toolbar */}
        <div className="flex flex-col gap-3">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <Segmented
              ariaLabel="Filter by status"
              value={status}
              onChange={(v) => {
                setStatus(v);
                setSelected(new Set());
              }}
              options={[
                { value: "active", label: "Active", count: stats.active },
                { value: "acknowledged", label: "Acknowledged" },
                { value: "resolved", label: "Resolved" },
                { value: "all", label: "All", count: alerts.length },
              ]}
            />
            <div className="relative w-full lg:max-w-xs">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search message, bin or location…"
                className="h-9 pl-9 pr-8 text-sm"
                aria-label="Search alerts"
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

          <div className="flex flex-wrap items-center gap-1.5">
            {(["all", "critical", "high", "medium", "low"] as Sev[]).map((s) => (
              <Chip key={s} active={severity === s} onClick={() => setSeverity(s)}>
                {s !== "all" && <span className={cn("h-1.5 w-1.5 rounded-full", SEVERITY[s].dot)} />}
                {s === "all" ? "All severities" : SEVERITY[s].label}
              </Chip>
            ))}
            {types.length > 1 && <span className="mx-1 h-4 w-px bg-border" aria-hidden />}
            {types.length > 1 &&
              ["all", ...types].map((t) => (
                <Chip key={t} active={type === t} onClick={() => setType(t)}>
                  <span className="capitalize">{t === "all" ? "All types" : t.replace(/_/g, " ")}</span>
                </Chip>
              ))}
          </div>

          {/* Bulk bar */}
          {selectable.length > 0 && (
            <div
              className={cn(
                "flex flex-wrap items-center gap-2 rounded-lg border px-3 py-2 transition-colors",
                selected.size > 0 ? "border-primary/30 bg-primary/5" : "bg-muted/30"
              )}
            >
              <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-muted-foreground">
                <input
                  type="checkbox"
                  className="h-4 w-4 rounded border-input accent-[hsl(var(--primary))]"
                  checked={allSelected}
                  onChange={() =>
                    setSelected(allSelected ? new Set() : new Set(selectable.map((a) => a.id)))
                  }
                />
                {selected.size > 0 ? `${selected.size} selected` : "Select all"}
              </label>
              {selected.size > 0 && (
                <div className="ml-auto flex gap-2">
                  <Button size="sm" variant="outline" disabled={busy} onClick={() => update(Array.from(selected), "acknowledge")}>
                    <Eye className="mr-1.5 h-3.5 w-3.5" />
                    Acknowledge
                  </Button>
                  <Button size="sm" disabled={busy} onClick={() => update(Array.from(selected), "resolve")}>
                    {busy ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="mr-1.5 h-3.5 w-3.5" />}
                    Resolve
                  </Button>
                </div>
              )}
            </div>
          )}
        </div>

        {/* List */}
        <div className="mt-4 space-y-2">
          {filtered.length === 0 ? (
            <EmptyState
              icon={Bell}
              title={status === "active" ? "No active alerts" : "No alerts found"}
              description={status === "active" ? `All ${org ? "" : "your "}bins are operating normally` : "Try different filters"}
              className="py-12"
            />
          ) : (
            filtered.map((a) => {
              const sev = SEVERITY[a.severity] ?? SEVERITY.medium;
              const bin = binOf(a);
              const isSel = selected.has(a.id);
              const open = isActive(a);
              return (
                <article
                  key={a.id}
                  className={cn(
                    "rounded-lg border border-l-4 bg-background/50 p-3.5 transition-all sm:p-4",
                    sev.border,
                    isSel && "ring-2 ring-primary/30",
                    !open && "opacity-75"
                  )}
                >
                  <div className="flex items-start gap-3">
                    {open && (
                      <input
                        type="checkbox"
                        checked={isSel}
                        onChange={() => toggle(a.id)}
                        aria-label="Select alert"
                        className="mt-0.5 h-4 w-4 shrink-0 rounded border-input accent-[hsl(var(--primary))]"
                      />
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <Badge
                          variant={a.alert_type === "offline" || a.alert_type === "sensor_failure" ? "destructive" : "default"}
                          className="px-1.5 py-0 text-[10px] capitalize"
                        >
                          {a.alert_type.replace(/_/g, " ")}
                        </Badge>
                        <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                          <span className={cn("h-1.5 w-1.5 rounded-full", sev.dot)} />
                          {sev.label}
                        </span>
                        {open && a.acknowledged_at && (
                          <Badge variant="secondary" className="px-1.5 py-0 text-[10px]">
                            Acknowledged
                          </Badge>
                        )}
                        <span className="ml-auto text-xs text-muted-foreground" title={formatDate(a.created_at)}>
                          {formatRelativeTime(a.created_at)}
                        </span>
                      </div>
                      <p className="mt-1.5 text-sm text-foreground">{a.message}</p>
                      {bin && (
                        <Link
                          href={`/bins/${a.bin_id}`}
                          className="mt-1.5 inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-primary"
                        >
                          <span className="font-mono">{bin.device_id}</span>
                          {bin.location_name && (
                            <>
                              <MapPin className="ml-1 h-3 w-3" />
                              {bin.location_name}
                            </>
                          )}
                        </Link>
                      )}
                      {open ? (
                        <div className="mt-3 flex gap-2">
                          {!a.acknowledged_at && (
                            <Button size="sm" variant="outline" className="h-7 text-xs" disabled={busy} onClick={() => update([a.id], "acknowledge")}>
                              <Eye className="mr-1 h-3 w-3" />
                              Acknowledge
                            </Button>
                          )}
                          <Button size="sm" className="h-7 text-xs" disabled={busy} onClick={() => update([a.id], "resolve")}>
                            <CheckCircle2 className="mr-1 h-3 w-3" />
                            Resolve
                          </Button>
                        </div>
                      ) : (
                        <p className="mt-2 flex items-center gap-1 text-xs text-muted-foreground">
                          <CheckCircle2 className="h-3 w-3 text-emerald-600 dark:text-emerald-400" />
                          Resolved {formatRelativeTime(a.resolved_at)}
                        </p>
                      )}
                    </div>
                  </div>
                </article>
              );
            })
          )}
        </div>
      </Section>
    </div>
  );
}

function Chip({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        "inline-flex h-7 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        active
          ? "border-primary/40 bg-primary/10 text-primary"
          : "border-input bg-background text-muted-foreground hover:bg-accent hover:text-foreground"
      )}
    >
      {children}
    </button>
  );
}
