/**
 * Compartment impact engine — Total Weight, CO2e Saved and Material Value.
 *
 * Pure, side-effect-free and safe on both server and client, so it can be re-run on
 * every realtime telemetry update.
 *
 * Model
 * -----
 *   Total Weight   = Σ weight of every compartment (all classes, incl. non-recyclable)
 *   CO2e Saved     = Σ weight_c × co2eFactor(class_c)   for every class_c ≠ non-recyclable
 *   Material Value = Σ weight_c × ratePerKg(class_c)    for every class_c ≠ non-recyclable
 *
 * Extensibility
 * -------------
 * 1. Add or tune a class: edit MATERIAL_CLASSES (a registry of matchers + factors).
 * 2. Granular classes: when a compartment reports `classification` counts
 *    (e.g. { plastic: 4, paper: 2 }), its weight is apportioned across those classes
 *    and each portion uses its own factor. Without counts, the compartment label is used.
 * 3. Swap the data source: pass `classes` (e.g. loaded from the material_config table)
 *    to computeImpact() to override the built-in defaults per tenant.
 *
 * Factor basis
 * ------------
 * Factors are indicative and taken from the EPA WARM v16 recycling values already
 * seeded in supabase/migrations/013_material_config.sql (kg CO2e avoided per kg) and
 * the indicative INR/kg rates from the same table. The generic "Recyclable" class is a
 * weighted blend of the granular classes (see MIXED_RECYCLABLE_BLEND).
 */

export type MaterialClass = {
  /** Stable identifier, e.g. "paper". */
  key: string;
  /** Display name. */
  label: string;
  /** Non-recyclable classes count toward weight only, never CO2e or value. */
  recyclable: boolean;
  /** kg CO2e avoided per kg diverted. null = not configured (contributes 0, flagged). */
  co2eFactor: number | null;
  /** Indicative recovered-material value, INR per kg. null = not configured. */
  ratePerKg: number | null;
  /** Where the numbers come from (shown in tooltips / methodology). */
  basis: string;
  /** Matchers applied to compartment labels and classification keys. */
  match: RegExp[];
};

/**
 * Composition assumed for a generic "Recyclable" compartment (mass share).
 * Tune it per deployment (or per customer) as audit data becomes available.
 */
export const MIXED_RECYCLABLE_BLEND: Record<string, number> = {
  paper: 0.5,
  plastic: 0.3,
  metal: 0.1,
  glass: 0.1,
};

/** Order matters: the first matching class wins, so specific / negative matchers go first. */
const GRANULAR_CLASSES: MaterialClass[] = [
  {
    key: "non_recyclable",
    label: "Non-Recyclable",
    recyclable: false,
    co2eFactor: null,
    ratePerKg: null,
    basis: "Excluded — residual waste to landfill",
    match: [/non[\s_-]*recycl/i, /\bgeneral\b/i, /landfill/i, /residual/i, /reject/i, /\btrash\b/i, /\brefuse\b/i],
  },
  {
    key: "plastic",
    label: "Plastic",
    recyclable: true,
    co2eFactor: 0.86, // mean of PET 1.04, HDPE 0.76, PP 0.79 (EPA WARM v16)
    ratePerKg: 15.07, // Mixed Plastic
    basis: "EPA WARM v16 (mean of PET/HDPE/PP) · Mixed Plastic rate",
    match: [/plastic/i, /\bpet\b/i, /hdpe/i, /\bpp\b/i, /bottle/i],
  },
  {
    key: "paper",
    label: "Paper",
    recyclable: true,
    co2eFactor: 3.91, // Mixed Paper
    ratePerKg: 10.0,
    basis: "EPA WARM v16 · Mixed Paper",
    match: [/paper/i, /cardboard/i, /carton/i, /\bocc\b/i, /newspaper/i],
  },
  {
    key: "metal",
    label: "Metal",
    recyclable: true,
    co2eFactor: 2.02, // Steel / Iron — conservative for mixed metal
    ratePerKg: 32.25,
    basis: "EPA WARM v16 · Steel/Iron (conservative for mixed metal)",
    match: [/metal/i, /alumin/i, /steel/i, /\biron\b/i, /\bcans?\b/i, /copper/i, /\btin\b/i],
  },
  {
    key: "glass",
    label: "Glass",
    recyclable: true,
    co2eFactor: 0.31,
    ratePerKg: 2.0,
    basis: "EPA WARM v16 · Glass",
    match: [/glass/i],
  },
  {
    key: "organic",
    label: "Food / Organic",
    recyclable: true,
    // Composting factor is intentionally not configured in material_config (NULL);
    // weight is still counted as diverted. Set a value here once one is approved.
    co2eFactor: null,
    ratePerKg: 0,
    basis: "Composting — factor not configured (matches material_config)",
    match: [/food/i, /organic/i, /compost/i, /\bwet\b/i, /bio/i],
  },
  {
    key: "ewaste",
    label: "E-waste",
    recyclable: true,
    co2eFactor: null,
    ratePerKg: 43.99,
    basis: "E-waste - Mixed rate · factor not configured",
    match: [/e[\s_-]*waste/i, /electronic/i, /batter/i],
  },
];

