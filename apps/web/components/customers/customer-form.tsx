"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { FormActions, Section } from "@/components/ui/app-ui";
import { Building2 } from "lucide-react";

export type CustomerRecord = {
  id?: string;
  name: string;
  email: string | null;
  phone: string | null;
  address: string | null;
};

export function CustomerForm({
  organizationId,
  initial,
}: {
  organizationId: string;
  initial?: CustomerRecord;
}) {
  const router = useRouter();
  const isEdit = Boolean(initial?.id);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState(initial?.name ?? "");
  const [email, setEmail] = useState(initial?.email ?? "");
  const [password, setPassword] = useState("");
  const [phone, setPhone] = useState(initial?.phone ?? "");
  const [address, setAddress] = useState(initial?.address ?? "");

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);

    if (isEdit && initial?.id) {
      const supabase = createClient();
      const { error: updateError } = await supabase
        .from("customers")
        .update({ organization_id: organizationId, name, email: email || null, phone: phone || null, address: address || null })
        .eq("id", initial.id);
      if (updateError) {
        setError(updateError.message);
        setLoading(false);
        return;
      }
      router.push("/admin/customers");
      router.refresh();
    } else {
      const res = await fetch("/api/admin/customers/create", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password, name, phone, address }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Failed to create customer");
        setLoading(false);
        return;
      }
      router.push("/admin/customers");
      router.refresh();
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-6">
      <Section
        title="Customer Details"
        description={isEdit ? "Contact details for this customer" : "Creates the customer and their portal login"}
        icon={Building2}
        theme="teal"
        contentClassName="grid gap-4 sm:grid-cols-2"
      >
          <div className="space-y-2">
            <Label>Name *</Label>
            <Input value={name} onChange={(e) => setName(e.target.value)} required />
          </div>
          <div className="space-y-2">
            <Label>Email *</Label>
            <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required={!isEdit} />
          </div>
          {!isEdit && (
            <div className="space-y-2">
              <Label>Password *</Label>
              <Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required minLength={6} />
              <p className="text-xs text-muted-foreground">At least 6 characters</p>
            </div>
          )}
          <div className="space-y-2">
            <Label>Phone</Label>
            <Input value={phone} onChange={(e) => setPhone(e.target.value)} />
          </div>
          <div className="space-y-2 sm:col-span-2">
            <Label>Address</Label>
            <Input value={address} onChange={(e) => setAddress(e.target.value)} />
          </div>
      </Section>

      <FormActions
        error={error}
        loading={loading}
        submitLabel={isEdit ? "Save changes" : "Create customer"}
        onCancel={() => router.back()}
      />
    </form>
  );
}
