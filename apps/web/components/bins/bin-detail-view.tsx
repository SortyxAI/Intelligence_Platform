"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { createClient } from "@/lib/supabase/client";
import { PageHeader, Section, StatTile, StatusPill, TONES, fillTone, onDarkButton } from "@/components/ui/app-ui";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { formatPercent, formatDate, formatRelativeTime, cn } from "@/lib/utils";
import { BinCompartmentPieChart } from "./bin-compartment-pie-chart";
import { BinCredentials } from "./bin-credentials";
import { BinWasteClassPanel } from "./bin-waste-class-panel";
import { DeleteButton } from "@/components/ui/delete-button";
import { canManageBins } from "@/lib/auth/rbac";
import { STATUS_META } from "@/lib/portal/bin-status";
import {
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Area,
  AreaChart,
} from "recharts";
import {
  Pencil,
  Activity,
  Cpu,
  Gauge,
  Hash,
  MapPin,
  Weight,
  Camera,
  Battery,
  Wifi,
  Layers,
  BarChart3,
  Clock,
  ChevronRight,
  CheckCircle2,
  XCircle,
} from "lucide-react";

type Compartment = {
  id: string;
  compartment_index: number;
  label: string;
  current_fill_level: number;
  current_weight_kg: number;
  waste_count: number;
  classification: Record<string, number>;
};

type Telemetry = {
  recorded_at: string;
  fill_level: number;
  weight_kg: number;
  battery_percent: number;
};


function MetricBadge({ icon: Icon, label, value, status }: { icon: React.ComponentType<{ className?: string }>; label: string; value: string | null; status?: string }) {
  const isOk = status === "ok" || status === "online";
  const isBad = status === "error" || status === "offline";
  return (
    <div className="flex items-center gap-3 rounded-lg border bg-background/50 p-3">
      <div className={cn("flex h-9 w-9 items-center justify-center rounded-lg", isOk ? TONES.emerald.chip : isBad ? TONES.red.chip : "bg-muted")}>
        <Icon className={cn("h-4 w-4", isOk ? "text-emerald-600 dark:text-emerald-400" : isBad ? "text-red-600 dark:text-red-400" : "text-muted-foreground")} />
      </div>
      <div>
        <p className="text-xs text-muted-foreground">{label}</p>
        <div className="flex items-center gap-1.5">
          <span className={cn("text-sm font-semibold", !value && "text-muted-foreground")}>{value ?? "No data"}</span>
          {isOk && <CheckCircle2 className="h-3 w-3 text-emerald-500" />}
          {isBad && <XCircle className="h-3 w-3 text-red-500" />}
        </div>
      </div>
    </div>
  );
}

