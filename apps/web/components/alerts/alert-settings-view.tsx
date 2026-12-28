"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  CheckCircle2,
  ExternalLink,
  Gauge,
  Loader2,
  Mail,
  MessageCircle,
  Pencil,
  Plus,
  RotateCcw,
  Save,
  Send,
  ServerCog,
  Smartphone,
  Trash2,
  X,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";
import { PageHeader, Section } from "@/components/ui/app-ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { onDarkButton } from "@/lib/ui-theme";
import { cn, formatRelativeTime } from "@/lib/utils";
import {
  ALERT_LEVELS,
  ALERT_LEVEL_META,
  EMAIL_RE,
  validateLevels,
  type AlertLevel,
  type AlertSettings,
  type LevelRules,
} from "@/lib/alerts/levels";

/* ============================================================================
 * Types
 * ========================================================================= */

type Recipient = {
  id: string;
  channel: string;
  address: string;
  label: string | null;
  enabled: boolean;
  created_at: string;
};

type LogRow = {
  id: string;
  kind: string;
  status: string;
  alert_level: string | null;
  recipients: string[];
  fill_level: number | null;
  error: string | null;
  created_at: string;
  bins: { device_id: string } | null;
};

type Payload = {
  migrationApplied: boolean;
  customer: { id: string; name: string; email: string | null };
  settings: AlertSettings;
  recipients: Recipient[];
  recent: LogRow[];
};

type Delivery = {
  migrationApplied: boolean;
  enabled: boolean;
  smtp: {
    configured: boolean;
    missing: string[];
    host: string;
    port: number;
    from: string;
    webhookSecretSet: boolean;
    appUrlSet: boolean;
  };
};

export type PersonalPrefs = {
  email: string;
  phone: string | null;
  notify_whatsapp: boolean;
  notify_telegram: boolean;
  telegram_chat_id: string | null;
};

const MAX_RECIPIENTS = 25;

const NAV = [
  { id: "levels", label: "Alert levels", icon: Gauge },
  { id: "email", label: "Email", icon: Mail },
  { id: "whatsapp", label: "WhatsApp", icon: MessageCircle },
  { id: "sms", label: "SMS", icon: Smartphone },
  { id: "telegram", label: "Telegram", icon: Send },
] as const;

const STATUS_STYLE: Record<string, string> = {
  sent: "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-400",
  partial: "bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-400",
  failed: "bg-red-50 text-red-700 dark:bg-red-500/15 dark:text-red-400",
  skipped: "bg-muted text-muted-foreground",
};

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) },
    cache: "no-store",
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(json.error ?? `Request failed (${res.status})`) as Error & { fieldErrors?: Record<string, string> };
    err.fieldErrors = json.fieldErrors;
    throw err;
  }
  return json as T;
}

/* ============================================================================
 * Page
 * ========================================================================= */

