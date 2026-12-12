"use client";

import { useState } from "react";
import { ChevronDown, IndianRupee, Info, Leaf, Recycle, Scale } from "lucide-react";
import { cn } from "@/lib/utils";
import { formatInr, formatKg, type ImpactSummary } from "@/lib/impact/compartment-impact";
import { Section, StatTile, TONES, type HeaderTheme } from "@/components/portal/portal-ui";

/**
 * Impact & Recovery — Total Weight, CO₂ Saved, Material Value.
 * The same component renders the customer-wide total (dashboard) and a single
 * bin (Bin Card); the caller decides the scope by what it passes to computeImpact().
 */
export function ImpactPanel({
  impact,
  theme = "teal",
  id,
}: {
  impact: ImpactSummary;
  theme?: HeaderTheme;
  id?: string;
}) {
  return (
    <Section
      id={id}
      title="Impact & Recovery"
      description="Total across all your bins · updates with every telemetry reading"
      icon={Recycle}
      theme={theme}
      contentClassName="space-y-3"
    >
      <div className="grid gap-3 sm:grid-cols-3 sm:gap-4">
        <StatTile
          label="Total Weight"
          value={formatKg(impact.totalWeightKg)}
          icon={Scale}
          tone="sky"
          hint={
            <>
              {formatKg(impact.recyclableWeightKg)} recyclable · {formatKg(impact.nonRecyclableWeightKg)} non-recyclable
            </>
          }
        />
        <StatTile
          label="CO₂ Saved"
          value={formatKg(impact.co2eSavedKg)}
          icon={Leaf}
          tone="emerald"
          emphasize
          hint="Recyclable streams only (excl. non-recyclable)"
        />
        <StatTile
          label="Material Value"
          value={formatInr(impact.materialValueInr)}
          icon={IndianRupee}
          tone="violet"
          emphasize
          hint="Indicative recovery value (excl. non-recyclable)"
        />
      </div>
      <ImpactBreakdown impact={impact} />
    </Section>
  );
}

/** Compact, single-bin version used inside each Bin Card. */
export function BinImpactStrip({ impact }: { impact: ImpactSummary }) {
  const items = [
    { label: "Weight", value: formatKg(impact.totalWeightKg), icon: Scale, tone: "sky" as const },
    { label: "CO₂ Saved", value: formatKg(impact.co2eSavedKg), icon: Leaf, tone: "emerald" as const },
    { label: "Material Value", value: formatInr(impact.materialValueInr), icon: IndianRupee, tone: "violet" as const },
  ];
  return (
    <div className="rounded-xl border bg-muted/20 p-3 sm:p-4">
      <div className="mb-3 flex items-center justify-between gap-2">
        <p className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          <Recycle className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
          This bin&apos;s impact
        </p>
        <span className="text-[11px] text-muted-foreground">
          Diversion <span className="font-semibold tabular-nums text-foreground">{impact.diversionRate}%</span>
        </span>
      </div>
      <div className="grid grid-cols-3 gap-2 sm:gap-3">
        {items.map((it) => (
          <div key={it.label} className="rounded-lg border bg-card p-2.5 sm:p-3">
            <div className="flex items-center gap-1.5">
              <span className={cn("flex h-6 w-6 items-center justify-center rounded-md", TONES[it.tone].chip)}>
                <it.icon className="h-3.5 w-3.5" />
              </span>
              <span className="truncate text-[11px] font-medium text-muted-foreground">{it.label}</span>
            </div>
            <p
              className={cn(
                "mt-1.5 truncate text-base font-semibold tabular-nums sm:text-lg",
                it.tone === "sky" ? "text-foreground" : TONES[it.tone].text
              )}
            >
              {it.value}
            </p>
          </div>
        ))}
      </div>
      <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden>
        <div
          className="h-full rounded-full bg-gradient-to-r from-emerald-500 to-teal-400 transition-[width] duration-700"
          style={{ width: `${impact.diversionRate}%` }}
        />
      </div>
    </div>
  );
}

export function ImpactBreakdown({ impact }: { impact: ImpactSummary }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="rounded-xl border bg-card">
      <div className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:gap-6">
        <div className="flex items-center gap-2 text-xs">
          <Recycle className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
          <span className="text-muted-foreground">Diversion rate</span>
          <span className="font-semibold tabular-nums">{impact.diversionRate}%</span>
        </div>
        <div className="h-2 flex-1 overflow-hidden rounded-full bg-muted" aria-hidden>
          <div
            className="h-full rounded-full bg-gradient-to-r from-emerald-500 to-teal-400 transition-[width] duration-700"
            style={{ width: `${impact.diversionRate}%` }}
          />
        </div>
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          className="inline-flex items-center gap-1 self-start rounded-md px-2 py-1 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground sm:self-auto"
        >
          <Info className="h-3.5 w-3.5" />
          {open ? "Hide" : "How it's calculated"}
          <ChevronDown className={cn("h-3.5 w-3.5 transition-transform", open && "rotate-180")} />
        </button>
      </div>
      {open && (
        <div className="border-t p-4 animate-fade-in">
          {impact.byClass.length === 0 ? (
            <p className="text-xs text-muted-foreground">No weight reported yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b text-left text-muted-foreground">
                    <th className="py-2 pr-3 font-medium">Class</th>
                    <th className="py-2 pr-3 text-right font-medium">Weight</th>
                    <th className="py-2 pr-3 text-right font-medium">kg CO₂e / kg</th>
                    <th className="py-2 pr-3 text-right font-medium">CO₂e saved</th>
                    <th className="py-2 pr-3 text-right font-medium">₹ / kg</th>
                    <th className="py-2 text-right font-medium">Value</th>
                  </tr>
                </thead>
                <tbody>
                  {impact.byClass.map((r) => (
                    <tr key={r.key} className={cn("border-b last:border-0", !r.recyclable && "text-muted-foreground")}>
                      <td className="py-2 pr-3" title={r.basis}>
                        <span className="font-medium">{r.label}</span>
                        {!r.recyclable && <span className="ml-1.5 text-[10px]">(excluded)</span>}
                      </td>
                      <td className="py-2 pr-3 text-right tabular-nums">{formatKg(r.weightKg)}</td>
                      <td className="py-2 pr-3 text-right tabular-nums">{r.recyclable ? (r.co2eFactor ?? "n/a") : "—"}</td>
                      <td className="py-2 pr-3 text-right tabular-nums">{r.recyclable ? formatKg(r.co2eKg) : "—"}</td>
                      <td className="py-2 pr-3 text-right tabular-nums">{r.recyclable ? (r.ratePerKg ?? "n/a") : "—"}</td>
                      <td className="py-2 text-right tabular-nums">{r.recyclable ? formatInr(r.valueInr) : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="mt-3 text-[11px] leading-relaxed text-muted-foreground">
            CO₂e saved = weight × material factor; value = weight × indicative rate. Non-recyclable weight counts toward
            total weight only. Factors are indicative (EPA WARM v16 recycling values from the platform material
            configuration); compartments that report item classifications are split by class.
            {impact.unconfiguredCo2e.length > 0 && (
              <> No CO₂e factor is configured yet for: {impact.unconfiguredCo2e.join(", ")}.</>
            )}
          </p>
        </div>
      )}
    </div>
  );
}
