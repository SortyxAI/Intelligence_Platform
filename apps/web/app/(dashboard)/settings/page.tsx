import { PageHeader } from "@/components/ui/app-ui";
import { AccountSettings } from "@/components/settings/account-settings";
import { getProfile } from "@/lib/auth/get-profile";
import { ROLE_LABELS } from "@/lib/auth/rbac";

export default async function SettingsPage() {
  const profile = await getProfile();
  return (
    <div className="space-y-6 animate-fade-in">
      <PageHeader eyebrow="Account" title="Settings" theme="indigo" description="Your profile. Alert notifications are managed under Alerts → Manage alerts." />
      <AccountSettings
        fullName={profile?.full_name ?? null}
        email={profile?.email ?? ""}
        roleLabel={profile ? ROLE_LABELS[profile.role] ?? profile.role : ""}
        alertsHref="/alerts/settings"
      />
    </div>
  );
}
