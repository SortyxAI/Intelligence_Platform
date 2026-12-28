import { PageHeader } from "@/components/portal/portal-ui";
import { AccountSettings } from "@/components/settings/account-settings";
import { requireCustomerScope } from "@/lib/portal/customer-scope";
import { createClient } from "@/lib/supabase/server";
import { ROLE_LABELS } from "@/lib/auth/rbac";

export const dynamic = "force-dynamic";

export default async function PortalSettingsPage() {
  const { profile, customerId } = await requireCustomerScope();
  const supabase = await createClient();
  const { data: customer } = customerId
    ? await supabase.from("customers").select("name").eq("id", customerId).maybeSingle()
    : { data: null };

  return (
    <div className="space-y-6 animate-fade-in">
      <PageHeader eyebrow="Account" title="Settings" description="Your profile. Alert notifications are managed under Alerts → Manage alerts." />
      <AccountSettings
        fullName={profile.full_name}
        email={profile.email}
        roleLabel={ROLE_LABELS[profile.role] ?? profile.role}
        customerName={customer?.name ?? null}
        alertsHref="/portal/alerts/settings"
      />
    </div>
  );
}
