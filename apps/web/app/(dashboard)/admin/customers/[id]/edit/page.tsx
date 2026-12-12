import { PageHeader } from "@/components/ui/app-ui";
import { createClient } from "@/lib/supabase/server";
import { getProfile } from "@/lib/auth/get-profile";
import { redirect, notFound } from "next/navigation";
import { canManageBins } from "@/lib/auth/rbac";
import { CustomerForm } from "@/components/customers/customer-form";

export default async function EditCustomerPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const profile = await getProfile();
  if (!profile || !canManageBins(profile.role)) redirect("/dashboard");
  if (!profile.organization_id) redirect("/dashboard");

  const supabase = await createClient();
  const { data: customer } = await supabase
    .from("customers")
    .select("id, name, email, phone, address")
    .eq("id", id)
    .single();

  if (!customer) notFound();

  return (
    <div className="mx-auto max-w-3xl space-y-6 animate-fade-in">
      <PageHeader eyebrow="Administration" title="Edit customer" description={customer.name} />
      <CustomerForm
        organizationId={profile.organization_id}
        initial={customer}
      />
    </div>
  );
}
