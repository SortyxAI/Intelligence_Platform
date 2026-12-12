"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Bell,
  BellRing,
  MapPin,
  Radio,
  Trash2,
  WifiOff,
  Clock,
  ChevronDown,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { BinMap, type BinMapMarker } from "@/components/maps/bin-map";
import { EmptyState } from "@/components/ui/empty-state";
import { formatRelativeTime, cn } from "@/lib/utils";
import type { Profile } from "@/lib/auth/rbac";
import { FULL_THRESHOLD, fillOf } from "@/lib/portal/bin-status";
import { useLiveRefresh } from "@/lib/portal/use-live-refresh";
import {
  PageHeader,
  StatTile,
  Section,
  LiveIndicator,
  HeaderCount,
  TONES,
  fillTone,
  onDarkButton,
} from "@/components/portal/portal-ui";
import { ImpactPanel } from "@/components/portal/impact-panel";
import { computeImpact, type ImpactCompartment } from "@/lib/impact/compartment-impact";

type Bin = {
  id: string;
  device_id: string;
  latitude: number | null;
  longitude: number | null;
  status: string;
  latest_fill_level: number | null;
  latest_battery: number | null;
  location_name: string | null;
  bin_type: string | null;
  last_seen_at: string | null;
};

type BinRef = { device_id: string } | { device_id: string }[] | null;

type Alert = {
  id: string;
  alert_type: string;
  severity: string;
  message: string;
  created_at: string;
  bin_id: string;
  bins: BinRef;
};

type ActivityRow = {
  id: string;
  action: string;
  details: unknown;
  created_at: string;
  bin_id: string | null;
  bins: BinRef;
};

const deviceOf = (b: BinRef) => (Array.isArray(b) ? b[0]?.device_id : b?.device_id);

const SEVERITY_DOT: Record<string, string> = {
  critical: "bg-red-500",
  high: "bg-orange-500",
  medium: "bg-amber-500",
  low: "bg-sky-500",
};

const ACTIVITY_STEP = 5;

