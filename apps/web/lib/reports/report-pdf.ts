import { readFile } from "node:fs/promises";
import path from "node:path";
import { jsPDF } from "jspdf";
import autoTable, { type RowInput } from "jspdf-autotable";
import { FULL_THRESHOLD, WARN_THRESHOLD } from "@/lib/portal/bin-status";
import type { ReportData, ReportPeriodPoint } from "./report-data";
import { DAILY_WINDOW } from "./report-data";
import { wasteClassLabel } from "@sortyx/shared";

/* ------------------------------------------------------------------------------------------------
 * Visual system — mirrors the app: dark indigo header band, violet brand accent, the validated
 * categorical series colours from globals.css, and the reserved fill-status colours.
 * Standard PDF fonts cannot draw ₹ or subscripts, so money prints as "INR" and CO2e in plain text.
 * ---------------------------------------------------------------------------------------------- */
type RGB = [number, number, number];
const C = {
  ink: [15, 23, 42] as RGB, // slate-900
  text: [51, 65, 85] as RGB, // slate-700
  muted: [100, 116, 139] as RGB, // slate-500
  faint: [148, 163, 184] as RGB, // slate-400
  rule: [226, 232, 240] as RGB, // slate-200
  panel: [248, 250, 252] as RGB, // slate-50
  band: [30, 27, 75] as RGB, // indigo-950 (hdr-indigo)
  bandDeep: [15, 23, 42] as RGB,
  brand: [109, 40, 217] as RGB, // violet-700
  brandSoft: [237, 233, 254] as RGB, // violet-100
  white: [255, 255, 255] as RGB,
  series1: [37, 125, 224] as RGB, // --series-1
  series2: [244, 114, 48] as RGB, // --series-2
  good: [16, 150, 105] as RGB, // emerald-600
  warn: [217, 119, 6] as RGB, // amber-600
  bad: [220, 38, 38] as RGB, // red-600
};

const PAGE_W = 210;
const PAGE_H = 297;
const M = 14; // side margin
const CONTENT_W = PAGE_W - M * 2;
const TOP = 24; // content top on continuation pages
const BOTTOM = PAGE_H - 18;

const kgFmt = (kg: number) =>
  kg >= 1000
    ? `${(kg / 1000).toLocaleString("en-IN", { maximumFractionDigits: 2 })} t`
    : `${kg.toLocaleString("en-IN", { maximumFractionDigits: kg < 10 ? 2 : 1 })} kg`;
const inrFmt = (v: number) =>
  `INR ${v.toLocaleString("en-IN", { maximumFractionDigits: v < 100 ? 2 : 0 })}`;
const intFmt = (n: number) => n.toLocaleString("en-IN");
const pct = (n: number | null) =>
  n == null
    ? "-"
    : `${n.toLocaleString("en-IN", { maximumFractionDigits: 1 })}%`;
const fillColor = (f: number): RGB =>
  f >= FULL_THRESHOLD ? C.bad : f >= WARN_THRESHOLD ? C.warn : C.good;

async function loadLogo(): Promise<string | null> {
  try {
    const buf = await readFile(
      path.join(process.cwd(), "public", "report-logo.png"),
    );
    return `data:image/png;base64,${buf.toString("base64")}`;
  } catch {
    return null;
  }
}

/** Rounded "nice" axis maximum and step. */
function niceScale(max: number, ticks = 4) {
  if (max <= 0) return { max: 1, step: 0.25 };
  const raw = max / ticks;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const norm = raw / mag;
  const step =
    (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 2.5 ? 2.5 : norm <= 5 ? 5 : 10) *
    mag;
  return { max: step * Math.ceil(max / step), step };
}
const tickFmt = (v: number) =>
  v >= 10_000
    ? `${(v / 1000).toLocaleString("en-IN", { maximumFractionDigits: 1 })}K`
    : v.toLocaleString("en-IN", { maximumFractionDigits: 2 });

