// Validation for the Waste Class contract (normalisation, payload extraction, schema compat).
// Run: npx tsx packages/shared/scripts/validate-waste-class.ts
import { telemetryPayloadSchema } from "../src/telemetry.js";
import {
  WASTE_CLASSES,
  compareWasteClasses,
  extractWasteClassSnapshot,
  localDateKey,
  normalizeWasteClass,
  wasteClassLabel,
} from "../src/waste-class.js";

let failures = 0;
function eq(name: string, actual: unknown, expected: unknown) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) {
    console.error(`FAIL ${name}: got ${a}, expected ${e}`);
    failures++;
  } else {
    console.log(`PASS ${name}`);
  }
}

// --- Normalisation -------------------------------------------------------------------------
eq("14 seeded classes", WASTE_CLASSES.length, 14);
eq("canonical passes", normalizeWasteClass("PLASTIC"), "PLASTIC");
eq("lowercase + space", normalizeWasteClass("food waste"), "FOOD-WASTE");
eq("underscore", normalizeWasteClass("E_WASTE"), "E-WASTE");
eq("alias EWASTE", normalizeWasteClass("ewaste"), "E-WASTE");
eq("alias ORGANIC", normalizeWasteClass("Organic"), "FOOD-WASTE");
eq("alias unknown -> NONE", normalizeWasteClass("unknown"), "NONE");
eq("markdown-ish trimmed", normalizeWasteClass("  **Glass** "), "GLASS");
eq("future class passes through", normalizeWasteClass("wood waste"), "WOOD-WASTE");
eq("leading digit rejected", normalizeWasteClass("1ABC"), null);
eq("empty rejected", normalizeWasteClass("  "), null);
eq("non-string rejected", normalizeWasteClass(42), null);
eq("too long rejected", normalizeWasteClass("A".repeat(41)), null);
eq("label known", wasteClassLabel("HYGIENE-WASTE"), "Hygiene Waste");
eq("label NONE", wasteClassLabel("NONE"), "Unclassified");
eq("label future", wasteClassLabel("WOOD-WASTE"), "Wood Waste");
eq(
  "catalog sort order",
  ["NONE", "WOOD-WASTE", "GLASS", "PLASTIC"].sort(compareWasteClasses),
  ["PLASTIC", "GLASS", "WOOD-WASTE", "NONE"],
);

// --- Extraction ----------------------------------------------------------------------------
eq("no block -> null (old firmware)", extractWasteClassSnapshot({ deviceId: "x" }, "2026-12-13"), null);
eq("empty counts -> null", extractWasteClassSnapshot({ wasteClassCounts: {} }, "2026-12-13"), null);
eq("array counts -> null", extractWasteClassSnapshot({ wasteClassCounts: [1, 2] }, "2026-12-13"), null);
eq(
  "valid block",
  extractWasteClassSnapshot(
    { wasteClass: "plastic", wasteClassDate: "2026-12-12", wasteClassCounts: { PLASTIC: 3, NONE: 1 } },
    "2026-12-13",
  ),
  { date: "2026-12-12", last: "PLASTIC", counts: { PLASTIC: 3, NONE: 1 } },
);
eq(
  "bad entries dropped individually, floats floored, aliases merged with max",
  extractWasteClassSnapshot(
    {
      wasteClass: 7,
      wasteClassDate: "13/12/2026",
      wasteClassCounts: { GLASS: 2.7, PAPER: -1, METAL: "5", "bad key!": 1, food: 4, "FOOD-WASTE": 2, HUGE: 1e9 },
    },
    "2026-12-13",
  ),
  { date: "2026-12-13", last: null, counts: { GLASS: 2, "BAD-KEY": 1, "FOOD-WASTE": 4 } },
);
eq("localDateKey IST before midnight", localDateKey("2026-12-13T18:29:00Z", 330), "2026-12-13");
eq("localDateKey IST after midnight", localDateKey("2026-12-13T18:31:00Z", 330), "2026-12-14");

// --- Telemetry schema: backward + forward compatible -------------------------------------
const legacy = {
  deviceId: "SRTX-101",
  timestamp: "2026-12-13T10:00:00Z",
  compartments: [{ index: 0, fillLevel: 40, weightKg: 1.2, wasteCount: 3 }],
  cameraStatus: "ok",
  sensorHealth: "ok",
  internetStatus: "online",
};
const legacyParsed = telemetryPayloadSchema.safeParse(legacy);
eq("legacy payload still valid", legacyParsed.success, true);
eq("legacy payload has no waste class keys", legacyParsed.success && "wasteClassCounts" in legacyParsed.data, false);

const enhanced = { ...legacy, wasteClass: "PLASTIC", wasteClassDate: "2026-12-13", wasteClassCounts: { PLASTIC: 3 } };
const enhancedParsed = telemetryPayloadSchema.safeParse(enhanced);
eq("enhanced payload valid", enhancedParsed.success, true);
eq(
  "enhanced payload keeps waste class keys",
  enhancedParsed.success ? (enhancedParsed.data as Record<string, unknown>).wasteClassCounts : null,
  { PLASTIC: 3 },
);

const garbage = { ...legacy, wasteClass: { x: 1 }, wasteClassDate: 12, wasteClassCounts: "nope" };
eq("malformed waste-class block never rejects telemetry", telemetryPayloadSchema.safeParse(garbage).success, true);

if (failures > 0) {
  console.error(`\n${failures} check(s) failed`);
  process.exit(1);
}
console.log("\nAll waste-class checks passed");