function blend(classes: MaterialClass[], shares: Record<string, number>, field: "co2eFactor" | "ratePerKg") {
  let total = 0;
  for (const [key, share] of Object.entries(shares)) {
    const v = classes.find((c) => c.key === key)?.[field];
    if (v != null) total += v * share;
  }
  return Math.round(total * 100) / 100;
}

/** Generic recyclable — derived from the granular classes, so it updates with them. */
const MIXED_RECYCLABLE: MaterialClass = {
  key: "recyclable",
  label: "Recyclable (mixed)",
  recyclable: true,
  co2eFactor: blend(GRANULAR_CLASSES, MIXED_RECYCLABLE_BLEND, "co2eFactor"),
  ratePerKg: blend(GRANULAR_CLASSES, MIXED_RECYCLABLE_BLEND, "ratePerKg"),
  basis: "Weighted blend: 50% paper · 30% plastic · 10% metal · 10% glass",
  match: [/recycl/i, /\bdry\b/i, /\bmixed\b/i],
};

export const MATERIAL_CLASSES: MaterialClass[] = [...GRANULAR_CLASSES, MIXED_RECYCLABLE];

/** Default compartment labels per bin type (used when a compartment has a placeholder label). */
export const EXPECTED_COMPARTMENT_LABELS: Record<string, string[]> = {
  one: ["Recyclable"],
  two: ["Recyclable", "Non-Recyclable"],
  three: ["Recyclable", "Non-Recyclable", "Food Waste"],
  four: ["Plastic", "General", "Paper", "Metal"],
};

/**
 * Resolve a label / class key to a material class. Unknown labels fall back to the
 * generic recyclable blend — except placeholders, which callers resolve via bin type.
 */
export function resolveMaterialClass(
  labelOrKey: string | null | undefined,
  classes: MaterialClass[] = MATERIAL_CLASSES
): MaterialClass | null {
  if (!labelOrKey) return null;
  const text = labelOrKey.trim();
  if (!text) return null;
  for (const c of classes) {
    if (c.key === text.toLowerCase() || c.match.some((re) => re.test(text))) return c;
  }
  return null;
}

export type ImpactCompartment = {
  label: string;
  compartment_index: number;
  current_weight_kg: number | string | null;
  classification?: Record<string, unknown> | null;
};

export type ImpactBin = {
  bin_type: string | null;
  compartments: ImpactCompartment[];
};

export type ClassBreakdown = {
  key: string;
  label: string;
  recyclable: boolean;
  weightKg: number;
  co2eKg: number;
  valueInr: number;
  co2eFactor: number | null;
  ratePerKg: number | null;
  basis: string;
};

export type ImpactSummary = {
  totalWeightKg: number;
  recyclableWeightKg: number;
  nonRecyclableWeightKg: number;
  co2eSavedKg: number;
  materialValueInr: number;
  /** Share of total weight that was diverted from landfill, 0..100. */
  diversionRate: number;
  byClass: ClassBreakdown[];
  /** Classes that carried weight but have no configured CO2e factor. */
  unconfiguredCo2e: string[];
};

