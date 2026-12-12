import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { getProfile } from "@/lib/auth/get-profile";
import { redirect } from "next/navigation";
import { canManageBins } from "@/lib/auth/rbac";
import { Button } from "@/components/ui/button";
import { DeleteButton } from "@/components/ui/delete-button";
import { EmptyState } from "@/components/ui/empty-state";
import { HeaderCount, PageHeader, Section, StatTile } from "@/components/ui/app-ui";
import { headerTheme, onDarkButton } from "@/lib/ui-theme";
import { cn } from "@/lib/utils";
import { Building2, Mail, MapPin, Pencil, Phone, Plus, Trash2, UserX, Users } from "lucide-react";

type CustomerBin = { id: string; device_id: string; latest_fill_level: number | null };

const dotFor = (fill: number) => (fill >= 85 ? "bg-red-500" : fill >= 60 ? "bg-amber-500" : "bg-emerald-500");

export default async function CustomersPage() {
  const profile = await getProfile();
  if (!profile || !canManageBins(profile.role)) redirect("/dashboard");

  const supabase = await createClient();
  const { data } = await supabase
    .from("customers")
    .select("id, name, email, phone, address, bins(id, device_id, latest_fill_level)")
    .order("name");

  const customers = (data ?? []).map((c) => ({ ...c, bins: ((c.bins ?? []) as CustomerBin[]).slice().sort((a, b) => a.device_id.localeCompare(b.device_id)) }));
  const assigned = customers.reduce((s, c) => s + c.bins.length, 0);
  const withoutBins = customers.filter((c) => c.bins.length === 0).length;

  const addButton = (
    <Button asChild size="sm" className="bg-white text-slate-900 hover:bg-white/90">
      <Link href="/admin/customers/new">
        <Plus className="mr-1.5 h-4 w-4" />
        Add customer
      </Link>
    </Button>
  );

  return (
    <div className="space-y-6 animate-fade-in">
      <PageHeader
        eyebrow="Administration"
        title="Customers"
        theme="indigo"
        description="Manage the clients who use your smart bins and the bins assigned to them."
        actions={addButton}
      />

      <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-3">
        <StatTile label="Customers" value={customers.length} icon={<Users />} tone="primary" />
        <StatTile label="Assigned Bins" value={assigned} icon={<Trash2 />} tone="sky" href="/bins" hint="Across all customers" />
        <StatTile label="Without Bins" value={withoutBins} icon={<UserX />} tone="amber" emphasize={withoutBins > 0} hint="Assign bins when adding or editing a bin" />
      </div>

      {customers.length === 0 ? (
        <div className="rounded-xl border bg-card card-shadow">
          <EmptyState
            icon={Users}
            title="No customers yet"
            description="Add a customer, then assign bins to them when adding or editing bins."
            action={
              <Button asChild size="sm">
                <Link href="/admin/customers/new">
                  <Plus className="mr-1.5 h-4 w-4" />
                  Add customer
                </Link>
              </Button>
            }
          />
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {customers.map((c, i) => (
            <Section
              key={c.id}
              title={c.name}
              icon={<Building2 />}
              theme={headerTheme(i)}
              badge={<HeaderCount>{c.bins.length}</HeaderCount>}
              description={`${c.bins.length} bin${c.bins.length !== 1 ? "s" : ""} assigned`}
              contentClassName="flex flex-col gap-3 text-xs"
              action={
                <div className="flex items-center gap-1">
                  <Button variant="ghost" size="icon-sm" asChild className={cn("h-7 w-7", onDarkButton)} aria-label={`Edit ${c.name}`}>
                    <Link href={`/admin/customers/${c.id}/edit`}>
                      <Pencil className="h-3.5 w-3.5" />
                    </Link>
                  </Button>
                  <DeleteButton
                    id={c.id}
                    path="admin/customers"
                    onDark
                    iconOnly
                    label={`Delete ${c.name}`}
                    description={`Permanently delete ${c.name} and all ${c.bins.length} assigned bin${c.bins.length !== 1 ? "s" : ""}. All bins, compartments, telemetry, and alerts will be lost. This cannot be undone.`}
                  />
                </div>
              }
            >
              <div className="space-y-1.5 text-muted-foreground">
                <ContactRow icon={<Mail className="h-3.5 w-3.5" />} value={c.email} />
                <ContactRow icon={<Phone className="h-3.5 w-3.5" />} value={c.phone} />
                <ContactRow icon={<MapPin className="h-3.5 w-3.5" />} value={c.address} />
                {!c.email && !c.phone && !c.address && <p className="italic">No contact details</p>}
              </div>
              <div className="border-t pt-3">
                <p className="mb-1.5 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Assigned bins</p>
                <div className="flex flex-wrap gap-1.5">
                  {c.bins.length === 0 ? (
                    <span className="text-[11px] italic text-muted-foreground">None yet</span>
                  ) : (
                    c.bins.map((b) => (
                      <Link
                        key={b.id}
                        href={`/bins/${b.id}`}
                        title={`${b.device_id} · ${Math.round(b.latest_fill_level ?? 0)}% full`}
                        className="inline-flex items-center gap-1.5 rounded-md border bg-card px-2 py-0.5 font-mono text-[10px] transition-colors hover:border-primary/40 hover:text-primary"
                      >
                        <span className={cn("h-1.5 w-1.5 rounded-full", dotFor(b.latest_fill_level ?? 0))} />
                        {b.device_id}
                      </Link>
                    ))
                  )}
                </div>
              </div>
            </Section>
          ))}
        </div>
      )}
    </div>
  );
}

function ContactRow({ icon, value }: { icon: React.ReactNode; value: string | null }) {
  if (!value) return null;
  return (
    <div className="flex items-center gap-2">
      <span className="shrink-0">{icon}</span>
      <span className="truncate">{value}</span>
    </div>
  );
}
