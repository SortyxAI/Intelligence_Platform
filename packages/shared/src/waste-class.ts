// Waste Class - granular class of a sorted item, one level below the compartment category.
// Pure helpers shared by the MQTT bridge and the web app.
//
// Telemetry carries the device's CUMULATIVE counts for its local day:
//   "wasteClass":       "PLASTIC"                       class of the most recent item ("NONE" if the AI gave none)
//   "wasteClassDate":   "2026-12-13"                    device-local day the counts belong to
//   "wasteClassCounts": {"PLASTIC": 12, "NONE": 1}      items per class so far that day
//
// The catalog below mirrors the seed in supabase/migrations/019_waste_class_counts.sql.
// It is NOT a whitelist: any well-formed code is accepted so that new classes introduced by
// the classifier flow through end to end without a code change (the DB auto-registers them).

export const WASTE_CLASSES = [
  "PLASTIC",
  "METAL",
  "GLASS",
  "PAPER",
  "CARDBOARD",
  "FOOD-WASTE",
  "TEXTILES",
  "E-WASTE",
  "CHEMICAL-WASTE",
  "HYGIENE-WASTE",
  "INERT-WASTE",
  "MIXED-WASTE",
  "LIQUID-WASTE",
  "GARDEN-WASTE",
] as const;

export type KnownWasteClass = (typeof WASTE_CLASSES)[number];

/** Used when the classifier response carries no (or an unusable) waste class. */
export const WASTE_CLASS_NONE = "NONE";

export const WASTE_CLASS_LABELS: Record<string, string> = {
  PLASTIC: "Plastic",
  METAL: "Metal",
  GLASS: "Glass",
  PAPER: "Paper",
  CARDBOARD: "Cardboard",
  "FOOD-WASTE": "Food Waste",
  TEXTILES: "Textiles",
  "E-WASTE": "E-Waste",
  "CHEMICAL-WASTE": "Chemical Waste",
  "HYGIENE-WASTE": "Hygiene Waste",
  "INERT-WASTE": "Inert Waste",
  "MIXED-WASTE": "Mixed Waste",
  "LIQUID-WASTE": "Liquid Waste",
  "GARDEN-WASTE": "Garden Waste",
  NONE: "Unclassified",
};

/** Same rule as the waste_classes.code CHECK constraint. */
const CODE_RE = /^[A-Z][A-Z0-9-]{0,39}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_COUNT = 1_000_000;
const MAX_CLASSES = 64;

// Common spellings the classifier/devices may produce -> canonical code.
const ALIASES: Record<string, string> = {
  FOOD: "FOOD-WASTE",
  ORGANIC: "FOOD-WASTE",
  "ORGANIC-WASTE": "FOOD-WASTE",
  EWASTE: "E-WASTE",
  ELECTRONIC: "E-WASTE",
  "ELECTRONIC-WASTE": "E-WASTE",
  TEXTILE: "TEXTILES",
  CHEMICAL: "CHEMICAL-WASTE",
  HAZARDOUS: "CHEMICAL-WASTE",
  HYGIENE: "HYGIENE-WASTE",
  SANITARY: "HYGIENE-WASTE",
  INERT: "INERT-WASTE",
  MIXED: "MIXED-WASTE",
  LIQUID: "LIQUID-WASTE",
  GARDEN: "GARDEN-WASTE",
  "YARD-WASTE": "GARDEN-WASTE",
  "CARD-BOARD": "CARDBOARD",
  "UNCLASSIFIED": WASTE_CLASS_NONE,
  "UNKNOWN": WASTE_CLASS_NONE,
  "NULL": WASTE_CLASS_NONE,
  "N-A": WASTE_CLASS_NONE,
};

/**
 * Canonical code for a raw class label ("food waste", "E_WASTE", "plastic" ...),
 * or null when it cannot be a valid code. Unknown but well-formed codes pass through.
 */
export function normalizeWasteClass(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const code = raw
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (!code) return null;
  const canonical = ALIASES[code] ?? code;
  return CODE_RE.test(canonical) ? canonical : null;
}

export function wasteClassLabel(code: string): string {
  return (
    WASTE_CLASS_LABELS[code] ??
    code
      .toLowerCase()
      .split("-")
      .map((w) => (w ? w[0].toUpperCase() + w.slice(1) : w))
      .join(" ")
  );
}

/** Catalog order (known classes first, NONE last, unknown classes alphabetically between). */
export function compareWasteClasses(a: string, b: string): number {
  const rank = (c: string) => {
    if (c === WASTE_CLASS_NONE) return 10_000;
    const i = (WASTE_CLASSES as readonly string[]).indexOf(c);
    return i === -1 ? 5_000 : i;
  };
  return rank(a) - rank(b) || a.localeCompare(b);
}

export type WasteClassSnapshot = {
  /** Device-local day (yyyy-MM-dd) the counts belong to. */
  date: string;
  /** Class of the most recent sorted item, or null when not reported. */
  last: string | null;
  /** Cumulative items per class for `date`; only valid entries are kept. */
  counts: Record<string, number>;
};

/**
 * Extract the waste-class block from a telemetry document.
 *
 * Lenient by design: anything malformed is dropped entry-by-entry and the function never
 * throws, so a bad waste-class block can never cause the core telemetry to be rejected.
 * Returns null when the payload has no usable counts (e.g. older firmware).
 *
 * `fallbackDate` is used when the device did not send `wasteClassDate`.
 */
export function extractWasteClassSnapshot(
  payload: Record<string, unknown> | null | undefined,
  fallbackDate: string,
): WasteClassSnapshot | null {
  if (!payload || typeof payload !== "object") return null;
  const rawCounts = payload.wasteClassCounts;
  if (!rawCounts || typeof rawCounts !== "object" || Array.isArray(rawCounts)) return null;

  const counts: Record<string, number> = {};
  let kept = 0;
  for (const [key, value] of Object.entries(rawCounts as Record<string, unknown>)) {
    if (kept >= MAX_CLASSES) break;
    const code = normalizeWasteClass(key);
    const n = typeof value === "number" ? value : Number.NaN;
    if (!code || !Number.isFinite(n) || n < 0 || n > MAX_COUNT) continue;
    const count = Math.floor(n);
    // Two raw keys may normalise to one code ("food", "FOOD-WASTE"): keep the larger.
    counts[code] = Math.max(counts[code] ?? 0, count);
    kept++;
  }
  if (Object.keys(counts).length === 0) return null;

  const rawDate = payload.wasteClassDate;
  const date =
    typeof rawDate === "string" && DATE_RE.test(rawDate) && !Number.isNaN(Date.parse(rawDate))
      ? rawDate
      : fallbackDate;

  return { date, last: normalizeWasteClass(payload.wasteClass), counts };
}

/** yyyy-MM-dd of `iso` in a fixed UTC offset (minutes east of UTC, 330 = IST). */
export function localDateKey(iso: string, utcOffsetMinutes: number): string {
  const t = Date.parse(iso);
  const base = Number.isNaN(t) ? Date.now() : t;
  return new Date(base + utcOffsetMinutes * 60_000).toISOString().slice(0, 10);
}