function toNumber(v: unknown): number {
  const n = typeof v === "number" ? v : typeof v === "string" ? parseFloat(v) : NaN;
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function round(n: number, dp = 2) {
  const f = 10 ** dp;
  return Math.round(n * f) / f;
}

/** Label for a compartment, substituting the bin-type default for placeholder labels. */
export function effectiveLabel(binType: string | null, c: Pick<ImpactCompartment, "label" | "compartment_index">) {
  const isPlaceholder = !c.label || /^compartment\s*\d+$/i.test(c.label.trim());
  if (!isPlaceholder) return c.label;
  const defaults = EXPECTED_COMPARTMENT_LABELS[binType ?? "two"] ?? EXPECTED_COMPARTMENT_LABELS.two;
  return defaults[c.compartment_index] ?? c.label ?? "Recyclable";
}

/**
 * Split a compartment's weight across material classes.
 * Uses `classification` counts when present (granular), else the compartment label.
 */
function apportion(
  binType: string | null,
  c: ImpactCompartment,
  classes: MaterialClass[]
): { cls: MaterialClass; weightKg: number }[] {
  const weight = toNumber(c.current_weight_kg);
  if (weight === 0) return [];

  const compartmentClass =
    resolveMaterialClass(effectiveLabel(binType, c), classes) ?? MIXED_RECYCLABLE;

  // A non-recyclable compartment is excluded wholesale, whatever its contents.
  if (!compartmentClass.recyclable) return [{ cls: compartmentClass, weightKg: weight }];

  const counts = Object.entries(c.classification ?? {})
    .map(([k, v]) => [k, toNumber(v)] as const)
    .filter(([, v]) => v > 0);
  const totalCount = counts.reduce((s, [, v]) => s + v, 0);
  if (totalCount === 0) return [{ cls: compartmentClass, weightKg: weight }];

  return counts.map(([key, count]) => ({
    cls: resolveMaterialClass(key, classes) ?? compartmentClass,
    weightKg: (weight * count) / totalCount,
  }));
}

export function computeImpact(bins: ImpactBin[], classes: MaterialClass[] = MATERIAL_CLASSES): ImpactSummary {
  const byKey = new Map<string, ClassBreakdown>();

  for (const bin of bins) {
    for (const c of bin.compartments) {
      for (const { cls, weightKg } of apportion(bin.bin_type, c, classes)) {
        const row =
          byKey.get(cls.key) ??
          {
            key: cls.key,
            label: cls.label,
            recyclable: cls.recyclable,
            weightKg: 0,
            co2eKg: 0,
            valueInr: 0,
            co2eFactor: cls.co2eFactor,
            ratePerKg: cls.ratePerKg,
            basis: cls.basis,
          };
        row.weightKg += weightKg;
        if (cls.recyclable) {
          row.co2eKg += weightKg * (cls.co2eFactor ?? 0);
          row.valueInr += weightKg * (cls.ratePerKg ?? 0);
        }
        byKey.set(cls.key, row);
      }
    }
  }

  const byClass = Array.from(byKey.values())
    .map((r) => ({ ...r, weightKg: round(r.weightKg, 3), co2eKg: round(r.co2eKg), valueInr: round(r.valueInr) }))
    .sort((a, b) => b.weightKg - a.weightKg);

  const totalWeightKg = byClass.reduce((s, r) => s + r.weightKg, 0);
  const recyclableWeightKg = byClass.filter((r) => r.recyclable).reduce((s, r) => s + r.weightKg, 0);

  return {
    totalWeightKg: round(totalWeightKg, 3),
    recyclableWeightKg: round(recyclableWeightKg, 3),
    nonRecyclableWeightKg: round(totalWeightKg - recyclableWeightKg, 3),
    co2eSavedKg: round(byClass.reduce((s, r) => s + r.co2eKg, 0)),
    materialValueInr: round(byClass.reduce((s, r) => s + r.valueInr, 0)),
    diversionRate: totalWeightKg > 0 ? round((recyclableWeightKg / totalWeightKg) * 100, 1) : 0,
    byClass,
    unconfiguredCo2e: byClass.filter((r) => r.recyclable && r.co2eFactor == null && r.weightKg > 0).map((r) => r.label),
  };
}

export function formatKg(kg: number) {
  if (kg >= 1000) return `${(kg / 1000).toLocaleString("en-IN", { maximumFractionDigits: 2 })} t`;
  return `${kg.toLocaleString("en-IN", { maximumFractionDigits: kg < 10 ? 2 : 1 })} kg`;
}

export function formatInr(v: number) {
  return v.toLocaleString("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: v < 100 ? 2 : 0 });
}
