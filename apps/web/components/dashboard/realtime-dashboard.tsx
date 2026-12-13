"use client";

import { useEffect, useState, useCallback, useMemo } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { createClient } from "@/lib/supabase/client";
import { BinMap, type BinMapMarker } from "@/components/maps/bin-map";
import { WasteClassPanel } from "@/components/waste-classes/waste-class-panel";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { formatRelativeTime, cn } from "@/lib/utils";
import { FULL_THRESHOLD } from "@/lib/portal/bin-status";
import {
  FleetFillStrip,
  HeaderCount,
  LiveIndicator,
  PageHeader,
  Section,
  StatTile,
  TONES,
  fillTone,
  onDarkButton,
} from "@/components/ui/app-ui";
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Bell,
  BellRing,
  CheckCircle2,
  ChevronDown,
  Clock,
  Eye,
  IndianRupee,
  Leaf,
  MapPin,
  Radio,
  RefreshCw,
  Recycle,
  ShieldCheck,
  Trash2,
  Users,
  WifiOff,
} from "lucide-react";

type BinRef = { device_id: string } | { device_id: string }[] | null;

type Alert = {
  id: string;
  alert_type: string;
  severity: string;
  message: string;
  created_at: string;
  acknowledged_at: string | null;
  resolved_at: string | null;
  bins: BinRef;
};

type ActivityRow = {
  id: string;
  action: string;
  details: Record<string, unknown>;
  created_at: string;
  bins: BinRef;
};

type Kpis = {
  totalBins: number;
  fullBins: number;
  activeAlerts: number;
  offlineBins: number;
  authenticatedBins: number;
};

type EnvKpis = {
  totalWeightKg: number;
  totalCo2eAvoidedKg: number;
  totalEstimatedValueInr: number;
};

const deviceOf = (b: BinRef) => (Array.isArray(b) ? b[0]?.device_id : b?.device_id);

const SEVERITY_DOT: Record<string, string> = {
  critical: "bg-red-500",
  high: "bg-orange-500",
  medium: "bg-amber-500",
  low: "bg-sky-500",
};

const ALERT_SELECT = "id, alert_type, severity, message, created_at, acknowledged_at, resolved_at, bins(device_id)";
const ACTIVITY_SELECT = "id, action, details, created_at, bins(device_id)";
const ALERTS_SHOWN = 8;
const ACTIVITY_LIMIT = 30;
const ACTIVITY_STEP = 5;

