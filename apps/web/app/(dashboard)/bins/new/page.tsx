import { PageHeader } from "@/components/ui/app-ui";
import { createClient } from "@/lib/supabase/server";
import { getProfile } from "@/lib/auth/get-profile";
import { canManageBins } from "@/lib/auth/rbac";
import { redirect } from "next/navigation";
import { BinForm } from "@/components/bins/bin-form";

export default async function NewBinPage() {
  const profile = await getProfile();
  if (!profile || !canManageBins(profile.role)) {
    redirect("/bins");
  }

  const supabase = await createClient();
  const [{ data: customers }, { data: compartmentLabelRows }] = await Promise.all([
    supabase.from("customers").select("id, name").order("name"),
    supabase.from("bin_compartments").select("label").order("label"),
  ]);
  const compartmentLabelOptions = [...new Set((compartmentLabelRows ?? []).map(({ label }) => label.trim()).filter(Boolean))];

  return (
    <div className="mx-auto max-w-4xl space-y-6 animate-fade-in">
      <PageHeader eyebrow="Fleet" title="Add bin" description="Register a new smart waste bin" />
      <BinForm
        customers={customers ?? []}
        organizationId={profile.organization_id!}
        compartmentLabelOptions={compartmentLabelOptions}
      />
    </div>
  );
}
