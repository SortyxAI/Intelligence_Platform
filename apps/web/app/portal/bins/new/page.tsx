import { redirect } from "next/navigation";
import { PageHeader } from "@/components/ui/app-ui";
import { createClient } from "@/lib/supabase/server";
import { requireCustomerScope } from "@/lib/portal/customer-scope";
import { BinForm } from "@/components/bins/bin-form";

export const dynamic = "force-dynamic";

export default async function PortalNewBinPage() {
  const { profile, customerId } = await requireCustomerScope();
  // A customer login that isn't linked to a customer record can't own bins.
  if (!customerId) redirect("/portal/bins");

  const supabase = await createClient();
  const [{ data: customer }, { data: compartmentLabelRows }] = await Promise.all([
    supabase.from("customers").select("id, name").eq("id", customerId).maybeSingle(),
    // RLS limits this to the customer's own bins' labels.
    supabase.from("bin_compartments").select("label").order("label"),
  ]);
  if (!customer) redirect("/portal/bins");

  const compartmentLabelOptions = [
    ...new Set((compartmentLabelRows ?? []).map(({ label }) => label.trim()).filter(Boolean)),
  ];

  return (
    <div className="mx-auto max-w-4xl space-y-6 animate-fade-in">
      <PageHeader
        eyebrow="Fleet"
        title="Add bin"
        theme="indigo"
        description={`Register a new smart waste bin for ${customer.name}`}
      />
      <BinForm
        customers={[customer]}
        organizationId={profile.organization_id ?? ""}
        compartmentLabelOptions={compartmentLabelOptions}
        lockedCustomer={customer}
        afterCreateHref="/portal/bins#bin-{id}"
      />
    </div>
  );
}
