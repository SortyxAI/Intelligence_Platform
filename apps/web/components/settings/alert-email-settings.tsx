"use client";

import { useEffect, useState } from "react";
import { BellRing, CheckCircle2, ExternalLink, Loader2, Mail, Send, XCircle } from "lucide-react";
import { toast } from "sonner";
import { Section } from "@/components/ui/app-ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { cn, formatRelativeTime } from "@/lib/utils";

type Settings = {
  migrationApplied: boolean;
  threshold: number;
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
  recent: {
    id: string;
    kind: string;
    status: string;
    recipients: string[];
    fill_level: number | null;
    error: string | null;
    created_at: string;
    bins: { device_id: string } | null;
  }[];
};

const STATUS_STYLE: Record<string, string> = {
  sent: "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-400",
  partial: "bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-400",
  failed: "bg-red-50 text-red-700 dark:bg-red-500/15 dark:text-red-400",
  skipped: "bg-muted text-muted-foreground",
};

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

/** Admin-only: bin-full email alert settings, SMTP health, test send and preview. */
export function AlertEmailSettings({ adminEmail }: { adminEmail: string }) {
  const [data, setData] = useState<Settings | null>(null);
  const [threshold, setThreshold] = useState("90");
  const [saving, setSaving] = useState(false);
  const [testTo, setTestTo] = useState(adminEmail);
  const [testing, setTesting] = useState(false);

  async function load() {
    const res = await fetch("/api/admin/alert-settings", { cache: "no-store" });
    if (!res.ok) return;
    const json = (await res.json()) as Settings;
    setData(json);
    setThreshold(String(Math.round(json.threshold)));
  }

  useEffect(() => {
    load();
  }, []);

  async function save(patch: { threshold?: number; enabled?: boolean }) {
    setSaving(true);
    const res = await fetch("/api/admin/alert-settings", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    });
    const json = await res.json().catch(() => ({}));
    setSaving(false);
    if (!res.ok) {
      toast.error(json.error ?? "Could not save settings");
      return;
    }
    toast.success("Alert settings saved");
    load();
  }

  async function sendTest() {
    setTesting(true);
    const res = await fetch("/api/admin/alert-settings/test", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ to: testTo }),
    });
    const json = await res.json().catch(() => ({}));
    setTesting(false);
    if (!res.ok) {
      toast.error(json.error ?? "Test email failed", { duration: 10000 });
    } else {
      toast.success(`Test email sent to ${json.to}`);
    }
    load();
  }

  const t = Number(threshold);
  const thresholdValid = Number.isFinite(t) && t >= 50 && t <= 100;
  const dirty = data && thresholdValid && Math.round(t) !== Math.round(data.threshold);

  return (
    <Section
      title="Bin-full email alerts"
      description="Email the customer assigned to a bin when it reaches the alert level"
      icon={BellRing}
      theme="teal"
      contentClassName="space-y-6"
    >
      {!data ? (
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading…
        </div>
      ) : (
        <>
          {!data.migrationApplied && (
            <p className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-300">
              Database migration <code>020_bin_full_email_alerts.sql</code> has not been applied yet. Apply it in Supabase to
              enable these alerts.
            </p>
          )}

          <div className="grid gap-6 lg:grid-cols-2">
            {/* Settings */}
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-4 rounded-lg border p-3">
                <div>
                  <Label htmlFor="alert-enabled" className="text-sm font-medium">
                    Send bin-full emails
                  </Label>
                  <p className="text-xs text-muted-foreground">One email per fill cycle, re-armed after emptying.</p>
                </div>
                <Switch
                  id="alert-enabled"
                  checked={data.enabled}
                  disabled={saving || !data.migrationApplied}
                  onCheckedChange={(v) => save({ enabled: v })}
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="alert-threshold">Alert when a bin reaches</Label>
                <div className="flex items-center gap-2">
                  <div className="relative w-28">
                    <Input
                      id="alert-threshold"
                      type="number"
                      min={50}
                      max={100}
                      step={1}
                      value={threshold}
                      onChange={(e) => setThreshold(e.target.value)}
                      className="pr-7"
                      disabled={!data.migrationApplied}
                    />
                    <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">
                      %
                    </span>
                  </div>
                  <Button size="sm" onClick={() => save({ threshold: Math.round(t) })} disabled={!dirty || saving}>
                    {saving && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
                    Save
                  </Button>
                </div>
                <p className={cn("text-xs", thresholdValid ? "text-muted-foreground" : "text-destructive")}>
                  {thresholdValid
                    ? `Default 90%. Re-arms once the bin drops below ${Math.max(0, Math.round(t) - 20)}%.`
                    : "Enter a value between 50 and 100."}
                </p>
              </div>

              <div className="space-y-2">
                <Label htmlFor="alert-test-to">Send a test email</Label>
                <div className="flex flex-col gap-2 sm:flex-row">
                  <Input
                    id="alert-test-to"
                    type="email"
                    value={testTo}
                    onChange={(e) => setTestTo(e.target.value)}
                    placeholder="you@example.com"
                  />
                  <Button onClick={sendTest} disabled={testing || !data.smtp.configured || !testTo} className="shrink-0">
                    {testing ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Send className="mr-1.5 h-4 w-4" />}
                    Send test
                  </Button>
                </div>
                <Button variant="link" size="sm" asChild className="h-auto px-0 text-xs">
                  <a href="/api/admin/alert-settings/preview" target="_blank" rel="noreferrer">
                    Preview the alert email <ExternalLink className="ml-1 h-3 w-3" />
                  </a>
                </Button>
              </div>
            </div>

            {/* Health */}
            <div className="space-y-3 rounded-lg border bg-muted/20 p-4">
              <p className="flex items-center gap-2 text-sm font-semibold">
                <Mail className="h-4 w-4" /> Delivery setup
              </p>
              <ul className="space-y-2">
                <Check
                  ok={data.smtp.configured}
                  label={data.smtp.configured ? `SMTP ready · ${data.smtp.host}:${data.smtp.port}` : "SMTP not configured"}
                  hint={data.smtp.configured ? `From ${data.smtp.from}` : `Set ${data.smtp.missing.join(", ")} in Vercel`}
                />
                <Check
                  ok={data.smtp.webhookSecretSet}
                  label="Webhook secret"
                  hint={data.smtp.webhookSecretSet ? undefined : "Set ALERT_WEBHOOK_SECRET in Vercel and the Supabase vault"}
                />
                <Check
                  ok={data.smtp.appUrlSet}
                  label="App URL for links & logo"
                  hint={data.smtp.appUrlSet ? undefined : "Set APP_URL in Vercel"}
                />
                <Check ok={data.migrationApplied} label="Database trigger (migration 020)" />
              </ul>
            </div>
          </div>

          {/* Recent deliveries */}
          <div>
            <p className="mb-2 text-sm font-semibold">Recent emails</p>
            {data.recent.length === 0 ? (
              <p className="text-sm text-muted-foreground">No alert emails yet.</p>
            ) : (
              <ul className="divide-y rounded-lg border">
                {data.recent.map((r) => (
                  <li key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-sm">
                    <span className={cn("rounded px-1.5 py-0.5 text-[11px] font-semibold capitalize", STATUS_STYLE[r.status] ?? STATUS_STYLE.skipped)}>
                      {r.status}
                    </span>
                    <span className="font-medium">
                      {r.kind === "test" ? "Test email" : `Bin ${r.bins?.device_id ?? "—"}`}
                      {r.fill_level != null && <span className="text-muted-foreground"> · {Math.round(r.fill_level)}%</span>}
                    </span>
                    <span className="min-w-0 flex-1 truncate text-muted-foreground" title={r.error ?? r.recipients.join(", ")}>
                      {r.error ?? r.recipients.join(", ")}
                    </span>
                    <span className="text-xs text-muted-foreground">{formatRelativeTime(r.created_at)}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      )}
    </Section>
  );
}
