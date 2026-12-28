import { requireCustomerScope } from "@/lib/portal/customer-scope";
import { AlertSettingsView } from "@/components/alerts/alert-settings-view";
import { PageHeader } from "@/components/portal/portal-ui";

export const dynamic = "force-dynamic";

/** Customer: manage their own alert levels and recipients. */
export default async function PortalAlertSettingsPage() {
  const { profile, customerId } = await requireCustomerScope();

  if (!customerId) {
    return (
      <div className="space-y-6 animate-fade-in">
        <PageHeader eyebrow="Alerts" title="Alert Settings" description="Your account isn't linked to a customer yet. Contact your administrator." />
      </div>
    );
  }

  return (
    <AlertSettingsView
      scope="customer"
      initialCustomerId={customerId}
      personal={{
        email: profile.email,
        phone: profile.phone,
        notify_whatsapp: !!profile.notify_whatsapp,
        notify_telegram: !!profile.notify_telegram,
        telegram_chat_id: profile.telegram_chat_id,
      }}
    />
  );
}
