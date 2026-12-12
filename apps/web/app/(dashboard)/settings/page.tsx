import { PageHeader } from "@/components/ui/app-ui";
import { NotificationPreferences } from "@/components/settings/notification-preferences";

export default function SettingsPage() {
  return (
    <div className="space-y-6 animate-fade-in">
      <PageHeader
        eyebrow="Account"
        title="Settings"
        theme="indigo"
        description="Manage your notification preferences"
      />
      <NotificationPreferences />
    </div>
  );
}
