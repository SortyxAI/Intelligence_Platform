import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/empty-state";
import { HeaderCount, PageHeader, Section, StatTile } from "@/components/ui/app-ui";
import { STATUS_META } from "@/lib/portal/bin-status";
import { formatRelativeTime } from "@/lib/utils";
import { ArrowUpRight, Key, KeyRound, ShieldAlert, ShieldCheck, Trash2 } from "lucide-react";

export default async function BinAuthPage() {
  const supabase = await createClient();

  const { data } = await supabase
    .from("bins")
    .select("id, device_id, location_name, status, api_key, credentials_updated_at, last_seen_at, customers(name)")
    .order("device_id");

  const bins = data ?? [];
  const authenticated = bins.filter((b) => b.api_key).length;
  const missing = bins.length - authenticated;

  return (
    <div className="space-y-6 animate-fade-in">
      <PageHeader
        eyebrow="Administration"
        title="Bin Authentication"
        theme="indigo"
        description="API keys and MQTT credentials for smart bin integration. Generate or revoke them from a bin's detail page."
      />

      <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-3">
        <StatTile label="Total Bins" value={bins.length} icon={<Trash2 />} tone="primary" href="/bins" />
        <StatTile
          label="Authenticated"
          value={authenticated}
          icon={<ShieldCheck />}
          tone="emerald"
          hint={bins.length ? `${Math.round((authenticated / bins.length) * 100)}% of fleet` : undefined}
        />
        <StatTile
          label="Not Configured"
          value={missing}
          icon={<ShieldAlert />}
          tone="amber"
          emphasize={missing > 0}
          hint={missing > 0 ? "Open a bin to generate credentials" : "Every bin has credentials"}
        />
      </div>

      <Section
        title="Credentials by Bin"
        description="Key prefix only — full keys are shown once on the bin page"
        icon={<KeyRound />}
        theme="teal"
        badge={<HeaderCount>{bins.length}</HeaderCount>}
        contentClassName="p-0 sm:p-0"
      >
        {bins.length === 0 ? (
          <EmptyState icon={Trash2} title="No bins found" description="Create a bin first" className="py-12" />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px]">
              <thead>
                <tr className="border-b bg-muted/40 text-left text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                  <th className="px-4 py-3">Device</th>
                  <th className="px-4 py-3">Credentials</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Customer</th>
                  <th className="px-4 py-3">Location</th>
                  <th className="px-4 py-3">Last telemetry</th>
                  <th className="px-4 py-3 text-right">
                    <span className="sr-only">Open</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {bins.map((bin) => {
                  const meta = STATUS_META[bin.status] ?? { label: bin.status, variant: "neutral" as const };
                  const customer = (bin.customers as unknown as { name: string } | null)?.name;
                  return (
                    <tr key={bin.id} className="border-b text-sm transition-colors last:border-0 hover:bg-accent/30">
                      <td className="px-4 py-3 font-mono text-xs font-semibold">{bin.device_id}</td>
                      <td className="px-4 py-3">
                        {bin.api_key ? (
                          <div className="space-y-1">
                            <Badge variant="success" className="text-[10px]">
                              <ShieldCheck className="mr-1 h-3 w-3" />
                              Authenticated
                            </Badge>
                            <p className="flex items-center gap-1 text-[10px] text-muted-foreground">
                              <Key className="h-3 w-3" />
                              <code className="font-mono">{bin.api_key.slice(0, 12)}…</code>
                              {bin.credentials_updated_at && <span>· {new Date(bin.credentials_updated_at).toLocaleDateString()}</span>}
                            </p>
                          </div>
                        ) : (
                          <Badge variant="warning" className="text-[10px]">
                            Not configured
                          </Badge>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <Badge variant={meta.variant} className="text-[10px]">
                          {meta.label}
                        </Badge>
                      </td>
                      <td className="px-4 py-3 text-xs">{customer ?? <span className="text-muted-foreground">Unassigned</span>}</td>
                      <td className="px-4 py-3 text-xs text-muted-foreground">{bin.location_name ?? "—"}</td>
                      <td className="px-4 py-3 text-xs text-muted-foreground">
                        {bin.last_seen_at ? formatRelativeTime(bin.last_seen_at) : "Never"}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <Button variant="outline" size="sm" asChild className="h-7 text-xs">
                          <Link href={`/bins/${bin.id}#credentials`}>
                            {bin.api_key ? "Manage" : "Set up"}
                            <ArrowUpRight className="ml-1 h-3.5 w-3.5" />
                          </Link>
                        </Button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Section>
    </div>
  );
}