export async function renderReportPdf(data: ReportData): Promise<ArrayBuffer> {
  const doc = new jsPDF({ unit: "mm", format: "a4", compress: true });
  const logo = await loadLogo();
  let y = 0;
  const offset = data.range.utcOffsetMinutes;
  const tzLabel = `UTC${offset >= 0 ? "+" : "-"}${String(Math.floor(Math.abs(offset) / 60)).padStart(2, "0")}:${String(Math.abs(offset) % 60).padStart(2, "0")}`;
  /** Dates (yyyy-MM-dd) print as-is; timestamps print in the reader's local time. */
  const dateFmt = (iso: string | null, withTime = false) => {
    if (!iso) return "-";
    const dateOnly = iso.length === 10;
    const d = new Date(
      dateOnly ? `${iso}T00:00:00Z` : Date.parse(iso) + offset * 60_000,
    );
    return d.toLocaleString("en-GB", {
      day: "2-digit",
      month: "short",
      year: "numeric",
      ...(withTime && !dateOnly
        ? { hour: "2-digit", minute: "2-digit", hour12: false }
        : {}),
      timeZone: "UTC",
    });
  };

  const set = (
    size: number,
    color: RGB = C.text,
    style: "normal" | "bold" = "normal",
  ) => {
    doc.setFont("helvetica", style);
    doc.setFontSize(size);
    doc.setTextColor(...color);
  };
  const newPage = () => {
    doc.addPage();
    y = TOP;
  };
  const ensure = (h: number) => {
    if (y + h > BOTTOM) newPage();
  };
  const lastY = () =>
    (doc as jsPDF & { lastAutoTable: { finalY: number } }).lastAutoTable.finalY;

  let sectionNo = 0;
  const section = (title: string, subtitle?: string, minBody = 40) => {
    ensure(16 + minBody);
    sectionNo++;
    y += 4;
    doc.setFillColor(...C.brand);
    doc.roundedRect(M, y - 4.2, 7, 6, 1.2, 1.2, "F");
    set(9, C.white, "bold");
    doc.text(String(sectionNo), M + 3.5, y, { align: "center" });
    set(13, C.ink, "bold");
    doc.text(title, M + 10, y);
    if (subtitle) {
      set(8.5, C.muted);
      doc.text(subtitle, PAGE_W - M, y, { align: "right" });
    }
    y += 3;
    doc.setDrawColor(...C.rule);
    doc.setLineWidth(0.3);
    doc.line(M, y, PAGE_W - M, y);
    y += 6;
  };
  const subheading = (title: string, note?: string, minBody = 30) => {
    ensure(10 + minBody);
    set(10, C.ink, "bold");
    doc.text(title, M, y);
    if (note) {
      set(8, C.muted);
      doc.text(note, PAGE_W - M, y, { align: "right" });
    }
    y += 5;
  };
  const paragraph = (text: string, size = 9) => {
    set(size, C.text);
    const lines = doc.splitTextToSize(text, CONTENT_W) as string[];
    ensure(lines.length * size * 0.45 + 2);
    doc.text(lines, M, y);
    y += lines.length * size * 0.42 + 3;
  };

  /** Header cells follow their column's alignment (autotable applies columnStyles to the body only). */
  const alignHead =
    (cols: number[]) =>
    (h: {
      section: string;
      column: { index: number };
      cell: { styles: { halign: string } };
    }) => {
      if (h.section === "head" && cols.includes(h.column.index))
        h.cell.styles.halign = "right";
    };
  const tableTheme = {
    theme: "plain" as const,
    margin: { left: M, right: M, top: TOP, bottom: PAGE_H - BOTTOM + 2 },
    styles: {
      font: "helvetica",
      fontSize: 8,
      textColor: C.text,
      cellPadding: { top: 1.8, bottom: 1.8, left: 2, right: 2 },
      lineColor: C.rule,
    },
    headStyles: {
      fillColor: C.band,
      textColor: C.white,
      fontStyle: "bold" as const,
      fontSize: 7.8,
    },
    alternateRowStyles: { fillColor: C.panel },
    bodyStyles: { lineWidth: { bottom: 0.15 } },
  };

  /* ---------------------------------------------------------------------------------------------
   * Cover header
   * ------------------------------------------------------------------------------------------- */
  doc.setFillColor(...C.bandDeep);
  doc.rect(0, 0, PAGE_W, 52, "F");
  doc.setFillColor(...C.band);
  doc.rect(PAGE_W * 0.45, 0, PAGE_W * 0.55, 52, "F");
  doc.setFillColor(49, 46, 129); // indigo-900
  doc.rect(PAGE_W * 0.75, 0, PAGE_W * 0.25, 52, "F");
  doc.setFillColor(...C.brand);
  doc.rect(0, 52, PAGE_W, 1.4, "F");

  if (logo) doc.addImage(logo, "PNG", M, 10, 18, 18);
  set(8, [196, 181, 253], "bold"); // violet-300
  doc.text("SORTYX INTELLIGENCE PLATFORM", M + 22, 15);
  set(19, C.white, "bold");
  doc.text("Waste Intelligence & Impact Report", M + 22, 23.5);
  set(10.5, [226, 232, 240]);
  doc.text(data.scope.title, M + 22, 30);

  const periodText = data.range.allTime
    ? `All data · ${dateFmt(data.range.startDate)} - ${dateFmt(data.range.endDate)}`
    : `${dateFmt(data.range.startDate)} - ${dateFmt(data.range.endDate)}`;
  set(8, [203, 213, 225]);
  doc.text("REPORTING PERIOD", M, 41);
  doc.text("GENERATED", PAGE_W / 2, 41);
  doc.text("BINS COVERED", PAGE_W - M - 30, 41);
  set(9.5, C.white, "bold");
  doc.text(periodText, M, 46.5);
  doc.text(`${dateFmt(data.generatedAt, true)} ${tzLabel}`, PAGE_W / 2, 46.5);
  doc.text(intFmt(data.fleet.total), PAGE_W - M - 30, 46.5);
  y = 63;

  /* ---------------------------------------------------------------------------------------------
   * 1. Organisation & report details
   * ------------------------------------------------------------------------------------------- */
  section("Organisation & Report Details");
  const left: [string, string][] = [
    ["Organisation", data.organization.name],
    ["Account since", dateFmt(data.organization.since)],
    [
      "Report scope",
      data.scope.binFilter
        ? `Selected bins (${intFmt(data.scope.binFilter.length)})`
        : data.scope.role === "admin"
          ? data.scope.customerFilter
            ? "Customer (filtered)"
            : "Entire organisation"
          : "Customer account",
    ],
    ...(data.scope.binFilter
      ? ([
          [
            "Bins selected",
            data.scope.binFilter.length > 8
              ? `${data.scope.binFilter.slice(0, 8).join(", ")} +${data.scope.binFilter.length - 8} more`
              : data.scope.binFilter.join(", ") || "-",
          ],
        ] as [string, string][])
      : []),
    ["Reporting period", periodText],
    [
      "Days covered",
      `${intFmt(data.range.days)} day${data.range.days === 1 ? "" : "s"} (${intFmt(data.totals.activeDays)} with collections)`,
    ],
  ];
  const right: [string, string][] = data.customer
    ? [
        ["Customer", data.customer.name],
        ["Email", data.customer.email ?? "-"],
        ["Phone", data.customer.phone ?? "-"],
        ["Address", data.customer.address ?? "-"],
        ["Bins assigned", intFmt(data.fleet.total)],
      ]
    : [
        [
          "Customers",
          data.organization.customerCount != null
            ? intFmt(data.organization.customerCount)
            : "-",
        ],
        ["Bins monitored", intFmt(data.fleet.total)],
        [
          "Bin status",
          data.fleet.byStatus.map((s) => `${s.label} ${s.count}`).join(" · ") ||
            "-",
        ],
        [
          "Bin types",
          data.fleet.byType.map((t) => `${t.label} ${t.count}`).join(" · ") ||
            "-",
        ],
        ["First deployment", dateFmt(data.fleet.firstDeployment)],
      ];
  const kvRows = left.map((l, i) => [
    l[0],
    l[1],
    right[i]?.[0] ?? "",
    right[i]?.[1] ?? "",
  ]);
  autoTable(doc, {
    ...tableTheme,
    startY: y,
    body: kvRows,
    alternateRowStyles: {},
    bodyStyles: { lineWidth: { bottom: 0.15 } },
    columnStyles: {
      0: { textColor: C.muted, cellWidth: 30 },
      1: { textColor: C.ink, fontStyle: "bold", cellWidth: 61 },
      2: { textColor: C.muted, cellWidth: 30 },
      3: { textColor: C.ink, fontStyle: "bold" },
    },
  });
  y = lastY() + 8;

  /* ---------------------------------------------------------------------------------------------
   * 2. Executive summary — impact & recovery
   * ------------------------------------------------------------------------------------------- */
  const imp = data.impact;
  section("Executive Summary - Impact & Recovery", "Management view", 70);

  const tiles: { label: string; value: string; hint: string; accent: RGB }[] = [
    {
      label: "Waste collected",
      value: kgFmt(imp.totalWeightKg),
      hint: `${kgFmt(data.totals.avgDailyKg)} per day on average`,
      accent: C.series1,
    },
    {
      label: "Diverted from landfill",
      value: kgFmt(imp.recyclableWeightKg),
      hint: `${kgFmt(imp.nonRecyclableWeightKg)} residual waste`,
      accent: C.good,
    },
    {
      label: "Diversion rate",
      value: pct(imp.diversionRate),
      hint: "Recyclable share of all waste",
      accent: C.good,
    },
    {
      label: "CO2e avoided",
      value: kgFmt(imp.co2eSavedKg),
      hint: "Recyclable streams, EPA WARM",
      accent: C.good,
    },
    {
      label: "Material recovery value",
      value: inrFmt(imp.materialValueInr),
      hint: "Indicative resale value",
      accent: C.brand,
    },
    {
      label: "Collections detected",
      value: intFmt(data.totals.collections),
      hint: `${intFmt(data.totals.fullEvents)} times a bin reached ${FULL_THRESHOLD}% full`,
      accent: C.series2,
    },
    {
      label: "Bins monitored",
      value: intFmt(data.fleet.total),
      hint: `Avg fill now ${pct(data.fleet.avgFill)} · ${data.fleet.fullNow} full`,
      accent: C.series1,
    },
    {
      label: "Alerts raised",
      value: intFmt(data.totals.alerts),
      hint: `${intFmt(data.totals.openAlerts)} open · ${intFmt(data.totals.resolvedAlerts)} resolved`,
      accent: C.bad,
    },
  ];
  const gap = 3;
  const tw = (CONTENT_W - gap * 3) / 4;
  const th = 22;
  tiles.forEach((t, i) => {
    const x = M + (i % 4) * (tw + gap);
    const ty = y + Math.floor(i / 4) * (th + gap);
    doc.setFillColor(...C.panel);
    doc.setDrawColor(...C.rule);
    doc.setLineWidth(0.25);
    doc.roundedRect(x, ty, tw, th, 1.8, 1.8, "FD");
    doc.setFillColor(...t.accent);
    doc.rect(x, ty + 2, 0.9, th - 4, "F");
    set(7.2, C.muted);
    doc.text(t.label.toUpperCase(), x + 3.5, ty + 5.5);
    set(13.5, C.ink, "bold");
    doc.text(t.value, x + 3.5, ty + 13);
    set(6.8, C.muted);
    doc.text(
      doc.splitTextToSize(t.hint, tw - 6)[0] as string,
      x + 3.5,
      ty + 18.5,
    );
  });
  y += (th + gap) * 2 + 4;

  // Narrative
  const topClass = imp.byClass
    .filter((c) => c.recyclable)
    .sort((a, b) => b.weightKg - a.weightKg)[0];
  const bestMonth = [...data.monthly].sort(
    (a, b) => b.collectedKg - a.collectedKg,
  )[0];
  const topBin = [...data.bins].sort(
    (a, b) => b.metrics.collectedKg - a.metrics.collectedKg,
  )[0];
  const narrative =
    imp.totalWeightKg > 0
      ? [
          `Across ${intFmt(data.fleet.total)} monitored bin${data.fleet.total === 1 ? "" : "s"}, ${kgFmt(imp.totalWeightKg)} of waste was collected in this period, of which ${kgFmt(imp.recyclableWeightKg)} (${pct(imp.diversionRate)}) was segregated for recycling and diverted from landfill.`,
          `Recycling these materials avoids an estimated ${kgFmt(imp.co2eSavedKg)} of CO2-equivalent emissions and represents an indicative recovered-material value of ${inrFmt(imp.materialValueInr)}.`,
          topClass
            ? `${topClass.label} is the largest recovered stream at ${kgFmt(topClass.weightKg)}.`
            : "",
          bestMonth && data.monthly.length > 1 && bestMonth.collectedKg > 0
            ? `The highest-volume month was ${bestMonth.label} (${kgFmt(bestMonth.collectedKg)}).`
            : "",
          topBin && data.bins.length > 1 && topBin.metrics.collectedKg > 0
            ? `The busiest bin was ${topBin.deviceId}${topBin.location ? ` at ${topBin.location}` : ""} with ${kgFmt(topBin.metrics.collectedKg)} collected.`
            : "",
        ]
          .filter(Boolean)
          .join(" ")
      : "No weight increases were recorded by the bins in this period, so no waste collection or impact figures are available. Check that the bins are online and reporting weight, or widen the reporting period.";
  set(8.8, C.ink);
  doc.setFillColor(...C.brandSoft);
  const nLines = doc.splitTextToSize(narrative, CONTENT_W - 10) as string[];
  const nh = nLines.length * 3.9 + 10;
  ensure(nh + 4);
  doc.roundedRect(M, y, CONTENT_W, nh, 1.8, 1.8, "F");
  set(7.5, C.brand, "bold");
  doc.text("KEY FINDINGS", M + 5, y + 5.5);
  set(8.8, C.ink);
  doc.text(nLines, M + 5, y + 10.5);
  y += nh + 7;

  // Material breakdown: thin segmented bar + table
  if (imp.byClass.length) {
    subheading(
      "Material recovery breakdown",
      "Share of collected weight",
      22 + (imp.byClass.length + 2) * 6.5,
    );
    const palette: RGB[] = [
      C.series1,
      C.series2,
      [0, 184, 148],
      [242, 166, 0],
      [124, 58, 237],
      [14, 165, 233],
      [236, 72, 153],
    ];
    const classColor = (i: number, recyclable: boolean): RGB =>
      recyclable ? palette[i % palette.length] : C.faint;
    let bx = M;
    let ri = 0;
    const colors = imp.byClass.map((c) =>
      c.recyclable ? classColor(ri++, true) : C.faint,
    );
    imp.byClass.forEach((c, i) => {
      const w =
        imp.totalWeightKg > 0
          ? (c.weightKg / imp.totalWeightKg) * CONTENT_W
          : 0;
      if (w <= 0) return;
      doc.setFillColor(...colors[i]);
      doc.rect(bx, y, Math.max(w - 0.5, 0.3), 3.2, "F");
      bx += w;
    });
    y += 6;
    autoTable(doc, {
      ...tableTheme,
      startY: y,
      head: [
        [
          "Material stream",
          "Type",
          "Weight",
          "Share",
          "CO2e factor",
          "CO2e avoided",
          "Rate / kg",
          "Recovery value",
        ],
      ],
      body: imp.byClass.map((c) => [
        c.label,
        c.recyclable ? "Recyclable" : "Residual",
        kgFmt(c.weightKg),
        pct(imp.totalWeightKg > 0 ? (c.weightKg / imp.totalWeightKg) * 100 : 0),
        c.recyclable
          ? c.co2eFactor != null
            ? `${c.co2eFactor} kg/kg`
            : "n/c"
          : "-",
        c.recyclable ? kgFmt(c.co2eKg) : "-",
        c.recyclable
          ? c.ratePerKg != null
            ? inrFmt(c.ratePerKg)
            : "n/c"
          : "-",
        c.recyclable ? inrFmt(c.valueInr) : "-",
      ]) as RowInput[],
      foot: [
        [
          "Total",
          "",
          kgFmt(imp.totalWeightKg),
          "100%",
          "",
          kgFmt(imp.co2eSavedKg),
          "",
          inrFmt(imp.materialValueInr),
        ],
      ],
      footStyles: {
        fillColor: C.brandSoft,
        textColor: C.ink,
        fontStyle: "bold",
        halign: "right",
      },
      columnStyles: {
        2: { halign: "right" },
        3: { halign: "right" },
        4: { halign: "right" },
        5: { halign: "right" },
        6: { halign: "right" },
        7: { halign: "right" },
      },
      didParseCell: alignHead([2, 3, 4, 5, 6, 7]),
      didDrawCell: (h) => {
        if (h.section === "body" && h.column.index === 0) {
          doc.setFillColor(...colors[h.row.index]);
          doc.rect(
            h.cell.x - 1.6,
            h.cell.y + h.cell.height / 2 - 1.2,
            2.4,
            2.4,
            "F",
          );
        }
      },
      margin: { ...tableTheme.margin, left: M + 3 },
    });
    y = lastY() + 3;
    if (imp.unconfiguredCo2e.length) {
      set(7.2, C.muted);
      doc.text(
        `n/c = factor not configured (${imp.unconfiguredCo2e.join(", ")}); weight is still counted as diverted.`,
        M,
        y + 2,
      );
      y += 5;
    }
    y += 4;
  }

  /* ---------------------------------------------------------------------------------------------
   * 3. Bin register
   * ------------------------------------------------------------------------------------------- */
  section(
    "Bin Register",
    `${intFmt(data.bins.length)} bin${data.bins.length === 1 ? "" : "s"}`,
    30,
  );
  if (!data.bins.length) {
    paragraph("No bins are assigned to this account yet.");
  } else {
    autoTable(doc, {
      ...tableTheme,
      startY: y,
      head: [
        [
          "Device",
          "Type",
          "Customer",
          "Location / address",
          "Deployed",
          "Status",
          "Fill",
          "Batt.",
          "Last seen",
        ],
      ],
      body: data.bins.map((b) => [
        `${b.deviceId}\n${b.serialNumber}`,
        b.binTypeLabel,
        b.customerName,
        [
          b.location || "-",
          b.latitude != null && b.longitude != null
            ? `${b.latitude.toFixed(5)}, ${b.longitude.toFixed(5)}`
            : "",
        ]
          .filter(Boolean)
          .join("\n"),
        dateFmt(b.deploymentDate),
        b.statusLabel,
        pct(b.currentFill),
        b.battery != null ? pct(b.battery) : "-",
        dateFmt(b.lastSeenAt, true),
      ]) as RowInput[],
      styles: { ...tableTheme.styles, fontSize: 7.4 },
      columnStyles: {
        0: { fontStyle: "bold", textColor: C.ink, cellWidth: 26 },
        1: { cellWidth: 23 },
        2: { cellWidth: 25 },
        3: { cellWidth: 36 },
        4: { cellWidth: 17 },
        5: { cellWidth: 16 },
        6: { halign: "right", cellWidth: 11 },
        7: { halign: "right", cellWidth: 11 },
      },
      didParseCell: (h) => {
        alignHead([6, 7])(h);
        if (h.section === "body" && h.column.index === 6) {
          const f = data.bins[h.row.index].currentFill;
          h.cell.styles.textColor = fillColor(f);
          h.cell.styles.fontStyle = "bold";
        }
      },
    });
    y = lastY() + 8;
  }

  /* ---------------------------------------------------------------------------------------------
   * Chart primitives
   * ------------------------------------------------------------------------------------------- */
  const legend = (
    items: { label: string; color: RGB }[],
    x: number,
    ly: number,
  ) => {
    let lx = x;
    set(7.5, C.text);
    for (const it of items) {
      doc.setFillColor(...it.color);
      doc.roundedRect(lx, ly - 2.3, 2.6, 2.6, 0.5, 0.5, "F");
      doc.text(it.label, lx + 3.8, ly);
      lx += 3.8 + doc.getTextWidth(it.label) + 6;
    }
  };

  /** Horizontal bars, one per bin. Values labelled at the tip. */
  const hBars = (
    rows: { label: string; value: number; color: RGB; text: string }[],
    max: number,
    unit: string,
  ) => {
    const rowH = 5.2;
    const labelW = 34;
    const barMaxW = CONTENT_W - labelW - 16;
    const scale = max > 0 ? max : 1;
    let i = 0;
    while (i < rows.length) {
      const room = Math.max(1, Math.floor((BOTTOM - y - 8) / rowH));
      if (room < 4) {
        newPage();
        continue;
      }
      const chunk = rows.slice(i, i + room);
      const top = y;
      // gridlines
      doc.setDrawColor(...C.rule);
      doc.setLineWidth(0.15);
      for (let g = 0; g <= 4; g++) {
        const gx = M + labelW + (barMaxW * g) / 4;
        doc.line(gx, top - 1, gx, top + chunk.length * rowH);
      }
      chunk.forEach((r, k) => {
        const ry = top + k * rowH;
        set(7.3, C.text);
        const lbl = doc.splitTextToSize(r.label, labelW - 2)[0] as string;
        doc.text(lbl, M + labelW - 2, ry + 3.3, { align: "right" });
        const w = Math.max((r.value / scale) * barMaxW, r.value > 0 ? 0.8 : 0);
        if (w > 0) {
          doc.setFillColor(...r.color);
          doc.roundedRect(M + labelW, ry + 0.9, w, 3.4, 0.9, 0.9, "F");
          doc.rect(M + labelW, ry + 0.9, Math.min(w, 1), 3.4, "F"); // square at the baseline
        }
        set(7.2, C.ink, "bold");
        doc.text(r.text, M + labelW + w + 1.5, ry + 3.3);
      });
      y = top + chunk.length * rowH + 1;
      set(6.8, C.muted);
      for (let g = 0; g <= 4; g++) {
        const gx = M + labelW + (barMaxW * g) / 4;
        doc.text(`${tickFmt((scale * g) / 4)}${unit}`, gx, y + 2.8, {
          align: "center",
        });
      }
      y += 10;
      i += chunk.length;
    }
  };

  /** Stacked columns (recyclable / residual) over periods, with a y-axis. */
  const stackedColumns = (
    points: ReportPeriodPoint[],
    height: number,
    labelEvery: number,
  ) => {
    ensure(height + 14);
    const axisW = 14;
    const x0 = M + axisW;
    const w = CONTENT_W - axisW;
    const top = y;
    const base = y + height;
    const { max, step } = niceScale(
      Math.max(...points.map((p) => p.collectedKg), 0),
    );
    doc.setLineWidth(0.15);
    set(6.8, C.muted);
    for (let v = 0; v <= max + 1e-9; v += step) {
      const gy = base - (v / max) * height;
      doc.setDrawColor(...C.rule);
      doc.line(x0, gy, x0 + w, gy);
      doc.text(`${tickFmt(v)} kg`, x0 - 1.5, gy + 1, { align: "right" });
    }
    const slot = w / points.length;
    const bw = Math.min(slot * 0.62, 9);
    points.forEach((p, i) => {
      const cx = x0 + slot * i + slot / 2;
      const rh = (p.recyclableKg / max) * height;
      const nh = (p.nonRecyclableKg / max) * height;
      if (rh > 0) {
        doc.setFillColor(...C.series1);
        doc.rect(cx - bw / 2, base - rh, bw, rh, "F");
      }
      if (nh > 0) {
        doc.setFillColor(...C.series2);
        const ny = base - rh - nh;
        doc.roundedRect(
          cx - bw / 2,
          ny,
          bw,
          nh,
          Math.min(0.9, nh / 2),
          Math.min(0.9, nh / 2),
          "F",
        );
        doc.rect(cx - bw / 2, ny + nh / 2, bw, nh / 2, "F");
        if (rh > 0) {
          doc.setFillColor(...C.white);
          doc.rect(cx - bw / 2, base - rh - 0.25, bw, 0.5, "F"); // surface gap between segments
        }
      } else if (rh > 0) {
        doc.setFillColor(...C.series1);
        doc.roundedRect(
          cx - bw / 2,
          base - rh,
          bw,
          rh,
          Math.min(0.9, rh / 2),
          Math.min(0.9, rh / 2),
          "F",
        );
        doc.rect(cx - bw / 2, base - rh / 2, bw, rh / 2, "F");
      }
      if (i % labelEvery === 0 || i === points.length - 1) {
        set(6.5, C.muted);
        doc.text(p.label, cx, base + 3.5, { align: "center" });
      }
    });
    // label the peak only
    const peak = points.reduce(
      (a, p, i) => (p.collectedKg > points[a].collectedKg ? i : a),
      0,
    );
    if (points[peak]?.collectedKg > 0) {
      const cx = x0 + slot * peak + slot / 2;
      set(6.8, C.ink, "bold");
      doc.text(
        kgFmt(points[peak].collectedKg),
        cx,
        base - (points[peak].collectedKg / max) * height - 1.5,
        { align: "center" },
      );
    }
    doc.setDrawColor(...C.faint);
    doc.setLineWidth(0.25);
    doc.line(x0, base, x0 + w, base);
    y = base + 9.5;
    legend(
      [
        { label: "Recyclable (diverted)", color: C.series1 },
        { label: "Residual / non-recyclable", color: C.series2 },
      ],
      x0,
      y,
    );
    y = top + height + 16;
  };

  /** Single-series line (0-100%), with the full threshold marked. */
  const fillLine = (
    points: ReportPeriodPoint[],
    height: number,
    labelEvery: number,
  ) => {
    ensure(height + 10);
    const axisW = 14;
    const x0 = M + axisW;
    const w = CONTENT_W - axisW;
    const base = y + height;
    doc.setLineWidth(0.15);
    set(6.8, C.muted);
    for (let v = 0; v <= 100; v += 25) {
      const gy = base - (v / 100) * height;
      doc.setDrawColor(...C.rule);
      doc.line(x0, gy, x0 + w, gy);
      doc.text(`${v}%`, x0 - 1.5, gy + 1, { align: "right" });
    }
    const ty = base - (FULL_THRESHOLD / 100) * height;
    doc.setDrawColor(...C.bad);
    doc.setLineWidth(0.2);
    doc.line(x0, ty, x0 + w, ty);
    set(6.5, C.muted);
    doc.text(`Full (${FULL_THRESHOLD}%)`, x0 + w, ty - 1, { align: "right" });

    const slot = w / points.length;
    doc.setDrawColor(...C.brand);
    doc.setLineWidth(0.6);
    doc.setLineJoin("round");
    doc.setLineCap("round");
    let prev: [number, number] | null = null;
    points.forEach((p, i) => {
      const cx = x0 + slot * i + slot / 2;
      if (p.avgFill == null) {
        prev = null;
      } else {
        const py = base - (p.avgFill / 100) * height;
        if (prev) doc.line(prev[0], prev[1], cx, py);
        prev = [cx, py];
      }
      if (i % labelEvery === 0 || i === points.length - 1) {
        set(6.5, C.muted);
        doc.text(p.label, cx, base + 3.5, { align: "center" });
      }
    });
    // end dots (isolated points stay visible)
    points.forEach((p, i) => {
      if (p.avgFill == null) return;
      const isolated =
        (points[i - 1]?.avgFill ?? null) == null &&
        (points[i + 1]?.avgFill ?? null) == null;
      if (!isolated && i !== points.length - 1) return;
      const cx = x0 + slot * i + slot / 2;
      doc.setFillColor(...C.white);
      doc.circle(cx, base - (p.avgFill / 100) * height, 1.3, "F");
      doc.setFillColor(...C.brand);
      doc.circle(cx, base - (p.avgFill / 100) * height, 0.9, "F");
    });
    doc.setDrawColor(...C.faint);
    doc.setLineWidth(0.25);
    doc.line(x0, base, x0 + w, base);
    y = base + 9;
  };

  /* ---------------------------------------------------------------------------------------------
   * 4. Fleet trends
   * ------------------------------------------------------------------------------------------- */
  section("Fleet Trends", "All bins", 60);
  if (data.bins.length) {
    subheading("Current fill level - all bins", "Latest reading per bin", 25);
    legend(
      [
        { label: `Below ${WARN_THRESHOLD}%`, color: C.good },
        { label: `${WARN_THRESHOLD}-${FULL_THRESHOLD - 1}%`, color: C.warn },
        { label: `Full (${FULL_THRESHOLD}%+)`, color: C.bad },
      ],
      M,
      y,
    );
    y += 4;
    hBars(
      data.bins.map((b) => ({
        label: b.deviceId,
        value: b.currentFill,
        color: fillColor(b.currentFill),
        text: pct(b.currentFill),
      })),
      100,
      "%",
    );

    subheading("Waste collected to date - all bins", periodText, 25);
    const maxKg = Math.max(...data.bins.map((b) => b.metrics.collectedKg), 0);
    hBars(
      [...data.bins]
        .sort((a, b) => b.metrics.collectedKg - a.metrics.collectedKg)
        .map((b) => ({
          label: b.deviceId,
          value: b.metrics.collectedKg,
          color: C.series1,
          text: kgFmt(b.metrics.collectedKg),
        })),
      niceScale(maxKg).max,
      " kg",
    );
  }

  const hasCollections = data.monthly.some((m) => m.collectedKg > 0);
  const hasFill = data.daily.some((d) => d.avgFill != null);
  if (!hasCollections && !hasFill) {
    paragraph(
      "No telemetry was recorded in this period, so monthly and daily trends are not available yet. Trends appear here as soon as the bins report.",
    );
  } else {
    subheading(
      "Monthly waste collected - all bins",
      `${data.monthly.length} month${data.monthly.length === 1 ? "" : "s"}`,
      60,
    );
    stackedColumns(
      data.monthly,
      48,
      Math.max(1, Math.ceil(data.monthly.length / 12)),
    );
    autoTable(doc, {
      ...tableTheme,
      startY: y,
      head: [
        [
          "Month",
          "Collected",
          "Recyclable",
          "Residual",
          "Diversion",
          "CO2e avoided",
          "Recovery value",
          "Avg fill",
          "Readings",
        ],
      ],
      body: data.monthly.map((m) => [
        m.label,
        kgFmt(m.collectedKg),
        kgFmt(m.recyclableKg),
        kgFmt(m.nonRecyclableKg),
        pct(m.collectedKg > 0 ? (m.recyclableKg / m.collectedKg) * 100 : null),
        kgFmt(m.co2eSavedKg),
        inrFmt(m.materialValueInr),
        pct(m.avgFill),
        intFmt(m.readings),
      ]) as RowInput[],
      styles: { ...tableTheme.styles, fontSize: 7.4, halign: "right" },
      columnStyles: {
        0: { halign: "left", fontStyle: "bold", textColor: C.ink },
      },
      headStyles: { ...tableTheme.headStyles, halign: "right" },
      didParseCell: (h) => {
        if (h.section === "head" && h.column.index === 0)
          h.cell.styles.halign = "left";
      },
    });
    y = lastY() + 8;

    const dailyNote = data.dailyTrimmed
      ? `Last ${DAILY_WINDOW} days of the period`
      : `${data.daily.length} day${data.daily.length === 1 ? "" : "s"}`;
    subheading("Daily waste collected - all bins", dailyNote, 60);
    stackedColumns(
      data.daily,
      42,
      Math.max(1, Math.ceil(data.daily.length / 10)),
    );
    subheading("Daily average fill level - all bins", dailyNote, 45);
    fillLine(data.daily, 32, Math.max(1, Math.ceil(data.daily.length / 10)));
  }

  /* ---------------------------------------------------------------------------------------------
   * 5. Alerts & service
   * ------------------------------------------------------------------------------------------- */
  section(
    "Alerts & Service Performance",
    `${intFmt(data.totals.alerts)} alerts`,
    25,
  );
  if (!data.alertsByType.length) {
    paragraph("No alerts were raised in this period.");
  } else {
    paragraph(
      `${intFmt(data.totals.alerts)} alerts were raised; ${intFmt(data.totals.resolvedAlerts)} have been resolved${
        data.totals.avgResolveHours != null
          ? `, in ${data.totals.avgResolveHours.toLocaleString("en-IN")} hours on average`
          : ""
      }, and ${intFmt(data.totals.openAlerts)} remain open.`,
    );
    autoTable(doc, {
      ...tableTheme,
      startY: y,
      head: [["Alert type", "Raised", "High / critical", "Still open"]],
      body: data.alertsByType.map((a) => [
        a.label,
        intFmt(a.count),
        intFmt(a.high),
        intFmt(a.open),
      ]),
      columnStyles: {
        1: { halign: "right" },
        2: { halign: "right" },
        3: { halign: "right" },
      },
      didParseCell: alignHead([1, 2, 3]),
    });
    y = lastY() + 8;
  }

  /* ---------------------------------------------------------------------------------------------
   * 5b. Waste classes (granular material classes; omitted when not deployed)
   * ------------------------------------------------------------------------------------------- */
  const wc = data.wasteClasses;
  if (wc?.available && wc.totalItems > 0) {
    section("Waste Classes", `${intFmt(wc.totalItems)} items`, 25);
    paragraph(
      `${intFmt(wc.totalItems)} sorted items were classified into ${wc.byClass.length} material class${
        wc.byClass.length === 1 ? "" : "es"
      } in this period. "Unclassified" counts items whose AI result carried no class.`,
    );
    autoTable(doc, {
      ...tableTheme,
      startY: y,
      head: [["Waste class", "Items", "Share"]],
      body: wc.byClass.map((c) => [c.label, intFmt(c.items), `${c.sharePct.toLocaleString("en-IN")}%`]),
      columnStyles: { 1: { halign: "right" }, 2: { halign: "right" } },
      didParseCell: alignHead([1, 2]),
    });
    y = lastY() + 8;
  }

  /* ---------------------------------------------------------------------------------------------
   * 6. Individual bin metrics
   * ------------------------------------------------------------------------------------------- */
  if (data.bins.length) {
    section("Individual Bin Metrics", periodText, 70);
    const wcAvailable = !!data.wasteClasses?.available;
    const wcByBin = new Map(
      (data.wasteClasses?.byBin ?? []).map((w) => [w.binId, w]),
    );
    const wcLabel = new Map(
      (data.wasteClasses?.byClass ?? []).map((c) => [c.code, c.label]),
    );
    const WC_PER_ROW = 3;
    for (const b of data.bins) {
      const compH = 9 + b.compartments.length * 6;
      const binWc = wcByBin.get(b.id);
      const wcEntries = binWc
        ? Object.entries(binWc.counts)
            .filter(([, n]) => n > 0)
            .sort((x, z) => z[1] - x[1] || x[0].localeCompare(z[0]))
        : [];
      const wcH = !wcAvailable
        ? 0
        : wcEntries.length
          ? 9 + Math.ceil(wcEntries.length / WC_PER_ROW) * 6
          : 6;
      ensure(36 + compH + wcH);
      // card header
      doc.setFillColor(...C.band);
      doc.roundedRect(M, y, CONTENT_W, 9, 1.5, 1.5, "F");
      doc.rect(M, y + 5, CONTENT_W, 4, "F");
      set(9.5, C.white, "bold");
      doc.text(b.deviceId, M + 3, y + 6);
      set(7.5, [203, 213, 225]);
      doc.text(
        [b.binTypeLabel, b.customerName, b.location]
          .filter(Boolean)
          .join("  ·  "),
        M + 5 + doc.getTextWidth(b.deviceId) * (9.5 / 7.5),
        y + 6,
      );
      const offline = b.status === "offline" || b.status === "unregistered";
      doc.setFillColor(...(offline ? C.muted : fillColor(b.currentFill)));
      const badge = `${b.statusLabel} · ${pct(b.currentFill)} full`;
      set(7, C.white, "bold");
      const bwid = doc.getTextWidth(badge) + 5;
      doc.roundedRect(PAGE_W - M - bwid - 2, y + 2, bwid, 5, 1.2, 1.2, "F");
      doc.text(badge, PAGE_W - M - 2 - bwid / 2, y + 5.4, { align: "center" });
      y += 9;

      const m = b.metrics;
      const figs: [string, string][] = [
        ["Collected", kgFmt(m.collectedKg)],
        ["Recyclable", `${kgFmt(m.recyclableKg)} (${pct(m.diversionRate)})`],
        ["CO2e avoided", kgFmt(m.co2eSavedKg)],
        ["Recovery value", inrFmt(m.materialValueInr)],
        ["Avg / peak fill", `${pct(m.avgFill)} / ${pct(m.peakFill)}`],
        ["Collections", intFmt(m.collections)],
        ["Alerts (open)", `${intFmt(m.alerts)} (${intFmt(m.openAlerts)})`],
        ["Readings", intFmt(m.readings)],
      ];
      doc.setFillColor(...C.panel);
      doc.rect(M, y, CONTENT_W, 13, "F");
      const fw = CONTENT_W / 4;
      figs.forEach(([k, v], i) => {
        const fx = M + 3 + (i % 4) * fw;
        const fy = y + 4.5 + Math.floor(i / 4) * 6;
        set(6.6, C.muted);
        doc.text(k.toUpperCase(), fx, fy);
        set(7.8, C.ink, "bold");
        doc.text(v, fx + 23, fy);
      });
      y += 14;

      if (b.compartments.length) {
        autoTable(doc, {
          ...tableTheme,
          startY: y,
          head: [
            [
              "Compartment",
              "Material class",
              "Current fill",
              "Current weight",
              "Collected in period",
            ],
          ],
          body: b.compartments.map((c) => [
            `${c.index + 1}. ${c.label}`,
            c.recyclable ? c.materialClass : `${c.materialClass} (residual)`,
            pct(c.currentFill),
            kgFmt(c.currentWeightKg),
            kgFmt(c.collectedKg),
          ]),
          styles: { ...tableTheme.styles, fontSize: 7.3, cellPadding: 1.3 },
          headStyles: {
            fillColor: C.rule,
            textColor: C.ink,
            fontStyle: "bold",
            fontSize: 7,
          },
          columnStyles: {
            2: { halign: "right" },
            3: { halign: "right" },
            4: { halign: "right" },
          },
          didParseCell: alignHead([2, 3, 4]),
        });
        y = lastY() + 2;
      }
      // Bin-level waste classes: items per class in the period, three classes per row.
      if (wcAvailable && binWc && wcEntries.length) {
        const total = binWc.items;
        const cells = wcEntries.map(([code, n]) => [
          wcLabel.get(code) ?? wasteClassLabel(code),
          `${intFmt(n)}  (${total > 0 ? Math.round((n / total) * 100) : 0}%)`,
        ]);
        const body: string[][] = [];
        for (let i = 0; i < cells.length; i += WC_PER_ROW) {
          const row: string[] = [];
          for (let j = 0; j < WC_PER_ROW; j++) row.push(...(cells[i + j] ?? ["", ""]));
          body.push(row);
        }
        autoTable(doc, {
          ...tableTheme,
          startY: y,
          head: [
            [
              {
                content: `Waste classes  ·  ${intFmt(total)} item${total === 1 ? "" : "s"} sorted`,
                colSpan: WC_PER_ROW * 2,
              },
            ],
          ],
          body,
          styles: { ...tableTheme.styles, fontSize: 7.3, cellPadding: 1.3 },
          headStyles: {
            fillColor: C.rule,
            textColor: C.ink,
            fontStyle: "bold",
            fontSize: 7,
          },
          // Equal-width groups: class name + right-aligned count.
          columnStyles: Object.fromEntries(
            Array.from({ length: WC_PER_ROW * 2 }, (_, i) => [
              i,
              i % 2
                ? { halign: "right", fontStyle: "bold", cellWidth: 24 }
                : { cellWidth: CONTENT_W / WC_PER_ROW - 24 },
            ]),
          ),
        });
        y = lastY() + 2;
      } else if (wcAvailable) {
        set(7, C.muted);
        doc.text("Waste classes: no classified items in this period.", M, y + 3);
        y += 5;
      }
      set(6.8, C.muted);
      doc.text(
        `Serial ${b.serialNumber}  ·  Deployed ${dateFmt(b.deploymentDate)}  ·  Last reading ${dateFmt(m.lastReadingAt ?? b.lastSeenAt, true)}${
          b.battery != null ? `  ·  Battery ${pct(b.battery)}` : ""
        }`,
        M,
        y + 2.5,
      );
      y += 9;
    }
  }

  /* ---------------------------------------------------------------------------------------------
   * Appendix — methodology
   * ------------------------------------------------------------------------------------------- */
  section("Methodology & Notes", undefined, 50);
  paragraph(
    "Waste collected is measured from the bins' load cells. Each reading reports a compartment's current weight, so the report adds up the weight increases between consecutive readings. A fall of more than half the previous weight is counted as the bin being emptied (a collection), after which the new weight counts as freshly deposited. In an all-data report a bin's first reading counts in full; in a dated report it is the starting baseline for the period.",
    8.3,
  );
  paragraph(
    "Each compartment is assigned to a material stream from its label (or the bin type's default layout), and where the bin reports AI classification counts the weight is apportioned across them. CO2e avoided and recovery value apply to recyclable streams only, using the factors below. A generic 'Recyclable (mixed)' compartment uses a weighted blend of 50% paper, 30% plastic, 10% metal and 10% glass. Values are indicative estimates for sustainability reporting and are not audited figures.",
    8.3,
  );
  if (data.methodology.length) {
    autoTable(doc, {
      ...tableTheme,
      startY: y,
      head: [
        ["Material stream", "kg CO2e avoided / kg", "Rate (INR / kg)", "Basis"],
      ],
      body: data.methodology.map((mth) => [
        mth.label,
        mth.co2eFactor != null ? String(mth.co2eFactor) : "-",
        mth.ratePerKg != null ? String(mth.ratePerKg) : "-",
        mth.basis,
      ]),
      styles: { ...tableTheme.styles, fontSize: 7.3 },
      columnStyles: {
        1: { halign: "right", cellWidth: 30 },
        2: { halign: "right", cellWidth: 24 },
      },
      didParseCell: alignHead([1, 2]),
    });
    y = lastY() + 6;
  }
  if (data.truncated) {
    paragraph(
      "Note: this period contains more telemetry than a single report can process; the most recent readings were not included. Choose a shorter period for complete figures.",
      8,
    );
  }

  /* ---------------------------------------------------------------------------------------------
   * Running header + footer on every page
   * ------------------------------------------------------------------------------------------- */
  const pages = doc.getNumberOfPages();
  for (let p = 1; p <= pages; p++) {
    doc.setPage(p);
    if (p > 1) {
      doc.setFillColor(...C.bandDeep);
      doc.rect(0, 0, PAGE_W, 13, "F");
      doc.setFillColor(...C.brand);
      doc.rect(0, 13, PAGE_W, 0.7, "F");
      if (logo) doc.addImage(logo, "PNG", M, 2.5, 8, 8);
      set(8.5, C.white, "bold");
      doc.text("Waste Intelligence & Impact Report", M + 11, 7.8);
      set(7.5, [203, 213, 225]);
      doc.text(`${data.scope.title}  ·  ${periodText}`, PAGE_W - M, 7.8, {
        align: "right",
      });
    }
    doc.setDrawColor(...C.rule);
    doc.setLineWidth(0.25);
    doc.line(M, PAGE_H - 12, PAGE_W - M, PAGE_H - 12);
    set(7, C.muted);
    doc.text(
      `Sortyx Intelligence Platform  ·  Confidential - prepared for ${data.scope.title}`,
      M,
      PAGE_H - 7.5,
    );
    doc.text(`Page ${p} of ${pages}`, PAGE_W - M, PAGE_H - 7.5, {
      align: "right",
    });
  }

  doc.setProperties({
    title: `Waste Intelligence Report - ${data.scope.title}`,
    subject: periodText,
    author: "Sortyx Intelligence Platform",
    creator: "Sortyx Intelligence Platform",
  });
  return doc.output("arraybuffer");
}