export function AlertSettingsView({
  scope,
  customers = [],
  initialCustomerId,
  personal,
}: {
  scope: "customer" | "org";
  /** Admin only: customers in the organisation. */
  customers?: { id: string; name: string }[];
  initialCustomerId: string | null;
  personal: PersonalPrefs;
}) {
  const org = scope === "org";
  const router = useRouter();
  const [customerId, setCustomerId] = useState<string | null>(initialCustomerId);
  const [data, setData] = useState<Payload | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [delivery, setDelivery] = useState<Delivery | null>(null);

  const load = useCallback(async () => {
    if (org && !customerId) return;
    setLoadError(null);
    try {
      const q = org ? `?customer_id=${encodeURIComponent(customerId!)}` : "";
      setData(await api<Payload>(`/api/alert-settings${q}`));
    } catch (e) {
      setLoadError((e as Error).message);
    }
  }, [org, customerId]);

  const loadDelivery = useCallback(async () => {
    if (!org) return;
    try {
      setDelivery(await api<Delivery>("/api/admin/alert-settings"));
    } catch {
      /* card shows its own error state */
    }
  }, [org]);

  useEffect(() => {
    setData(null);
    load();
  }, [load]);
  useEffect(() => {
    loadDelivery();
  }, [loadDelivery]);

  function chooseCustomer(id: string) {
    setCustomerId(id);
    router.replace(`/alerts/settings?customer=${id}`, { scroll: false });
  }

  const backHref = org ? "/alerts" : "/portal/alerts";
  const settings = data?.settings;
  const emailCount = data?.recipients.filter((r) => r.channel === "email" && r.enabled).length ?? 0;
  const activeLevels = settings ? ALERT_LEVELS.filter((l) => settings.levels[l].enabled).length : 0;

  const navStatus: Record<(typeof NAV)[number]["id"], { text: string; tone: "on" | "off" | "soon" | "basic" }> = {
    levels: { text: settings ? `${activeLevels} on` : "—", tone: activeLevels ? "on" : "off" },
    email: { text: settings?.channels.email ? `${emailCount} recipient${emailCount !== 1 ? "s" : ""}` : "Off", tone: settings?.channels.email && emailCount ? "on" : "off" },
    whatsapp: { text: "Basic", tone: "basic" },
    sms: { text: "Soon", tone: "soon" },
    telegram: { text: "Basic", tone: "basic" },
  };

  return (
    <div className="space-y-6 animate-fade-in">
      <PageHeader
        eyebrow="Alerts"
        title="Alert Settings"
        theme="indigo"
        description={
          org
            ? "Set when each customer is alerted and who receives the notifications."
            : "Choose when you're alerted about your bins and who receives the notifications."
        }
        actions={
          <Button variant="ghost" size="sm" asChild className={cn("h-8 text-xs", onDarkButton)}>
            <Link href={backHref}>
              <ArrowLeft className="mr-1.5 h-3.5 w-3.5" /> Back to alerts
            </Link>
          </Button>
        }
      >
        {org ? (
          customers.length > 0 ? (
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-3">
              <span className="text-xs font-medium uppercase tracking-wide text-white/70">Managing alerts for</span>
              <div className="w-full sm:w-72">
                <Select value={customerId ?? undefined} onValueChange={chooseCustomer}>
                  <SelectTrigger aria-label="Customer" className="h-9 border-white/20 bg-white text-foreground">
                    <SelectValue placeholder="Choose a customer" />
                  </SelectTrigger>
                  <SelectContent>
                    {customers.map((c) => (
                      <SelectItem key={c.id} value={c.id}>
                        {c.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
          ) : null
        ) : data ? (
          <p className="text-xs text-white/70">
            Settings for <span className="font-semibold text-white">{data.customer.name}</span>
          </p>
        ) : null}
      </PageHeader>

      {org && customers.length === 0 ? (
        <div className="rounded-xl border bg-card p-10 text-center card-shadow">
          <p className="font-medium">No customers yet</p>
          <p className="mt-1 text-sm text-muted-foreground">Alert settings are kept per customer. Add a customer first.</p>
          <Button asChild size="sm" className="mt-4">
            <Link href="/admin/customers">Go to customers</Link>
          </Button>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[220px_minmax(0,1fr)]">
          {/* Section nav */}
          <nav aria-label="Alert settings sections" className="min-w-0 lg:sticky lg:top-20 lg:self-start">
            <ul className="flex gap-2 overflow-x-auto rounded-xl border bg-card p-2 card-shadow lg:flex-col lg:gap-0.5">
              {NAV.map((n) => {
                const st = navStatus[n.id];
                return (
                  <li key={n.id} className="shrink-0">
                    <a
                      href={`#${n.id}`}
                      className="flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium text-foreground/80 transition-colors hover:bg-accent hover:text-foreground"
                    >
                      <n.icon className="h-4 w-4 text-muted-foreground" />
                      <span className="flex-1">{n.label}</span>
                      <span
                        className={cn(
                          "hidden rounded-full px-1.5 py-0.5 text-[10px] font-semibold lg:inline",
                          st.tone === "on" && "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-400",
                          st.tone === "off" && "bg-muted text-muted-foreground",
                          st.tone === "basic" && "bg-sky-50 text-sky-700 dark:bg-sky-500/15 dark:text-sky-400",
                          st.tone === "soon" && "bg-violet-50 text-violet-700 dark:bg-violet-500/15 dark:text-violet-400"
                        )}
                      >
                        {st.text}
                      </span>
                    </a>
                  </li>
                );
              })}
            </ul>
          </nav>

          <div className="min-w-0 space-y-6">
            {loadError ? (
              <div className="rounded-xl border border-destructive/40 bg-destructive/5 p-4 text-sm text-destructive">
                {loadError}{" "}
                <button type="button" className="underline" onClick={load}>
                  Try again
                </button>
              </div>
            ) : !data ? (
              <div className="flex items-center gap-2 rounded-xl border bg-card p-6 text-sm text-muted-foreground card-shadow">
                <Loader2 className="h-4 w-4 animate-spin" /> Loading alert settings…
              </div>
            ) : (
              <>
                {!data.migrationApplied && (
                  <p className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-300">
                    Database migration <code>021_customer_alert_settings.sql</code> has not been applied yet — settings can’t be saved until it is.
                  </p>
                )}
                <LevelsSection key={`lv-${data.customer.id}`} customerId={data.customer.id} org={org} settings={data.settings} onSaved={setData} />
                <EmailSection
                  key={`em-${data.customer.id}`}
                  org={org}
                  data={data}
                  onChange={load}
                  setData={setData}
                  delivery={delivery}
                  reloadDelivery={loadDelivery}
                />
              </>
            )}
            <WhatsAppSection personal={personal} />
            <SmsSection />
            <TelegramSection personal={personal} />
          </div>
        </div>
      )}
    </div>
  );
}

/* ============================================================================
 * Alert levels
 * ========================================================================= */

function LevelsSection({
  customerId,
  org,
  settings,
  onSaved,
}: {
  customerId: string;
  org: boolean;
  settings: AlertSettings;
  onSaved: (p: Payload) => void;
}) {
  // Thresholds are edited as text so a half-typed value doesn't jump around.
  const toDraft = (lv: LevelRules) =>
    Object.fromEntries(ALERT_LEVELS.map((l) => [l, { threshold: String(lv[l].threshold), enabled: lv[l].enabled }])) as Record<
      AlertLevel,
      { threshold: string; enabled: boolean }
    >;
  const [draft, setDraft] = useState(() => toDraft(settings.levels));
  const [saving, setSaving] = useState(false);
  const [serverErrors, setServerErrors] = useState<Partial<Record<AlertLevel, string>>>({});

  const parsed: LevelRules = useMemo(
    () =>
      Object.fromEntries(
        ALERT_LEVELS.map((l) => [l, { threshold: draft[l].threshold.trim() === "" ? NaN : Number(draft[l].threshold), enabled: draft[l].enabled }])
      ) as LevelRules,
    [draft]
  );
  const errors = { ...validateLevels(parsed), ...serverErrors };
  const dirty = ALERT_LEVELS.some(
    (l) => parsed[l].enabled !== settings.levels[l].enabled || parsed[l].threshold !== settings.levels[l].threshold
  );
  const hasErrors = Object.keys(validateLevels(parsed)).length > 0;

  function patch(l: AlertLevel, p: Partial<{ threshold: string; enabled: boolean }>) {
    setServerErrors({});
    setDraft((d) => ({ ...d, [l]: { ...d[l], ...p } }));
  }

  async function save() {
    setSaving(true);
    try {
      const res = await api<Payload>("/api/alert-settings", {
        method: "PUT",
        body: JSON.stringify({ customer_id: org ? customerId : undefined, levels: parsed }),
      });
      onSaved(res);
      setDraft(toDraft(res.settings.levels));
      toast.success("Alert levels saved");
    } catch (e) {
      const err = e as Error & { fieldErrors?: Partial<Record<AlertLevel, string>> };
      if (err.fieldErrors) setServerErrors(err.fieldErrors);
      toast.error(err.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <section id="levels" className="scroll-anchor">
      <Section
        title="Alert levels"
        description="Notify when a bin's fill level reaches each enabled level"
        icon={Gauge}
        theme="indigo"
        contentClassName="space-y-5"
      >
        <LevelScale levels={parsed} />

        <div className="overflow-hidden rounded-xl border">
          <div className="hidden grid-cols-[minmax(0,1fr)_160px_120px] gap-4 border-b bg-muted/40 px-4 py-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground sm:grid">
            <span>Level</span>
            <span>Alert at fill level</span>
            <span className="text-right">Notifications</span>
          </div>
          <ul className="divide-y">
            {ALERT_LEVELS.map((l) => {
              const meta = ALERT_LEVEL_META[l];
              const on = draft[l].enabled;
              const err = errors[l];
              return (
                <li
                  key={l}
                  className={cn(
                    "grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-4 gap-y-3 px-4 py-4 transition-colors sm:grid-cols-[minmax(0,1fr)_160px_120px] sm:items-center",
                    !on && "bg-muted/20"
                  )}
                >
                  <div className="flex min-w-0 items-start gap-3">
                    <span
                      className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-xs font-bold"
                      style={{ background: meta.soft, color: meta.color }}
                      aria-hidden
                    >
                      {meta.label.slice(0, 1)}
                    </span>
                    <div className="min-w-0">
                      <p className="flex items-center gap-2 text-sm font-semibold">
                        <span className="h-2 w-2 rounded-full" style={{ background: meta.color }} aria-hidden />
                        {meta.label}
                        {l === "critical" && (
                          <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">Default</span>
                        )}
                      </p>
                      <p className="mt-0.5 text-xs text-muted-foreground">{meta.description}</p>
                    </div>
                  </div>

                  <div className="col-span-2 row-start-2 sm:col-span-1 sm:row-start-auto">
                    <Label htmlFor={`lvl-${l}`} className="sr-only">
                      {meta.label} threshold (percent)
                    </Label>
                    <div className="relative">
                      <Input
                        id={`lvl-${l}`}
                        inputMode="numeric"
                        value={draft[l].threshold}
                        onChange={(e) => patch(l, { threshold: e.target.value.replace(/[^\d]/g, "").slice(0, 3) })}
                        aria-invalid={!!err}
                        aria-describedby={err ? `lvl-${l}-err` : undefined}
                        className={cn("h-9 pr-8 font-semibold tabular-nums", err && "border-destructive focus-visible:ring-destructive")}
                      />
                      <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">%</span>
                    </div>
                    {err && (
                      <p id={`lvl-${l}-err`} className="mt-1 text-[11px] text-destructive">
                        {err}
                      </p>
                    )}
                  </div>

                  <div className="flex items-center justify-end gap-2 sm:col-start-3">
                    <span className={cn("text-xs font-medium", on ? "text-emerald-700 dark:text-emerald-400" : "text-muted-foreground")}>
                      {on ? "On" : "Off"}
                    </span>
                    <Switch
                      id={`lvl-${l}-on`}
                      checked={on}
                      onCheckedChange={(v) => patch(l, { enabled: v })}
                    />
                    <Label htmlFor={`lvl-${l}-on`} className="sr-only">
                      {meta.label} alerts on or off
                    </Label>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>

        <div className="flex flex-col gap-3 rounded-xl border bg-muted/30 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-xs text-muted-foreground">
            {dirty ? (
              <span className="font-medium text-foreground">You have unsaved changes.</span>
            ) : (
              <>One notification per level each time a bin fills; alerts re-arm after the bin is emptied.</>
            )}
          </p>
          <div className="flex items-center gap-2">
            <Button variant="ghost" size="sm" disabled={!dirty || saving} onClick={() => { setDraft(toDraft(settings.levels)); setServerErrors({}); }}>
              <RotateCcw className="mr-1.5 h-3.5 w-3.5" /> Reset
            </Button>
            <Button size="sm" disabled={!dirty || hasErrors || saving} onClick={save}>
              {saving ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <Save className="mr-1.5 h-3.5 w-3.5" />}
              Save levels
            </Button>
          </div>
        </div>
      </Section>
    </section>
  );
}

/** 0–100% scale with a marker per level (enabled ones solid). */
function LevelScale({ levels }: { levels: LevelRules }) {
  // Lay labels out in lanes so close thresholds never overlap:
  // lane 0 above the bar, 1 below, 2 further above, 3 further below.
  const barRef = useRef<HTMLDivElement>(null);
  const [barWidth, setBarWidth] = useState(800);
  useEffect(() => {
    const el = barRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setBarWidth(e.contentRect.width || 800));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const MIN_GAP = (96 / Math.max(barWidth, 1)) * 100; // % of the bar one label (~96px) needs
  const placed = [...ALERT_LEVELS]
    .filter((l) => Number.isFinite(levels[l].threshold) && levels[l].threshold >= 0 && levels[l].threshold <= 100)
    .sort((a, b) => levels[a].threshold - levels[b].threshold);
  const laneEnd: number[] = [];
  const lane: Partial<Record<AlertLevel, number>> = {};
  for (const l of placed) {
    const t = levels[l].threshold;
    let k = laneEnd.findIndex((end) => t - end >= MIN_GAP);
    if (k === -1) k = laneEnd.length;
    laneEnd[k] = t;
    lane[l] = k;
  }
  const lanesAbove = Math.ceil(laneEnd.length / 2);
  const lanesBelow = Math.floor(laneEnd.length / 2);
  const LANE = 22;

  return (
    <div className="rounded-xl border bg-gradient-to-b from-muted/30 to-transparent px-5 pb-2" style={{ paddingTop: 14 + lanesAbove * LANE }}>
      <div ref={barRef} className="relative h-2.5 rounded-full bg-gradient-to-r from-emerald-400/70 via-amber-400/70 to-red-500/80">
        {placed.map((l) => {
          const t = levels[l].threshold;
          const meta = ALERT_LEVEL_META[l];
          const on = levels[l].enabled;
          const k = lane[l] ?? 0;
          const above = k % 2 === 0;
          const depth = Math.floor(k / 2);
          // Keep edge labels inside the card.
          const shift = t > 88 ? "-100%" : t < 12 ? "0%" : "-50%";
          return (
            <div key={l} className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2" style={{ left: `${t}%` }}>
              <span
                className={cn("absolute whitespace-nowrap rounded-md px-1.5 py-0.5 text-[10px] font-semibold shadow-sm", !on && "opacity-60")}
                style={{
                  left: t > 88 ? "100%" : t < 12 ? 0 : "50%",
                  transform: `translateX(${shift})`,
                  ...(above ? { bottom: 16 + depth * LANE } : { top: 16 + depth * LANE }),
                  background: on ? meta.color : "hsl(var(--muted))",
                  color: on ? "#fff" : "hsl(var(--muted-foreground))",
                }}
              >
                {meta.label} {t}%
              </span>
              <span
                className="block h-4 w-4 rounded-full border-2 border-white shadow"
                style={{ background: on ? meta.color : "hsl(var(--muted-foreground) / .4)" }}
              />
            </div>
          );
        })}
      </div>
      <div className="flex justify-between text-[10px] text-muted-foreground tabular-nums" style={{ marginTop: 10 + lanesBelow * LANE }}>
        <span>0%</span>
        <span>50%</span>
        <span>100%</span>
      </div>
    </div>
  );
}

/* ============================================================================
 * Email
 * ========================================================================= */

function EmailSection({
  org,
  data,
  onChange,
  setData,
  delivery,
  reloadDelivery,
}: {
  org: boolean;
  data: Payload;
  onChange: () => void;
  setData: (p: Payload) => void;
  delivery: Delivery | null;
  reloadDelivery: () => void;
}) {
  const customerId = data.customer.id;
  const emailOn = data.settings.channels.email;
  const recipients = data.recipients.filter((r) => r.channel === "email");
  const [toggling, setToggling] = useState(false);
  const [adding, setAdding] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<Recipient | null>(null);
  const [busy, setBusy] = useState(false);
  const cid = org ? customerId : undefined;
  const qs = org ? `?customer_id=${encodeURIComponent(customerId)}` : "";

  async function toggleEmail(v: boolean) {
    setToggling(true);
    try {
      setData(await api<Payload>("/api/alert-settings", { method: "PUT", body: JSON.stringify({ customer_id: cid, channels: { email: v } }) }));
      toast.success(v ? "Email alerts turned on" : "Email alerts turned off");
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setToggling(false);
    }
  }

  async function add(address: string, label: string) {
    await api("/api/alert-settings/recipients", { method: "POST", body: JSON.stringify({ customer_id: cid, address, label }) });
    toast.success(`${address} added`);
    setAdding(false);
    onChange();
  }

  async function update(id: string, patch: { address?: string; label?: string | null; enabled?: boolean }) {
    await api(`/api/alert-settings/recipients/${id}`, { method: "PATCH", body: JSON.stringify({ customer_id: cid, ...patch }) });
    onChange();
  }

  async function remove(r: Recipient) {
    setBusy(true);
    try {
      await api(`/api/alert-settings/recipients/${r.id}${qs}`, { method: "DELETE" });
      toast.success(`${r.address} removed`);
      setConfirmDelete(null);
      onChange();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section id="email" className="scroll-anchor">
      <Section
        title="Email notifications"
        description="Every address on this list receives the alert emails"
        icon={Mail}
        theme="teal"
        badge={
          <span className={cn("rounded-full px-2 py-0.5 text-[10px] font-semibold", emailOn ? "bg-emerald-400/20 text-emerald-100" : "bg-white/10 text-white/70")}>
            {emailOn ? "On" : "Off"}
          </span>
        }
        action={
          <div className="flex items-center gap-2">
            <span className="hidden text-xs text-white/75 sm:inline">Email alerts</span>
            <Switch id="email-enabled" checked={emailOn} disabled={toggling} onCheckedChange={toggleEmail} />
            <Label htmlFor="email-enabled" className="sr-only">
              Email alerts on or off
            </Label>
          </div>
        }
        contentClassName="space-y-5"
      >
        {!emailOn && (
          <p className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-300">
            Email alerts are off — nobody on this list will be emailed until you turn them back on.
          </p>
        )}

        {/* Recipients */}
        <div className="overflow-hidden rounded-xl border">
          <div className="flex items-center justify-between gap-3 border-b bg-muted/40 px-4 py-2.5">
            <p className="text-sm font-semibold">
              Recipients{" "}
              <span className="font-normal text-muted-foreground">
                · {recipients.length} of {MAX_RECIPIENTS}
              </span>
            </p>
            <Button size="sm" onClick={() => { setAdding(true); setEditingId(null); }} disabled={adding || recipients.length >= MAX_RECIPIENTS}>
              <Plus className="mr-1.5 h-3.5 w-3.5" /> Add email
            </Button>
          </div>

          <ul className="divide-y">
            {adding && (
              <li className="bg-primary/[0.03] px-4 py-3">
                <RecipientForm submitLabel="Add" onCancel={() => setAdding(false)} onSubmit={add} autoFocus />
              </li>
            )}
            {recipients.length === 0 && !adding && (
              <li className="px-4 py-8 text-center">
                <Mail className="mx-auto h-6 w-6 text-muted-foreground" />
                <p className="mt-2 text-sm font-medium">No email recipients yet</p>
                <p className="text-xs text-muted-foreground">Add at least one address to receive alert emails.</p>
              </li>
            )}
            {recipients.map((r) =>
              editingId === r.id ? (
                <li key={r.id} className="bg-primary/[0.03] px-4 py-3">
                  <RecipientForm
                    initialAddress={r.address}
                    initialLabel={r.label ?? ""}
                    submitLabel="Save"
                    onCancel={() => setEditingId(null)}
                    onSubmit={async (address, label) => {
                      await update(r.id, { address, label: label || null });
                      toast.success("Recipient updated");
                      setEditingId(null);
                    }}
                    autoFocus
                  />
                </li>
              ) : (
                <li key={r.id} className={cn("flex items-center gap-3 px-4 py-3", !r.enabled && "bg-muted/20")}>
                  <span
                    className={cn(
                      "flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-sm font-semibold uppercase",
                      r.enabled ? "bg-primary/10 text-primary" : "bg-muted text-muted-foreground"
                    )}
                    aria-hidden
                  >
                    {r.address.slice(0, 1)}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className={cn("truncate text-sm font-medium", !r.enabled && "text-muted-foreground line-through decoration-muted-foreground/40")}>
                      {r.address}
                    </p>
                    <p className="truncate text-xs text-muted-foreground">
                      {r.label || "No name"}
                      {!r.enabled && " · paused"}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <Switch
                      id={`rcpt-${r.id}`}
                      checked={r.enabled}
                      onCheckedChange={async (v) => {
                        try {
                          await update(r.id, { enabled: v });
                          toast.success(v ? `${r.address} resumed` : `${r.address} paused`);
                        } catch (e) {
                          toast.error((e as Error).message);
                        }
                      }}
                    />
                    <Label htmlFor={`rcpt-${r.id}`} className="sr-only">
                      Send alerts to {r.address}
                    </Label>
                    <Button variant="ghost" size="icon-sm" aria-label={`Edit ${r.address}`} onClick={() => { setEditingId(r.id); setAdding(false); }}>
                      <Pencil className="h-3.5 w-3.5" />
                    </Button>
                    <Button variant="ghost" size="icon-sm" aria-label={`Remove ${r.address}`} onClick={() => setConfirmDelete(r)}>
                      <Trash2 className="h-3.5 w-3.5 text-destructive" />
                    </Button>
                  </div>
                </li>
              )
            )}
          </ul>
        </div>

        {org && <DeliveryPanel customerId={customerId} delivery={delivery} reload={reloadDelivery} hasRecipients={recipients.some((r) => r.enabled)} />}
        {!org && (
          <Button variant="link" size="sm" asChild className="h-auto px-0 text-xs">
            <a href="/api/admin/alert-settings/preview" target="_blank" rel="noreferrer">
              Preview the alert email <ExternalLink className="ml-1 h-3 w-3" />
            </a>
          </Button>
        )}

        <RecentDeliveries rows={data.recent} />
      </Section>

      <Dialog open={!!confirmDelete} onOpenChange={(o) => !o && setConfirmDelete(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Remove recipient?</DialogTitle>
            <DialogDescription>
              {confirmDelete?.address} will no longer receive alert emails for {data.customer.name}. To stop emails temporarily, pause it instead.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setConfirmDelete(null)} disabled={busy}>
              Cancel
            </Button>
            <Button variant="destructive" onClick={() => confirmDelete && remove(confirmDelete)} disabled={busy}>
              {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Remove
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}

function RecipientForm({
  initialAddress = "",
  initialLabel = "",
  submitLabel,
  onSubmit,
  onCancel,
  autoFocus,
}: {
  initialAddress?: string;
  initialLabel?: string;
  submitLabel: string;
  onSubmit: (address: string, label: string) => Promise<void>;
  onCancel: () => void;
  autoFocus?: boolean;
}) {
  const [address, setAddress] = useState(initialAddress);
  const [label, setLabel] = useState(initialLabel);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const a = address.trim();
    if (!EMAIL_RE.test(a)) {
      setError("Enter a valid email address.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await onSubmit(a, label.trim());
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-2">
      <div className="grid gap-2 sm:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_auto]">
        <div>
          <Label htmlFor="rcpt-address" className="sr-only">
            Email address
          </Label>
          <Input
            id="rcpt-address"
            type="email"
            placeholder="name@company.com"
            value={address}
            onChange={(e) => setAddress(e.target.value)}
            autoFocus={autoFocus}
            aria-invalid={!!error}
            className="h-9"
            maxLength={254}
          />
        </div>
        <div>
          <Label htmlFor="rcpt-label" className="sr-only">
            Name or role (optional)
          </Label>
          <Input
            id="rcpt-label"
            placeholder="Name or role (optional)"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            className="h-9"
            maxLength={80}
          />
        </div>
        <div className="flex gap-2">
          <Button type="submit" size="sm" className="h-9" disabled={saving}>
            {saving ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="mr-1.5 h-3.5 w-3.5" />}
            {submitLabel}
          </Button>
          <Button type="button" variant="ghost" size="sm" className="h-9" onClick={onCancel} disabled={saving} aria-label="Cancel">
            <X className="h-4 w-4" />
          </Button>
        </div>
      </div>
      {error && <p className="text-xs text-destructive">{error}</p>}
    </form>
  );
}

function RecentDeliveries({ rows }: { rows: LogRow[] }) {
  return (
    <div>
      <p className="mb-2 text-sm font-semibold">Recent alert emails</p>
      {rows.length === 0 ? (
        <p className="rounded-lg border border-dashed px-3 py-4 text-center text-sm text-muted-foreground">No alert emails sent yet.</p>
      ) : (
        <ul className="divide-y rounded-xl border">
          {rows.map((r) => {
            const lv = r.alert_level && r.alert_level in ALERT_LEVEL_META ? ALERT_LEVEL_META[r.alert_level as AlertLevel] : null;
            return (
              <li key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-sm">
                <span className={cn("rounded px-1.5 py-0.5 text-[11px] font-semibold capitalize", STATUS_STYLE[r.status] ?? STATUS_STYLE.skipped)}>
                  {r.status}
                </span>
                {lv && (
                  <span className="inline-flex items-center gap-1 text-xs font-medium" style={{ color: lv.color }}>
                    <span className="h-1.5 w-1.5 rounded-full" style={{ background: lv.color }} aria-hidden />
                    {lv.label}
                  </span>
                )}
                <span className="font-medium">
                  {r.kind === "test" ? "Test email" : `Bin ${r.bins?.device_id ?? "—"}`}
                  {r.fill_level != null && <span className="text-muted-foreground"> · {Math.round(Number(r.fill_level))}%</span>}
                </span>
                <span className="min-w-0 flex-1 truncate text-muted-foreground" title={r.error ?? r.recipients.join(", ")}>
                  {r.error ?? r.recipients.join(", ")}
                </span>
                <span className="text-xs text-muted-foreground">{formatRelativeTime(r.created_at)}</span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/** Admin-only: organisation master switch, SMTP checklist, test sends and preview. */
function DeliveryPanel({
  customerId,
  delivery,
  reload,
  hasRecipients,
}: {
  customerId: string;
  delivery: Delivery | null;
  reload: () => void;
  hasRecipients: boolean;
}) {
  const [testTo, setTestTo] = useState("");
  const [level, setLevel] = useState<AlertLevel>("critical");
  const [sending, setSending] = useState<"one" | "list" | null>(null);
  const [savingMaster, setSavingMaster] = useState(false);

  async function test(mode: "one" | "list") {
    setSending(mode);
    try {
      const res = await api<{ sent: string[]; failed: string[] }>("/api/admin/alert-settings/test", {
        method: "POST",
        body: JSON.stringify({ customer_id: customerId, level, to: mode === "one" ? testTo : "" }),
      });
      toast.success(`Test email sent to ${res.sent.join(", ")}${res.failed.length ? ` (failed: ${res.failed.join(", ")})` : ""}`);
    } catch (e) {
      toast.error((e as Error).message, { duration: 10000 });
    } finally {
      setSending(null);
    }
  }

  async function setMaster(v: boolean) {
    setSavingMaster(true);
    try {
      await api("/api/admin/alert-settings", { method: "PATCH", body: JSON.stringify({ enabled: v }) });
      toast.success(v ? "Organisation email delivery on" : "Organisation email delivery paused");
      reload();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setSavingMaster(false);
    }
  }

  return (
    <div className="rounded-xl border bg-muted/20">
      <div className="flex items-center justify-between gap-3 border-b px-4 py-2.5">
        <p className="flex items-center gap-2 text-sm font-semibold">
          <ServerCog className="h-4 w-4 text-muted-foreground" /> Delivery & testing
          <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">Admin</span>
        </p>
        {delivery && (
          <div className="flex items-center gap-2">
            <span className="text-xs text-muted-foreground">All customers</span>
            <Switch id="org-email" checked={delivery.enabled} disabled={savingMaster} onCheckedChange={setMaster} />
            <Label htmlFor="org-email" className="sr-only">
              Email delivery for the whole organisation
            </Label>
          </div>
        )}
      </div>
      {!delivery ? (
        <div className="flex items-center gap-2 px-4 py-4 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> Checking setup…
        </div>
      ) : (
        <div className="grid gap-5 p-4 lg:grid-cols-2">
          <ul className="space-y-2">
            {!delivery.enabled && <Check ok={false} label="Email delivery is paused for every customer" hint="Switch on “All customers” to resume." />}
            <Check
              ok={delivery.smtp.configured}
              label={delivery.smtp.configured ? `SMTP ready · ${delivery.smtp.host}:${delivery.smtp.port}` : "SMTP not configured"}
              hint={delivery.smtp.configured ? `From ${delivery.smtp.from}` : `Set ${delivery.smtp.missing.join(", ")} in Vercel`}
            />
            <Check ok={delivery.smtp.webhookSecretSet} label="Webhook secret" hint={delivery.smtp.webhookSecretSet ? undefined : "Set ALERT_WEBHOOK_SECRET in Vercel and the Supabase vault"} />
            <Check ok={delivery.smtp.appUrlSet} label="App URL for links & logo" hint={delivery.smtp.appUrlSet ? undefined : "Set APP_URL in Vercel"} />
            <Check ok={delivery.migrationApplied} label="Database trigger installed" />
          </ul>

          <div className="space-y-3">
            <div className="flex items-center gap-2">
              <Label htmlFor="test-level" className="shrink-0 text-xs text-muted-foreground">
                Sample level
              </Label>
              <Select value={level} onValueChange={(v) => setLevel(v as AlertLevel)}>
                <SelectTrigger id="test-level" className="h-8 w-36 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {ALERT_LEVELS.map((l) => (
                    <SelectItem key={l} value={l}>
                      {ALERT_LEVEL_META[l].label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Button variant="link" size="sm" asChild className="ml-auto h-auto px-0 text-xs">
                <a href={`/api/admin/alert-settings/preview?customer_id=${customerId}&level=${level}`} target="_blank" rel="noreferrer">
                  Preview <ExternalLink className="ml-1 h-3 w-3" />
                </a>
              </Button>
            </div>
            <div className="flex gap-2">
              <Input
                type="email"
                placeholder="Send a test to…"
                value={testTo}
                onChange={(e) => setTestTo(e.target.value)}
                className="h-9"
                aria-label="Test email address"
              />
              <Button size="sm" className="h-9 shrink-0" onClick={() => test("one")} disabled={!delivery.smtp.configured || !EMAIL_RE.test(testTo.trim()) || !!sending}>
                {sending === "one" ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <Send className="mr-1.5 h-3.5 w-3.5" />}
                Send test
              </Button>
            </div>
            <Button
              variant="outline"
              size="sm"
              className="w-full"
              onClick={() => test("list")}
              disabled={!delivery.smtp.configured || !hasRecipients || !!sending}
            >
              {sending === "list" ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <Mail className="mr-1.5 h-3.5 w-3.5" />}
              Send test to this customer&apos;s recipients
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

function Check({ ok, label, hint }: { ok: boolean; label: string; hint?: string }) {
  return (
    <li className="flex items-start gap-2 text-sm">
      {ok ? (
        <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
      ) : (
        <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600 dark:text-red-400" />
      )}
      <span>
        {label}
        {hint && <span className="block text-xs text-muted-foreground">{hint}</span>}
      </span>
    </li>
  );
}

/* ============================================================================
 * WhatsApp / SMS / Telegram (basic for now)
 * ========================================================================= */

function ChannelBadge({ kind }: { kind: "basic" | "soon" }) {
  return (
    <span
      className={cn(
        "rounded-full px-2 py-0.5 text-[10px] font-semibold",
        kind === "basic" ? "bg-sky-400/20 text-sky-100" : "bg-violet-400/25 text-violet-100"
      )}
    >
      {kind === "basic" ? "Basic" : "Coming soon"}
    </span>
  );
}

function usePersonal(personal: PersonalPrefs) {
  const [prefs, setPrefs] = useState(personal);
  const [saving, setSaving] = useState<string | null>(null);
  async function save(patch: Partial<PersonalPrefs>) {
    const key = Object.keys(patch)[0];
    setSaving(key);
    const before = prefs;
    setPrefs({ ...prefs, ...patch });
    const res = await fetch("/api/profile/update", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    });
    setSaving(null);
    if (!res.ok) {
      setPrefs(before);
      toast.error("Couldn't save. Try again.");
      return false;
    }
    return true;
  }
  return { prefs, setPrefs, save, saving };
}

function WhatsAppSection({ personal }: { personal: PersonalPrefs }) {
  const { prefs, setPrefs, save, saving } = usePersonal(personal);
  const [phone, setPhone] = useState(personal.phone ?? "");
  const phoneValid = /^\+?[1-9]\d{7,14}$/.test(phone.replace(/[\s-]/g, ""));
  const phoneDirty = phone !== (prefs.phone ?? "");

  return (
    <section id="whatsapp" className="scroll-anchor">
      <Section title="WhatsApp" description="Alerts on WhatsApp for your own account" icon={MessageCircle} theme="graphite" badge={<ChannelBadge kind="basic" />} contentClassName="space-y-4">
        <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
          <div className="space-y-1.5">
            <Label htmlFor="wa-phone" className="text-xs">
              Your phone number (with country code)
            </Label>
            <div className="flex gap-2">
              <Input id="wa-phone" type="tel" placeholder="+91 98765 43210" value={phone} onChange={(e) => setPhone(e.target.value)} className="h-9 max-w-xs" />
              <Button
                size="sm"
                variant="outline"
                className="h-9"
                disabled={!phoneDirty || (phone !== "" && !phoneValid) || saving === "phone"}
                onClick={async () => {
                  const value = phone.replace(/[\s-]/g, "") || null;
                  if (await save(value ? { phone: value } : { phone: null, notify_whatsapp: false })) {
                    setPrefs((p) => ({ ...p, phone: value, notify_whatsapp: value ? p.notify_whatsapp : false }));
                    toast.success("Phone number saved");
                  }
                }}
              >
                Save
              </Button>
            </div>
            {phone !== "" && !phoneValid && <p className="text-xs text-destructive">Use international format, e.g. +919876543210.</p>}
          </div>
          <div className="flex items-center gap-2">
            <span className="text-xs text-muted-foreground">WhatsApp alerts</span>
            <Switch
              id="wa-on"
              checked={prefs.notify_whatsapp}
              disabled={!prefs.phone || saving === "notify_whatsapp"}
              onCheckedChange={(v) => save({ notify_whatsapp: v })}
            />
            <Label htmlFor="wa-on" className="sr-only">
              WhatsApp alerts on or off
            </Label>
          </div>
        </div>
        <p className="rounded-lg bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
          First time? Send <code className="rounded bg-background px-1">I allow callmebot</code> to <strong>+34 684 36 57 64</strong> on WhatsApp to activate free alerts.
          Customer-wide WhatsApp recipients and per-level rules are coming soon.
        </p>
      </Section>
    </section>
  );
}

function SmsSection() {
  return (
    <section id="sms" className="scroll-anchor">
      <Section title="SMS" description="Text-message alerts" icon={Smartphone} theme="graphite" badge={<ChannelBadge kind="soon" />}>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm text-muted-foreground">
            SMS alerts to multiple mobile numbers, following the same alert levels, are planned for a future release.
          </p>
          <div className="flex items-center gap-2 opacity-60">
            <span className="text-xs text-muted-foreground">SMS alerts</span>
            <Switch id="sms-on" checked={false} disabled onCheckedChange={() => {}} />
            <Label htmlFor="sms-on" className="sr-only">
              SMS alerts (not available yet)
            </Label>
          </div>
        </div>
      </Section>
    </section>
  );
}

function TelegramSection({ personal }: { personal: PersonalPrefs }) {
  const { prefs, save, saving } = usePersonal(personal);
  const linked = !!prefs.telegram_chat_id;
  return (
    <section id="telegram" className="scroll-anchor">
      <Section title="Telegram" description="Alerts in Telegram for your own account" icon={Send} theme="graphite" badge={<ChannelBadge kind="basic" />}>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-2 text-sm">
            {linked ? (
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
            ) : (
              <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
            )}
            <span>
              {linked ? "Linked — alerts can be delivered to your Telegram." : "Not linked yet."}
              {!linked && (
                <span className="block text-xs text-muted-foreground">
                  Message the Sortyx bot with <code className="rounded bg-muted px-1">/start {prefs.email}</code> to link your account.
                </span>
              )}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-xs text-muted-foreground">Telegram alerts</span>
            <Switch
              id="tg-on"
              checked={prefs.notify_telegram}
              disabled={!linked || saving === "notify_telegram"}
              onCheckedChange={(v) => save({ notify_telegram: v })}
            />
            <Label htmlFor="tg-on" className="sr-only">
              Telegram alerts on or off
            </Label>
          </div>
        </div>
      </Section>
    </section>
  );
}