export function BinDetailView({
  bin,
  compartments: initialCompartments,
  telemetry: initialTelemetry,
  role,
}: {
  bin: Record<string, unknown>;
  compartments: Compartment[];
  telemetry: Telemetry[];
  role?: string;
}) {
  const [compartments, setCompartments] = useState(initialCompartments);
  const [telemetry, setTelemetry] = useState(initialTelemetry);
  const [binState, setBinState] = useState(bin);
  const supabase = createClient();

  const b = binState as {
    id: string;
    device_id: string;
    status: string;
    location_name: string;
    latitude: number;
    longitude: number;
    latest_fill_level: number;
    latest_battery: number;
    camera_status: string | null;
    sensor_health: string | null;
    internet_status: string | null;
    snapshot_url: string;
    last_seen_at: string;
    bin_type: string;
    serial_number: string;
    deployment_date: string;
    customer_id: string;
    bin_height: number;
  };

  const cfg = STATUS_META[b.status] ?? { label: b.status, variant: "neutral" as const };

  const compartmentLabels: Record<string, string[]> = {
    one: ["Recyclable"],
    two: ["Recyclable", "Non-Recyclable"],
    three: ["Recyclable", "Non-Recyclable", "Food Waste"],
    four: ["Plastic", "General", "Paper", "Metal"],
  };

  function resolvedCompartments() {
    if (compartments.length > 0) return compartments;
    const labels = compartmentLabels[b.bin_type ?? "two"] ?? compartmentLabels.two;
    return labels.map((label, i) => ({
      id: `pending-${i}`,
      label,
      compartment_index: i,
      current_fill_level: 0,
      current_weight_kg: 0,
      waste_count: 0,
      classification: {},
    }));
  }

  const displayCompartments = resolvedCompartments();

  useEffect(() => {
    const channel = supabase
      .channel(`bin-${bin.id}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "bins", filter: `id=eq.${bin.id}` }, async () => {
        const { data } = await supabase.from("bins").select("*").eq("id", bin.id as string).single();
        if (data) setBinState(data);
      })
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "telemetry_events", filter: `bin_id=eq.${bin.id}` }, async () => {
        const { data: t } = await supabase
          .from("telemetry_events")
          .select("recorded_at, fill_level, weight_kg, battery_percent")
          .eq("bin_id", bin.id as string)
          .order("recorded_at", { ascending: false })
          .limit(48);
        if (t) setTelemetry(t.reverse());
        const { data: c } = await supabase.from("bin_compartments").select("*").eq("bin_id", bin.id as string).order("compartment_index");
        if (c) setCompartments(c);
      })
      .subscribe();
    return () => { supabase.removeChannel(channel); };
  }, [supabase, bin.id]);

  const chartData = telemetry.map((t) => ({
    time: new Date(t.recorded_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
    fill: t.fill_level,
    weight: t.weight_kg,
  }));

  const fill = Number(b.latest_fill_level ?? 0);
  const battery = b.latest_battery == null ? null : Number(b.latest_battery);
  const batteryTone = battery == null ? "slate" : battery <= 20 ? "red" : battery <= 50 ? "amber" : "emerald";
  const manage = canManageBins(role);
  const typeLabel = b.bin_type === "one" ? "1-bin" : b.bin_type === "two" ? "2-bin" : b.bin_type === "three" ? "3-bin" : "4-bin";

  return (
    <div className="space-y-6 animate-fade-in">
      {/* Breadcrumb */}
      <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <Link href={role === "customer" ? "/portal/bins" : "/bins"} className="transition-colors hover:text-foreground">
          {role === "customer" ? "My Bins" : "Bins"}
        </Link>
        <ChevronRight className="h-3 w-3" />
        <span className="font-medium text-foreground">{b.device_id}</span>
      </nav>

      <PageHeader
        eyebrow="Bin detail"
        theme="indigo"
        title={
          <>
            <span className="truncate font-mono">{b.device_id}</span>
            <StatusPill status={b.status} label={cfg.label} />
          </>
        }
        description={
          <span className="inline-flex flex-wrap items-center gap-x-2">
            <MapPin className="h-3.5 w-3.5" />
            {b.location_name ?? "No location set"}
            {b.latitude != null && b.longitude != null && (
              <span className="font-mono text-xs text-white/60">
                ({Number(b.latitude).toFixed(4)}, {Number(b.longitude).toFixed(4)})
              </span>
            )}
          </span>
        }
        actions={
          manage && (
            <>
              <Button variant="ghost" size="sm" asChild className={cn("h-8 text-xs", onDarkButton)}>
                <Link href={`/bins/${bin.id}/edit`}>
                  <Pencil className="mr-1.5 h-3.5 w-3.5" />
                  Edit
                </Link>
              </Button>
              <DeleteButton
                id={b.id}
                path="bins"
                onDark
                redirectTo="/bins"
                description={`Permanently delete bin ${b.device_id} and all of its data: compartments, telemetry history, alerts, waste records and activity. This cannot be undone.`}
              />
            </>
          )
        }
      >
        <div className="flex items-center gap-3">
          <span className="text-[11px] font-medium uppercase tracking-wide text-white/70">Overall fill</span>
          <div className="h-2.5 flex-1 overflow-hidden rounded-full bg-white/15">
            <div
              className={cn("h-full rounded-full transition-[width] duration-500", TONES[fillTone(fill)].bar)}
              style={{ width: `${Math.max(Math.min(fill, 100), 2)}%` }}
            />
          </div>
          <span className="text-sm font-semibold tabular-nums text-white">{formatPercent(fill)}</span>
        </div>
      </PageHeader>

      {/* Quick stats */}
      <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
        <StatTile label="Fill Level" value={formatPercent(fill)} icon={Gauge} tone={fillTone(fill)} emphasize={fill >= 60} hint={fill >= 85 ? "Needs collection" : "Current overall fill"} />
        <StatTile label="Battery" value={battery == null ? "—" : formatPercent(battery)} icon={Battery} tone={batteryTone} emphasize={battery != null && battery <= 50} hint={battery != null && battery <= 20 ? "Replace soon" : "Latest reading"} />
        <StatTile
          label="Last Seen"
          value={<span className="text-xl">{b.last_seen_at ? formatRelativeTime(b.last_seen_at) : "Never"}</span>}
          icon={Clock}
          tone="sky"
          hint={b.last_seen_at ? formatDate(b.last_seen_at) : "No telemetry yet"}
        />
        <StatTile
          label="Type"
          value={typeLabel}
          icon={Layers}
          tone="violet"
          hint={`${displayCompartments.length} compartment${displayCompartments.length !== 1 ? "s" : ""}`}
        />
      </div>

      {/* Fill Level History + Health Monitoring */}
      <div className="grid gap-6 xl:grid-cols-3">
        <Section
          className="xl:col-span-2"
          title="Fill Level History"
          description={chartData.length > 0 ? `Last ${chartData.length} readings` : "Waiting for telemetry"}
          icon={BarChart3}
          theme="teal"
        >
          <div className="h-72">
            {chartData.length > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={chartData} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                  <defs>
                    <linearGradient id="fillGradient" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="hsl(var(--primary))" stopOpacity={0.2} />
                      <stop offset="95%" stopColor="hsl(var(--primary))" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" strokeOpacity={0.6} vertical={false} />
                  <XAxis dataKey="time" tick={{ fontSize: 10 }} stroke="hsl(var(--muted-foreground))" axisLine={false} tickLine={false} minTickGap={24} />
                  <YAxis domain={[0, 100]} tick={{ fontSize: 10 }} stroke="hsl(var(--muted-foreground))" unit="%" axisLine={false} tickLine={false} width={40} />
                  <Tooltip
                    formatter={(v) => [`${v}%`, "Fill"]}
                    contentStyle={{
                      borderRadius: "8px",
                      border: "1px solid hsl(var(--border))",
                      background: "hsl(var(--card))",
                      color: "hsl(var(--foreground))",
                      fontSize: "12px",
                    }}
                  />
                  <Area type="monotone" dataKey="fill" stroke="hsl(var(--primary))" strokeWidth={2} fill="url(#fillGradient)" dot={false} activeDot={{ r: 4, strokeWidth: 0 }} />
                </AreaChart>
              </ResponsiveContainer>
            ) : (
              <EmptyState icon={BarChart3} title="No telemetry data" description="Waiting for the bin to send data" className="py-12" />
            )}
          </div>
        </Section>

        <Section title="Health Monitoring" description="Device subsystems" icon={Activity} theme="graphite" contentClassName="space-y-2">
          <MetricBadge icon={Camera} label="Camera" value={b.camera_status} status={b.camera_status ?? undefined} />
          <MetricBadge icon={Activity} label="Sensors" value={b.sensor_health} status={b.sensor_health ?? undefined} />
          <MetricBadge icon={Wifi} label="Internet" value={b.internet_status} status={b.internet_status ?? undefined} />
          <MetricBadge icon={Battery} label="Battery" value={battery == null ? null : formatPercent(battery)} />
        </Section>
      </div>

      {/* Compartment gauges + breakdown */}
      <BinCompartmentPieChart
        compartments={displayCompartments.map((c) => ({ id: c.id, label: c.label, currentFillLevel: c.current_fill_level, compartmentIndex: c.compartment_index, wasteCount: c.waste_count, weightKg: c.current_weight_kg }))}
        binName={b.device_id}
        themes={["indigo", "teal"]}
      />

      {/* Waste Count + Weight */}
      {displayCompartments.length > 0 && (
        <div className="grid gap-6 lg:grid-cols-2">
          <Section title="Waste Count" description="Items detected per compartment" icon={Hash} theme="graphite">
            <CompartmentValues compartments={displayCompartments} value={(c) => String(c.waste_count ?? 0)} unit="items" />
          </Section>
          <Section title="Weight" description="Current load per compartment" icon={Weight} theme="indigo">
            <CompartmentValues
              compartments={displayCompartments}
              value={(c) => Number(c.current_weight_kg ?? 0).toLocaleString("en-IN", { maximumFractionDigits: 2 })}
              unit="kg"
            />
          </Section>
        </div>
      )}

      {/* Waste classes (granular material classes, per bin per day) */}
      <BinWasteClassPanel binId={b.id} theme="indigo" />

      {/* Camera Snapshot */}
      {b.snapshot_url && (
        <Section title="Camera Snapshot" description="Latest image from the bin" icon={Camera} theme="teal">
          <img src={b.snapshot_url} alt="Bin snapshot" loading="lazy" className="max-h-80 rounded-lg object-cover shadow-sm" />
        </Section>
      )}

      {/* Device Info */}
      <Section title="Device Info" description="Registration details" icon={Cpu} theme={b.snapshot_url ? "graphite" : "teal"}>
        <dl className="grid grid-cols-2 gap-x-6 gap-y-4 text-sm sm:grid-cols-3 lg:grid-cols-5">
          <InfoItem label="Device ID" value={<span className="font-mono font-medium">{b.device_id}</span>} />
          <InfoItem label="Serial Number" value={<span className="font-mono">{b.serial_number ?? "—"}</span>} />
          <InfoItem label="Status" value={<Badge variant={cfg.variant} className="text-[10px]">{cfg.label}</Badge>} />
          <InfoItem label="Deployed" value={b.deployment_date ? formatDate(b.deployment_date) : "—"} />
          <InfoItem label="Bin Height" value={`${b.bin_height ?? 100} cm`} />
        </dl>
      </Section>

      {/* Credentials (admin only) */}
      {manage && <BinCredentials binId={b.id} theme={b.snapshot_url ? "indigo" : "graphite"} />}
    </div>
  );
}

function InfoItem({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div>
      <dt className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{label}</dt>
      <dd className="mt-1">{value}</dd>
    </div>
  );
}

function CompartmentValues({
  compartments,
  value,
  unit,
}: {
  compartments: Compartment[];
  value: (c: Compartment) => string;
  unit: string;
}) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {compartments.map((c) => (
        <div key={c.id} className="flex items-center gap-3 rounded-lg border bg-background/50 p-3">
          <span className={cn("h-2.5 w-2.5 shrink-0 rounded-full", TONES[fillTone(c.current_fill_level)].bar)} />
          <div className="min-w-0 flex-1">
            <p className="truncate text-xs text-muted-foreground">{c.label}</p>
            <p className="text-lg font-semibold tabular-nums">{value(c)}</p>
          </div>
          <span className="text-[10px] text-muted-foreground">{unit}</span>
        </div>
      ))}
    </div>
  );
}