const fmtKg = (n: number) => `${n.toLocaleString("en-IN", { maximumFractionDigits: 1 })} kg`;
const fmtInr = (n: number) => `₹${n.toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;

export function RealtimeDashboard({
  initialBins,
  initialKpis,
  initialEnvKpis,
  initialAlerts,
  initialActivity,
}: {
  initialBins: BinMapMarker[];
  initialKpis: Kpis;
  initialEnvKpis: EnvKpis;
  initialAlerts: Alert[];
  initialActivity: ActivityRow[];
}) {
  const [bins, setBins] = useState(initialBins);
  const [kpis, setKpis] = useState(initialKpis);
  const [envKpis, setEnvKpis] = useState(initialEnvKpis);
  const [alerts, setAlerts] = useState(initialAlerts);
  const [activity, setActivity] = useState(initialActivity);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [busyAlert, setBusyAlert] = useState<string | null>(null);
  const [activityShown, setActivityShown] = useState(ACTIVITY_STEP);
  const supabase = useMemo(() => createClient(), []);

  useEffect(() => setLastUpdated(new Date()), []);

  const refreshData = useCallback(async () => {
    setRefreshing(true);
    const [{ data: binData }, { count: alertCount }, { count: authCount }, { data: alertData }, { data: actData }] =
      await Promise.all([
        supabase
          .from("bins")
          .select("id, device_id, latitude, longitude, status, latest_fill_level, location_name, customers(name)"),
        supabase.from("alerts").select("*", { count: "exact", head: true }).is("resolved_at", null),
        supabase.from("bins").select("*", { count: "exact", head: true }).not("api_key", "is", null),
        supabase
          .from("alerts")
          .select(ALERT_SELECT)
          .is("resolved_at", null)
          .order("created_at", { ascending: false })
          .limit(ALERTS_SHOWN),
        supabase.from("activity_log").select(ACTIVITY_SELECT).order("created_at", { ascending: false }).limit(ACTIVITY_LIMIT),
      ]);

    if (binData) {
      setBins(
        binData.map((b) => ({
          id: b.id,
          device_id: b.device_id,
          latitude: b.latitude,
          longitude: b.longitude,
          status: b.status,
          latest_fill_level: b.latest_fill_level,
          location_name: b.location_name,
          customer_name: (b.customers as unknown as { name: string } | null)?.name ?? null,
        })) as BinMapMarker[]
      );
    }

    setKpis({
      totalBins: binData?.length ?? 0,
      fullBins: binData?.filter((b) => (b.latest_fill_level ?? 0) >= FULL_THRESHOLD).length ?? 0,
      activeAlerts: alertCount ?? 0,
      offlineBins: binData?.filter((b) => b.status === "offline" || b.status === "unregistered").length ?? 0,
      authenticatedBins: authCount ?? 0,
    });
    if (alertData) setAlerts(alertData as unknown as Alert[]);
    if (actData) setActivity(actData as unknown as ActivityRow[]);

    setLastUpdated(new Date());
    setRefreshing(false);
  }, [supabase]);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    // Debounced so a burst of telemetry produces one refresh.
    const schedule = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(refreshData, 600);
    };
    const channel = supabase
      .channel("dashboard-realtime")
      .on("postgres_changes", { event: "*", schema: "public", table: "bins" }, schedule)
      .on("postgres_changes", { event: "*", schema: "public", table: "alerts" }, schedule)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "telemetry_events" }, schedule)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "activity_log" }, schedule)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "waste_records" }, (payload) => {
        const row = payload.new as {
          weight_kg: number | null;
          co2e_avoided_kg: number | null;
          estimated_value_inr: number | null;
        };
        setEnvKpis((prev) => ({
          totalWeightKg: prev.totalWeightKg + (Number(row.weight_kg) || 0),
          totalCo2eAvoidedKg: prev.totalCo2eAvoidedKg + (row.co2e_avoided_kg != null ? Number(row.co2e_avoided_kg) : 0),
          totalEstimatedValueInr:
            prev.totalEstimatedValueInr + (row.estimated_value_inr != null ? Number(row.estimated_value_inr) : 0),
        }));
      })
      .subscribe();
    return () => {
      if (timer) clearTimeout(timer);
      supabase.removeChannel(channel);
    };
  }, [supabase, refreshData]);

  async function updateAlert(id: string, action: "acknowledge" | "resolve") {
    setBusyAlert(id);
    const {
      data: { user },
    } = await supabase.auth.getUser();
    const now = new Date().toISOString();
    const patch =
      action === "acknowledge" ? { acknowledged_at: now, acknowledged_by: user?.id } : { resolved_at: now, resolved_by: user?.id };
    const { error } = await supabase.from("alerts").update(patch).eq("id", id);
    setBusyAlert(null);
    if (error) {
      toast.error(`Could not ${action} alert`);
      return;
    }
    toast.success(action === "acknowledge" ? "Alert acknowledged" : "Alert resolved");
    refreshData();
  }

  const fills = bins.map((b) => b.latest_fill_level ?? 0);
  const avgFill = fills.length ? Math.round(fills.reduce((s, f) => s + f, 0) / fills.length) : 0;

  const byCustomer = useMemo(() => {
    const map = new Map<string, BinMapMarker[]>();
    for (const b of bins) {
      const name = b.customer_name ?? "Unassigned";
      map.set(name, [...(map.get(name) ?? []), b]);
    }
    return Array.from(map.entries())
      .map(([name, list]) => ({
        name,
        bins: list.slice().sort((a, b) => a.device_id.localeCompare(b.device_id)),
        full: list.filter((b) => (b.latest_fill_level ?? 0) >= FULL_THRESHOLD).length,
        avg: Math.round(list.reduce((s, b) => s + (b.latest_fill_level ?? 0), 0) / list.length),
      }))
      .sort((a, b) => (a.name === "Unassigned" ? 1 : b.name === "Unassigned" ? -1 : a.name.localeCompare(b.name)));
  }, [bins]);

  const customerCount = byCustomer.filter((c) => c.name !== "Unassigned").length;

  return (
    <div className="space-y-6 animate-fade-in">
      <PageHeader
        eyebrow="Admin Console"
        title="Operations Dashboard"
        theme="indigo"
        description={
          <span>
            {kpis.totalBins} bin{kpis.totalBins !== 1 ? "s" : ""} across {customerCount} customer
            {customerCount !== 1 ? "s" : ""} · average fill{" "}
            <span className="font-medium tabular-nums text-white">{avgFill}%</span>
            {kpis.fullBins > 0 && (
              <span className="ml-1 text-amber-300">
                · {kpis.fullBins} need{kpis.fullBins === 1 ? "s" : ""} collection
              </span>
            )}
          </span>
        }
        actions={
          <>
            <LiveIndicator updatedAt={lastUpdated} />
            <Button
              variant="ghost"
              size="sm"
              onClick={refreshData}
              disabled={refreshing}
              className={cn("h-7 text-xs", onDarkButton)}
              aria-label="Refresh dashboard"
            >
              <RefreshCw className={cn("mr-1.5 h-3.5 w-3.5", refreshing && "animate-spin")} />
              Refresh
            </Button>
          </>
        }
      >
        <FleetFillStrip
          bins={bins.map((b) => ({ id: b.id, device_id: b.device_id, fill: b.latest_fill_level ?? 0 }))}
          fullThreshold={FULL_THRESHOLD}
          emptyText="No bins deployed yet."
        />
      </PageHeader>

      {/* KPIs — each tile links to the view that explains it */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 xl:grid-cols-5">
        <StatTile label="Total Bins" value={kpis.totalBins} icon={Trash2} tone="primary" href="/bins" hint={`${kpis.totalBins - kpis.offlineBins} online`} />
        <StatTile
          label="Full Bins"
          value={kpis.fullBins}
          icon={AlertTriangle}
          tone="amber"
          emphasize={kpis.fullBins > 0}
          href="/bins?filter=full"
          hint={`Fill ≥ ${FULL_THRESHOLD}%`}
        />
        <StatTile
          label="Active Alerts"
          value={kpis.activeAlerts}
          icon={Bell}
          tone="red"
          emphasize={kpis.activeAlerts > 0}
          href="/alerts"
          hint={kpis.activeAlerts > 0 ? "Needs attention" : "All clear"}
        />
        <StatTile
          label="Offline"
          value={kpis.offlineBins}
          icon={WifiOff}
          tone="slate"
          emphasize={kpis.offlineBins > 0}
          href="/bins?filter=offline"
          hint="Offline or not connected"
        />
        <StatTile
          label="Authenticated"
          value={kpis.authenticatedBins}
          icon={ShieldCheck}
          tone="emerald"
          href="/admin/bin-auth"
          hint={`${Math.max(kpis.totalBins - kpis.authenticatedBins, 0)} without credentials`}
        />
      </div>

      <Section
        id="impact"
        title="Environmental Impact"
        description="All-time totals from recorded waste across the organisation"
        icon={Leaf}
        theme="teal"
        action={
          <Button variant="ghost" size="sm" asChild className={cn("text-xs", onDarkButton)}>
            <Link href="/reports">
              Reports <ArrowRight className="ml-1 h-3.5 w-3.5" />
            </Link>
          </Button>
        }
      >
        <div className="grid gap-3 sm:grid-cols-3 sm:gap-4">
          <StatTile label="Total Waste" value={fmtKg(envKpis.totalWeightKg)} icon={Recycle} tone="sky" hint="All recorded material" />
          <StatTile
            label="CO₂ Saved"
            value={fmtKg(envKpis.totalCo2eAvoidedKg)}
            icon={Leaf}
            tone="emerald"
            emphasize
            hint="CO₂e avoided by recycling"
          />
          <StatTile
            label="Material Value"
            value={fmtInr(envKpis.totalEstimatedValueInr)}
            icon={IndianRupee}
            tone="violet"
            hint="Indicative recovery value"
          />
        </div>
      </Section>

      <div className="grid gap-6 lg:grid-cols-5">
        <Section
          className="lg:col-span-3"
          title="Live Map"
          description="Position and fill status of every bin"
          icon={MapPin}
          theme="graphite"
          badge={<HeaderCount>{bins.length}</HeaderCount>}
          contentClassName="p-0 sm:p-0"
          action={
            <Button variant="ghost" size="sm" asChild className={cn("text-xs", onDarkButton)}>
              <Link href="/bins">
                All bins <ArrowRight className="ml-1 h-3.5 w-3.5" />
              </Link>
            </Button>
          }
        >
          <div className="relative h-[420px] overflow-hidden rounded-b-xl">
            {bins.length === 0 ? (
              <div className="flex h-full items-center justify-center bg-muted/20">
                <EmptyState icon={MapPin} title="No bins on map" description="Deploy bins to see them here" className="py-8" />
              </div>
            ) : (
              <BinMap markers={bins} />
            )}
          </div>
        </Section>

        <Section
          className="lg:col-span-2"
          title="Active Alerts"
          description={kpis.activeAlerts > 0 ? `${kpis.activeAlerts} unresolved` : "Nothing needs attention"}
          icon={BellRing}
          theme="indigo"
          action={
            <Button variant="ghost" size="sm" asChild className={cn("text-xs", onDarkButton)}>
              <Link href="/alerts">
                View all <ArrowRight className="ml-1 h-3.5 w-3.5" />
              </Link>
            </Button>
          }
          contentClassName="p-2 sm:p-2"
        >
          <div className="max-h-[404px] space-y-1 overflow-y-auto">
            {alerts.length === 0 ? (
              <EmptyState icon={Bell} title="No active alerts" description="All bins are operating normally" className="py-10" />
            ) : (
              alerts.map((a) => (
                <div key={a.id} className="flex items-start gap-3 rounded-lg p-3 transition-colors hover:bg-accent/50">
                  <span className={cn("mt-1.5 h-2 w-2 shrink-0 rounded-full", SEVERITY_DOT[a.severity] ?? "bg-amber-500")} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <Badge variant="neutral" className="px-1.5 py-0 text-[10px] capitalize">
                        {a.alert_type.replace(/_/g, " ")}
                      </Badge>
                      {deviceOf(a.bins) && (
                        <span className="truncate font-mono text-[11px] text-muted-foreground">{deviceOf(a.bins)}</span>
                      )}
                      <span className="ml-auto shrink-0 text-[10px] text-muted-foreground">{formatRelativeTime(a.created_at)}</span>
                    </div>
                    <p className="mt-1 line-clamp-2 text-xs text-foreground">{a.message}</p>
                    <div className="mt-2 flex gap-1.5">
                      {!a.acknowledged_at ? (
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-6 px-2 text-[11px]"
                          disabled={busyAlert === a.id}
                          onClick={() => updateAlert(a.id, "acknowledge")}
                        >
                          <Eye className="mr-1 h-3 w-3" />
                          Acknowledge
                        </Button>
                      ) : (
                        <Badge variant="secondary" className="h-6 px-2 text-[10px]">
                          Acknowledged
                        </Badge>
                      )}
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-6 px-2 text-[11px]"
                        disabled={busyAlert === a.id}
                        onClick={() => updateAlert(a.id, "resolve")}
                      >
                        <CheckCircle2 className="mr-1 h-3 w-3" />
                        Resolve
                      </Button>
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>
        </Section>
      </div>

      {/* All bins, aggregated (RLS limits it to the admin's organisation). */}
      <WasteClassPanel theme="indigo" />

      <Section
        title="Bins by Customer"
        description="Fleet split by customer — click a bin to open it"
        icon={Users}
        theme="teal"
        badge={<HeaderCount>{customerCount}</HeaderCount>}
        action={
          <Button variant="ghost" size="sm" asChild className={cn("text-xs", onDarkButton)}>
            <Link href="/admin/customers">
              Customers <ArrowRight className="ml-1 h-3.5 w-3.5" />
            </Link>
          </Button>
        }
      >
        {byCustomer.length === 0 ? (
          <EmptyState icon={Trash2} title="No bins deployed" description="Assign bins to customers to see them here" className="py-8" />
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {byCustomer.map((c) => (
              <div key={c.name} className="rounded-lg border bg-background/50 p-3.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className={cn("truncate text-sm font-semibold", c.name === "Unassigned" && "text-muted-foreground")}>{c.name}</p>
                    <p className="mt-0.5 text-[11px] text-muted-foreground">
                      {c.bins.length} bin{c.bins.length !== 1 ? "s" : ""} · avg {c.avg}%
                      {c.full > 0 && <span className={TONES.red.text}> · {c.full} full</span>}
                    </p>
                  </div>
                  <span className={cn("rounded-md px-1.5 py-0.5 text-[11px] font-semibold tabular-nums", TONES[fillTone(c.avg)].chip)}>
                    {c.avg}%
                  </span>
                </div>
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {c.bins.map((b) => (
                    <Link
                      key={b.id}
                      href={`/bins/${b.id}`}
                      title={`${b.device_id} · ${Math.round(b.latest_fill_level ?? 0)}% full`}
                      className="inline-flex items-center gap-1.5 rounded-md border bg-card px-2 py-0.5 font-mono text-[10px] transition-colors hover:border-primary/40 hover:text-primary"
                    >
                      <span className={cn("h-1.5 w-1.5 rounded-full", TONES[fillTone(b.latest_fill_level ?? 0)].bar)} />
                      {b.device_id}
                    </Link>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </Section>

      <Section
        title="Recent Activity"
        description={activity.length > 0 ? `${activity.length} recent events across the fleet` : "No activity yet"}
        icon={Clock}
        theme="graphite"
        collapsible
        defaultOpen={false}
        badge={activity.length > 0 ? <HeaderCount>{activity.length}</HeaderCount> : null}
      >
        {activity.length === 0 ? (
          <EmptyState icon={Activity} title="No activity yet" description="Activity will appear as bins interact" className="py-8" />
        ) : (
          <>
            <ol className="relative space-y-1 before:absolute before:bottom-3 before:left-[15px] before:top-3 before:w-px before:bg-border">
              {activity.slice(0, activityShown).map((a) => {
                const device = deviceOf(a.bins);
                return (
                  <li key={a.id} className="relative flex items-start gap-3 rounded-lg p-1.5">
                    <span className="relative z-10 flex h-[22px] w-[22px] shrink-0 translate-x-[4px] items-center justify-center rounded-full border bg-card">
                      <Radio className="h-3 w-3 text-muted-foreground" />
                    </span>
                    <div className="min-w-0 flex-1 pl-1">
                      <p className="text-xs font-medium capitalize">{a.action.replace(/_/g, " ")}</p>
                      <p className="mt-0.5 text-[11px] text-muted-foreground">
                        {device && <span className="font-mono">{device} · </span>}
                        {formatRelativeTime(a.created_at)}
                      </p>
                    </div>
                  </li>
                );
              })}
            </ol>
            {activity.length > ACTIVITY_STEP && (
              <div className="mt-3 flex justify-center">
                {activityShown < activity.length ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="text-xs"
                    onClick={() => setActivityShown((n) => Math.min(n + ACTIVITY_STEP * 2, activity.length))}
                  >
                    Show more <ChevronDown className="ml-1 h-3.5 w-3.5" />
                  </Button>
                ) : (
                  <Button variant="ghost" size="sm" className="text-xs" onClick={() => setActivityShown(ACTIVITY_STEP)}>
                    Show less
                  </Button>
                )}
              </div>
            )}
          </>
        )}
      </Section>
    </div>
  );
}
