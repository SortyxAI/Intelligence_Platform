import { PageHeader } from "@/components/ui/app-ui";
import { NotificationPreferences } from "@/components/settings/notification-preferences";
import { AlertEmailSettings } from "@/components/settings/alert-email-settings";
import { getProfile } from "@/lib/auth/get-profile";

export default async function SettingsPage() {
  const profile = await getProfile();
  const isAdmin = profile?.role === "admin";

  return (
    <div className="space-y-6 animate-fade-in">
      <PageHeader
        eyebrow="Account"
        title="Settings"
        theme="indigo"
        description={isAdmin ? "Notification preferences and bin alert emails" : "Manage your notification preferences"}
      />
      {isAdmin && <AlertEmailSettings adminEmail={profile?.email ?? ""} />}
      <NotificationPreferences />
    </div>
  );
}
