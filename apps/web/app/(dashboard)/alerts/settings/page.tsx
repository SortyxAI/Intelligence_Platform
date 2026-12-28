import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getProfile } from "@/lib/auth/get-profile";
import { AlertSettingsView } from "@/components/alerts/alert-settings-view";

export const dynamic = "force-dynamic";

/** Admin: manage alert levels and recipients for any customer in the organisation. */
export default async function AdminAlertSettingsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const profile = await getProfile();
  if (!profile) redirect("/login");
  if (profile.role !== "admin") redirect("/portal/alerts/settings");

  const supabase = await createClient();
  const { data: customers } = await supabase.from("customers").select("id, name").order("name");
  const list = customers ?? [];

  const sp = await searchParams;
  const requested = typeof sp.customer === "string" ? sp.customer : null;
  const initialCustomerId = list.find((c) => c.id === requested)?.id ?? list[0]?.id ?? null;

  return (
    <AlertSettingsView
      scope="org"
      customers={list}
      initialCustomerId={initialCustomerId}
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
