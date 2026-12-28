"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowRight, BellRing, Loader2, Mail, MessageCircle, Send, Smartphone, UserRound } from "lucide-react";
import { toast } from "sonner";
import { Section } from "@/components/ui/app-ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

/** Account details + a pointer to Alert Settings, where notifications are managed now. */
export function AccountSettings({
  fullName,
  email,
  roleLabel,
  customerName,
  alertsHref,
}: {
  fullName: string | null;
  email: string;
  roleLabel: string;
  customerName?: string | null;
  alertsHref: string;
}) {
  const [name, setName] = useState(fullName ?? "");
  const [saved, setSaved] = useState(fullName ?? "");
  const [saving, setSaving] = useState(false);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    const res = await fetch("/api/profile/update", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ full_name: name.trim() || null }),
    });
    setSaving(false);
    if (!res.ok) {
      const j = await res.json().catch(() => ({}));
      toast.error(j.error ?? "Couldn't save your name");
      return;
    }
    setSaved(name.trim());
    toast.success("Profile updated");
  }

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Section title="Profile" description="Your sign-in details" icon={UserRound} theme="indigo" contentClassName="space-y-4">
        <form onSubmit={save} className="space-y-2">
          <Label htmlFor="full-name">Full name</Label>
          <div className="flex gap-2">
            <Input id="full-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={120} placeholder="Your name" />
            <Button type="submit" disabled={saving || name.trim() === saved}>
              {saving && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
              Save
            </Button>
          </div>
        </form>
        <dl className="grid grid-cols-[110px_1fr] gap-y-2 text-sm">
          <dt className="text-muted-foreground">Email</dt>
          <dd className="truncate font-medium">{email}</dd>
          <dt className="text-muted-foreground">Role</dt>
          <dd className="font-medium">{roleLabel}</dd>
          {customerName && (
            <>
              <dt className="text-muted-foreground">Customer</dt>
              <dd className="font-medium">{customerName}</dd>
            </>
          )}
        </dl>
      </Section>

      <Section title="Alerts & notifications" description="Now managed in Alert Settings" icon={BellRing} theme="teal" contentClassName="space-y-4">
        <p className="text-sm text-muted-foreground">
          Alert levels, email recipients, WhatsApp, SMS and Telegram notifications have moved to one place under Alerts.
        </p>
        <ul className="grid grid-cols-2 gap-2 text-sm">
          {[
            { icon: Mail, label: "Email recipients" },
            { icon: MessageCircle, label: "WhatsApp" },
            { icon: Smartphone, label: "SMS" },
            { icon: Send, label: "Telegram" },
          ].map(({ icon: Icon, label }) => (
            <li key={label} className="flex items-center gap-2 rounded-lg border bg-muted/30 px-3 py-2">
              <Icon className="h-4 w-4 text-muted-foreground" /> {label}
            </li>
          ))}
        </ul>
        <Button asChild>
          <Link href={alertsHref}>
            Open Alert Settings <ArrowRight className="ml-1.5 h-4 w-4" />
          </Link>
        </Button>
      </Section>
    </div>
  );
}