export function CustomerDashboard({
  profile,
  binIds,
  bins,
  alerts,
  activity,
  alertCount,
  fullBins,
  offlineBins,
  compartmentsByBin,
}: {
  profile: Profile;
  binIds: string[];
  bins: Bin[];
  alerts: Alert[];
  activity: ActivityRow[];
  alertCount: number;
  fullBins: number;
  offlineBins: number;
  compartmentsByBin: Record<string, ImpactCompartment[]>;
}) {
  const [activityShown, setActivityShown] = useState(ACTIVITY_STEP);
  const { updatedAt } = useLiveRefresh(binIds, {
    watch: [
      { table: "bins", column: "id" },
      { table: "alerts", column: "bin_id" },
      { table: "activity_log", column: "bin_id" },
      { table: "bin_compartments", column: "bin_id" },
    ],
  });

  // Customer-wide total: every bin's compartments through the shared impact engine.
  const impact = useMemo(
    () => computeImpact(bins.map((b) => ({ bin_type: b.bin_type, compartments: compartmentsByBin[b.id] ?? [] }))),
    [bins, compartmentsByBin]
  );

  const avgFill = bins.length > 0 ? Math.round(bins.reduce((s, b) => s + fillOf(b), 0) / bins.length) : 0;
  const onlineBins = bins.length - offlineBins;
  const firstName = (profile.full_name ?? profile.email).split(/[\s@]/)[0];

  return (
    <div className="space-y-6 animate-fade-in">
      <PageHeader
        eyebrow="Customer Portal"
        title={`Welcome back, ${firstName}`}
        description={
          <span>
            {bins.length} bin{bins.length !== 1 ? "s" : ""} · average fill{" "}
            <span className="font-medium text-white tabular-nums">{avgFill}%</span>
            {fullBins > 0 && (
              <span className="ml-1 text-amber-300">
                · {fullBins} need{fullBins === 1 ? "s" : ""} collection
              </span>
            )}
          </span>
        }
        theme="indigo"
        actions={<LiveIndicator updatedAt={updatedAt} />}
      >
        {bins.length > 0 ? (
          <div>
            <div className="mb-2 flex items-center justify-between text-[11px] text-white/70">
              <span className="font-medium uppercase tracking-wide">Fleet fill levels</span>
              <span className="hidden items-center gap-3 sm:flex">
                <Legend tone="emerald" label="< 60%" />
                <Legend tone="amber" label="60–84%" />
                <Legend tone="red" label={`≥ ${FULL_THRESHOLD}%`} />
              </span>
            </div>
            <div className="flex gap-1">
              {bins.map((b) => {
                const fill = fillOf(b);
                return (
                  <Link
                    key={b.id}
                    href={`/bins/${b.id}`}
                    title={`${b.device_id}: ${Math.round(fill)}%`}
                    className="group h-2.5 flex-1 overflow-hidden rounded-full bg-white/15 outline-none focus-visible:ring-2 focus-visible:ring-white/70"
                  >
                    <span
                      className={cn("block h-full rounded-full transition-all group-hover:opacity-80", TONES[fillTone(fill)].bar)}
                      style={{ width: `${Math.max(fill, 2)}%` }}
                    />
                  </Link>
                );
              })}
            </div>
          </div>
        ) : (
          <p className="text-xs text-white/70">No bins are assigned to your account yet.</p>
        )}
      </PageHeader>

      {/* KPIs — each tile links to the view that explains it */}
      <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
        <StatTile
          label="My Bins"
          value={bins.length}
          icon={Trash2}
          tone="primary"
          href="/portal/bins"
          hint={`${onlineBins} online`}
        />
        <StatTile
          label="Full Bins"
          value={fullBins}
          icon={AlertTriangle}
          tone="amber"
          emphasize={fullBins > 0}
          href="/portal/bins?view=full#full-bins"
          hint={`Fill ≥ ${FULL_THRESHOLD}%`}
        />
        <StatTile
          label="Active Alerts"
          value={alertCount}
          icon={Bell}
          tone="red"
          emphasize={alertCount > 0}
          href="/portal/alerts"
          hint={alertCount > 0 ? "Needs attention" : "All clear"}
        />
        <StatTile
          label="Offline"
          value={offlineBins}
          icon={WifiOff}
          tone="slate"
          emphasize={offlineBins > 0}
          href="/portal/bins?view=offline#bin-list"
          hint="Not reporting"
        />
      </div>

      <ImpactPanel impact={impact} theme="teal" id="impact" />

      <div className="grid gap-6 lg:grid-cols-5">
        <Section
          className="lg:col-span-3"
          title="Bin Locations"
          description="Live position and fill status"
          icon={MapPin}
          theme="graphite"
          contentClassName="p-0 sm:p-0"
          action={
            <Button variant="ghost" size="sm" asChild className={`text-xs ${onDarkButton}`}>
              <Link href="/portal/bins">
                All bins <ArrowRight className="ml-1 h-3.5 w-3.5" />
              </Link>
            </Button>
          }
        >
          <div className="relative h-[420px] overflow-hidden rounded-b-xl">
            {bins.length === 0 ? (
              <div className="flex h-full items-center justify-center bg-muted/20">
                <p className="text-sm text-muted-foreground">No bins assigned yet</p>
              </div>
            ) : (
              <BinMap markers={bins as BinMapMarker[]} />
            )}
          </div>
        </Section>

        <Section
          className="lg:col-span-2"
          title="Active Alerts"
          description={alertCount > 0 ? `${alertCount} unresolved` : "Nothing needs attention"}
          icon={BellRing}
          theme="indigo"
          action={
            <Button variant="ghost" size="sm" asChild className={`text-xs ${onDarkButton}`}>
              <Link href="/portal/alerts">
                View all <ArrowRight className="ml-1 h-3.5 w-3.5" />
              </Link>
            </Button>
          }
          contentClassName="p-2 sm:p-2"
        >
          <div className="max-h-[404px] space-y-1 overflow-y-auto">
            {alerts.length === 0 ? (
              <EmptyState icon={Bell} title="No active alerts" description="All your bins are operating normally" className="py-10" />
            ) : (
              alerts.map((a) => (
                <Link
                  key={a.id}
                  href="/portal/alerts"
                  className="flex items-start gap-3 rounded-lg p-3 transition-colors hover:bg-accent/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <span className={cn("mt-1.5 h-2 w-2 shrink-0 rounded-full", SEVERITY_DOT[a.severity] ?? "bg-amber-500")} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <Badge variant="neutral" className="px-1.5 py-0 text-[10px] capitalize">
                        {a.alert_type.replace(/_/g, " ")}
                      </Badge>
                      {deviceOf(a.bins) && (
                        <span className="truncate font-mono text-[11px] text-muted-foreground">{deviceOf(a.bins)}</span>
                      )}
                    </div>
                    <p className="mt-1 line-clamp-2 text-xs text-foreground">{a.message}</p>
                    <p className="mt-1 text-[10px] text-muted-foreground">{formatRelativeTime(a.created_at)}</p>
                  </div>
                </Link>
              ))
            )}
          </div>
        </Section>
      </div>

      <Section
        title="Recent Activity"
        description={activity.length > 0 ? `${activity.length} recent events on your bins` : "No activity yet"}
        icon={Clock}
        theme="teal"
        collapsible
        defaultOpen={false}
        badge={
          activity.length > 0 ? <HeaderCount>{activity.length}</HeaderCount> : null
        }
      >
        {activity.length === 0 ? (
          <EmptyState icon={Activity} title="No activity yet" description="Activity will appear as your bins report in" className="py-8" />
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

function Legend({ tone, label }: { tone: "emerald" | "amber" | "red"; label: string }) {
  return (
    <span className="inline-flex items-center gap-1">
      <span className={cn("h-1.5 w-1.5 rounded-full", TONES[tone].bar)} />
      {label}
    </span>
  );
}
