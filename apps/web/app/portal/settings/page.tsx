import { NotificationPreferences } from "@/components/settings/notification-preferences";
import { PageHeader } from "@/components/portal/portal-ui";

export default function PortalSettingsPage() {
  return (
    <div className="space-y-6 animate-fade-in">
      <PageHeader eyebrow="Account" title="Settings" description="Manage your notification preferences" />
      <NotificationPreferences themed />
    </div>
  );
}
