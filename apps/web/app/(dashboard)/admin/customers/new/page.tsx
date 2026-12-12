import { PageHeader } from "@/components/ui/app-ui";
import { getProfile } from "@/lib/auth/get-profile";
import { redirect } from "next/navigation";
import { canManageBins } from "@/lib/auth/rbac";
import { CustomerForm } from "@/components/customers/customer-form";

export default async function NewCustomerPage() {
  const profile = await getProfile();
  if (!profile || !canManageBins(profile.role)) redirect("/dashboard");
  if (!profile.organization_id) redirect("/dashboard");

  return (
    <div className="mx-auto max-w-3xl space-y-6 animate-fade-in">
      <PageHeader eyebrow="Administration" title="Add customer" description="Create a client to assign bins to" />
      <CustomerForm organizationId={profile.organization_id} />
    </div>
  );
}
