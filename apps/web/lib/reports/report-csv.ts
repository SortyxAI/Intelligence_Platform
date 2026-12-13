import Papa from "papaparse";
import type { ReportData } from "./report-data";

/**
 * Multi-section CSV mirroring the PDF. Each section starts with a "# Title" row and is
 * separated by a blank row, so it opens cleanly in Excel / Google Sheets and each block
 * can be selected as its own table. Units live in the column headers; values are raw numbers.
 */
export function renderReportCsv(data: ReportData): string {
  const blocks: string[] = [];
  const add = (
    title: string,
    rows: (string | number | null)[][],
    header?: string[],
  ) => {
    const body = Papa.unparse(header ? [header, ...rows] : rows, {
      newline: "\r\n",
    });
    blocks.push(
      `${Papa.unparse([[`# ${title}`]], { newline: "\r\n" })}\r\n${body}`,
    );
  };
  const imp = data.impact;
  const n = (v: number | null | undefined) => (v == null ? "" : v);

  add("Sortyx Waste Intelligence & Impact Report", [
    ["Report for", data.scope.title],
    ...(data.scope.binFilter
      ? [["Bins selected", data.scope.binFilter.join(" ")]]
      : []),
    ["Organisation", data.organization.name],
    ["Reporting period start", data.range.startDate],
    ["Reporting period end", data.range.endDate],
    ["All data", data.range.allTime ? "Yes" : "No"],
    ["Days covered", data.range.days],
    ["Generated at (UTC)", data.generatedAt],
  ]);

  const org: (string | number | null)[][] = [
    ["Organisation", data.organization.name],
    ["Account since", data.organization.since?.slice(0, 10) ?? ""],
  ];
  if (data.organization.customerCount != null)
    org.push(["Customers", data.organization.customerCount]);
  if (data.customer) {
    org.push(
      ["Customer", data.customer.name],
      ["Customer email", data.customer.email ?? ""],
      ["Customer phone", data.customer.phone ?? ""],
      ["Customer address", data.customer.address ?? ""],
    );
  }
  org.push(
    ["Bins monitored", data.fleet.total],
    ["First deployment", data.fleet.firstDeployment ?? ""],
  );
  for (const s of data.fleet.byStatus) org.push([`Bins - ${s.label}`, s.count]);
  for (const t of data.fleet.byType) org.push([`Bins - ${t.label}`, t.count]);
  add("1. Organisation details", org, ["Field", "Value"]);

  add(
    "2. Executive summary - impact & recovery",
    [
      ["Waste collected (kg)", imp.totalWeightKg],
      ["Recyclable - diverted from landfill (kg)", imp.recyclableWeightKg],
      ["Residual / non-recyclable (kg)", imp.nonRecyclableWeightKg],
      ["Diversion rate (%)", imp.diversionRate],
      ["CO2e avoided (kg)", imp.co2eSavedKg],
      ["Material recovery value (INR)", imp.materialValueInr],
      ["Average waste per day (kg)", data.totals.avgDailyKg],
      ["Days with collections", data.totals.activeDays],
      ["Collections detected", data.totals.collections],
      [`Times a bin reached full`, data.totals.fullEvents],
      ["Average fill now (%)", data.fleet.avgFill],
      ["Bins full now", data.fleet.fullNow],
      ["Alerts raised", data.totals.alerts],
      ["Alerts resolved", data.totals.resolvedAlerts],
      ["Alerts open", data.totals.openAlerts],
      ["Average time to resolve (hours)", n(data.totals.avgResolveHours)],
      ["Telemetry readings", data.totals.readings],
    ],
    ["Metric", "Value"],
  );

  add(
    "2a. Material recovery breakdown",
    imp.byClass.map((c) => [
      c.label,
      c.recyclable ? "Recyclable" : "Residual",
      c.weightKg,
      imp.totalWeightKg > 0
        ? Math.round((c.weightKg / imp.totalWeightKg) * 1000) / 10
        : 0,
      c.recyclable ? n(c.co2eFactor) : "",
      c.recyclable ? c.co2eKg : "",
      c.recyclable ? n(c.ratePerKg) : "",
      c.recyclable ? c.valueInr : "",
    ]),
    [
      "Material stream",
      "Type",
      "Weight (kg)",
      "Share (%)",
      "CO2e factor (kg/kg)",
      "CO2e avoided (kg)",
      "Rate (INR/kg)",
      "Recovery value (INR)",
    ],
  );

  add(
    "3. Bin register",
    data.bins.map((b) => [
      b.deviceId,
      b.serialNumber,
      b.binTypeLabel,
      b.customerName,
      b.location,
      n(b.latitude),
      n(b.longitude),
      b.deploymentDate ?? "",
      b.statusLabel,
      b.currentFill,
      n(b.battery),
      b.lastSeenAt ?? "",
    ]),
    [
      "Device ID",
      "Serial",
      "Type",
      "Customer",
      "Location",
      "Latitude",
      "Longitude",
      "Deployed",
      "Status",
      "Current fill (%)",
      "Battery (%)",
      "Last seen (UTC)",
    ],
  );

  const periodHeader = [
    "Collected (kg)",
    "Recyclable (kg)",
    "Residual (kg)",
    "CO2e avoided (kg)",
    "Recovery value (INR)",
    "Avg fill (%)",
    "Readings",
  ];
  add(
    "4a. Monthly waste collected - all bins",
    data.monthly.map((m) => [
      m.key,
      m.collectedKg,
      m.recyclableKg,
      m.nonRecyclableKg,
      m.co2eSavedKg,
      m.materialValueInr,
      n(m.avgFill),
      m.readings,
    ]),
    ["Month", ...periodHeader],
  );
  add(
    data.dailyTrimmed
      ? "4b. Daily waste collected - all bins (last 62 days of the period)"
      : "4b. Daily waste collected - all bins",
    data.daily.map((d) => [
      d.key,
      d.collectedKg,
      d.recyclableKg,
      d.nonRecyclableKg,
      d.co2eSavedKg,
      d.materialValueInr,
      n(d.avgFill),
      d.readings,
    ]),
    ["Date", ...periodHeader],
  );
  if (data.bins.length) {
    add(
      "4c. Monthly waste collected by bin (kg)",
      data.bins.map((b) => [
        b.deviceId,
        ...b.monthly.map((m) => m.collectedKg),
        b.metrics.collectedKg,
      ]),
      ["Device ID", ...data.monthly.map((m) => m.key), "Total"],
    );
  }

  add(
    "5. Alerts by type",
    data.alertsByType.map((a) => [a.label, a.count, a.high, a.open]),
    ["Alert type", "Raised", "High / critical", "Still open"],
  );

  add(
    "6. Individual bin metrics",
    data.bins.map((b) => {
      const m = b.metrics;
      return [
        b.deviceId,
        b.customerName,
        b.location,
        m.collectedKg,
        m.recyclableKg,
        m.nonRecyclableKg,
        m.diversionRate,
        m.co2eSavedKg,
        m.materialValueInr,
        n(m.avgFill),
        n(m.peakFill),
        b.currentFill,
        m.fullEvents,
        m.collections,
        m.alerts,
        m.openAlerts,
        m.readings,
        m.lastReadingAt ?? "",
      ];
    }),
    [
      "Device ID",
      "Customer",
      "Location",
      "Collected (kg)",
      "Recyclable (kg)",
      "Residual (kg)",
      "Diversion (%)",
      "CO2e avoided (kg)",
      "Recovery value (INR)",
      "Avg fill (%)",
      "Peak fill (%)",
      "Current fill (%)",
      "Times full",
      "Collections",
      "Alerts",
      "Open alerts",
      "Readings",
      "Last reading (UTC)",
    ],
  );

  add(
    "6a. Compartments",
    data.bins.flatMap((b) =>
      b.compartments.map((c) => [
        b.deviceId,
        c.index + 1,
        c.label,
        c.materialClass,
        c.recyclable ? "Yes" : "No",
        c.currentFill,
        c.currentWeightKg,
        c.collectedKg,
      ]),
    ),
    [
      "Device ID",
      "Compartment",
      "Label",
      "Material class",
      "Recyclable",
      "Current fill (%)",
      "Current weight (kg)",
      "Collected in period (kg)",
    ],
  );

  const wc = data.wasteClasses;
  if (wc?.available) {
    add(
      "7. Waste classes - items per material class",
      wc.byClass.map((c) => [c.label, c.code, c.items, c.sharePct]),
      ["Waste class", "Code", "Items", "Share (%)"],
    );
    if (wc.byBin.length > 0) {
      const codes = wc.byClass.map((c) => c.code);
      add(
        "8. Waste classes by bin",
        wc.byBin.map((b) => [b.deviceId, b.items, ...codes.map((c) => b.counts[c] ?? 0)]),
        ["Device ID", "Items", ...wc.byClass.map((c) => c.label)],
      );
    }
  }

  add(
    "Methodology - factors used",
    data.methodology.map((m) => [
      m.label,
      n(m.co2eFactor),
      n(m.ratePerKg),
      m.basis,
    ]),
    ["Material stream", "kg CO2e avoided per kg", "Rate (INR/kg)", "Basis"],
  );
  blocks.push(
    Papa.unparse(
      [
        ["# Notes"],
        [
          "Waste collected = sum of weight increases between consecutive readings per compartment; a drop of more than half counts as the bin being emptied.",
        ],
        [
          "CO2e avoided and recovery value apply to recyclable streams only and are indicative estimates, not audited figures.",
        ],
        ...(data.truncated
          ? [
              [
                "Telemetry exceeded the report limit; the most recent readings were not included. Choose a shorter period.",
              ],
            ]
          : []),
      ],
      { newline: "\r\n" },
    ),
  );

  // BOM so Excel opens UTF-8 correctly.
  return "﻿" + blocks.join("\r\n\r\n") + "\r\n";
}
