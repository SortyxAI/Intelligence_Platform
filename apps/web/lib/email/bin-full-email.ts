/**
 * "Bin is full" alert email — HTML (table layout + inline styles, so it renders
 * in Gmail, Outlook, Apple Mail) plus a plain-text alternative.
 */

import { ALERT_LEVEL_META, type AlertLevel } from "@/lib/alerts/levels";

const LEVEL_COPY: Record<AlertLevel, { action: string; subject: string }> = {
  critical: { action: "Please schedule a collection now to avoid overflow.", subject: "collection needed now" },
  high: { action: "Plan a collection on the next round.", subject: "plan a collection" },
  medium: { action: "It's filling steadily — keep an eye on it.", subject: "filling up" },
  low: { action: "This is an early heads-up; no action needed yet.", subject: "half full" },
};

export type BinFullEmailData = {
  /** Which of the customer's alert levels was reached (default critical). */
  level?: AlertLevel;
  appUrl: string;
  organizationName: string;
  customerName: string;
  recipientName?: string | null;
  threshold: number;
  bin: {
    id: string;
    deviceId: string;
    locationName: string | null;
    latitude: number | null;
    longitude: number | null;
    binType: string | null;
    fill: number;
    battery: number | null;
    lastSeenAt: string | null;
  };
  compartments: { label: string; fill: number; weightKg: number }[];
  /** IANA zone for times in the email, e.g. "Asia/Kolkata". */
  timeZone?: string;
  /** Marks a test send in the subject and a banner. */
  test?: boolean;
};

const C = {
  ink: "#0f172a",
  body: "#334155",
  muted: "#64748b",
  line: "#e2e8f0",
  bg: "#f1f5f9",
  card: "#ffffff",
  red: "#dc2626",
  redSoft: "#fef2f2",
  amber: "#d97706",
  green: "#16a34a",
  track: "#e2e8f0",
  brand: "#4f46e5",
  head: "#1e1b4b",
};

// U+2011 non-breaking hyphen keeps "3‑compartment" on one line on phones.
const BIN_TYPE: Record<string, string> = { one: "1\u2011compartment", two: "2\u2011compartment", three: "3\u2011compartment", four: "4\u2011compartment" };

function esc(s: unknown): string {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

const pct = (n: number) => `${Math.round(Math.max(0, Math.min(100, n)))}%`;

function toneFor(fill: number, threshold: number) {
  if (fill >= threshold) return C.red;
  if (fill >= 60) return C.amber;
  return C.green;
}

function fmtTime(iso: string | null, timeZone: string) {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return new Intl.DateTimeFormat("en-GB", {
    timeZone,
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZoneName: "short",
  }).format(d);
}

/** A bar made of two table cells — renders everywhere, including Outlook. */
function bar(fill: number, color: string, height: number) {
  const w = Math.round(Math.max(0, Math.min(100, fill)));
  const filled = w <= 0 ? "" : `<td width="${w}%" style="background:${color};height:${height}px;line-height:${height}px;font-size:0;border-radius:${height}px;">&nbsp;</td>`;
  const empty = w >= 100 ? "" : `<td style="background:${C.track};height:${height}px;line-height:${height}px;font-size:0;">&nbsp;</td>`;
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:separate;background:${C.track};border-radius:${height}px;overflow:hidden;"><tr>${filled}${empty}</tr></table>`;
}

function stat(label: string, value: string, color = C.ink) {
  return `<td width="25%" valign="top" style="padding:0 4px;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#f8fafc;border:1px solid ${C.line};border-radius:10px;">
      <tr><td style="padding:12px 10px;text-align:center;">
        <div style="font-size:10px;letter-spacing:.08em;text-transform:uppercase;color:${C.muted};font-weight:600;">${esc(label)}</div>
        <div style="margin-top:4px;font-size:17px;font-weight:700;color:${color};">${esc(value)}</div>
      </td></tr>
    </table>
  </td>`;
}

export function renderBinFullEmail(d: BinFullEmailData): { subject: string; html: string; text: string } {
  const tz = d.timeZone || "Asia/Kolkata";
  const level: AlertLevel = d.level ?? "critical";
  const lm = ALERT_LEVEL_META[level];
  const copy = LEVEL_COPY[level];
  const b = d.bin;
  const fill = Math.round(b.fill);
  const totalKg = d.compartments.reduce((s, c) => s + (c.weightKg || 0), 0);
  const fullComps = d.compartments.filter((c) => c.fill >= d.threshold);
  const levelColor = lm.color;
  const base = d.appUrl.replace(/\/+$/, "");
  const binUrl = base ? `${base}/bins/${b.id}` : "";
  const settingsUrl = base ? `${base}/portal/alerts/settings` : "";
  const logoUrl = base ? `${base}/report-logo.png` : "";
  const mapsUrl =
    b.latitude != null && b.longitude != null
      ? `https://www.google.com/maps/search/?api=1&query=${b.latitude},${b.longitude}`
      : "";
  const where = b.locationName || "Location not set";
  const when = fmtTime(b.lastSeenAt, tz);
  const hello = d.recipientName ? `Hi ${esc(d.recipientName.split(/\s+/)[0])},` : "Hello,";

  const subject = `${d.test ? "[TEST] " : ""}[${lm.label}] Bin ${b.deviceId} is ${fill}% full — ${copy.subject}${b.locationName ? ` · ${b.locationName}` : ""}`;
  const preheader = `${b.deviceId} at ${where} reached ${fill}% — your ${lm.label.toLowerCase()} alert level is ${Math.round(d.threshold)}%. ${copy.action}`;

  const compRows = d.compartments
    .map((c) => {
      const color = c.fill >= d.threshold ? levelColor : toneFor(c.fill, 101);
      const flag =
        c.fill >= d.threshold
          ? `<span style="display:inline-block;margin-left:6px;padding:1px 7px;border-radius:999px;background:${lm.soft};color:${levelColor};font-size:10px;font-weight:700;letter-spacing:.04em;">${level === "critical" ? "FULL" : "OVER"}</span>`
          : "";
      return `<tr>
        <td style="padding:10px 0;border-top:1px solid ${C.line};font-size:13px;color:${C.ink};font-weight:600;" width="38%">${esc(c.label)}${flag}</td>
        <td style="padding:10px 12px;border-top:1px solid ${C.line};" valign="middle">${bar(c.fill, color, 8)}</td>
        <td style="padding:10px 0;border-top:1px solid ${C.line};font-size:13px;font-weight:700;color:${color};text-align:right;white-space:nowrap;" width="48">${pct(c.fill)}</td>
        <td style="padding:10px 0 10px 10px;border-top:1px solid ${C.line};font-size:12px;color:${C.muted};text-align:right;white-space:nowrap;" width="62">${c.weightKg ? `${c.weightKg.toFixed(1)} kg` : "—"}</td>
      </tr>`;
    })
    .join("");

  const button = (href: string, label: string) =>
    href
      ? `<table role="presentation" cellpadding="0" cellspacing="0" border="0" align="center"><tr><td align="center" bgcolor="${C.brand}" style="border-radius:10px;background:${C.brand};background-image:linear-gradient(135deg,#6366f1,#4338ca);">
          <a href="${esc(href)}" target="_blank" style="display:inline-block;padding:13px 28px;font-size:14px;font-weight:700;color:#ffffff;text-decoration:none;border-radius:10px;">${esc(label)} &rarr;</a>
        </td></tr></table>`
      : "";

  const html = `<!DOCTYPE html>
<html lang="en" xmlns="http://www.w3.org/1999/xhtml">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="x-apple-disable-message-reformatting">
<meta name="color-scheme" content="light only">
<meta name="supported-color-schemes" content="light">
<title>${esc(subject)}</title>
<style>
  @media (max-width:620px){
    .container{width:100%!important}
    .px{padding-left:20px!important;padding-right:20px!important}
    .stats td{display:block!important;width:100%!important;padding:4px 0!important}
    .h1{font-size:24px!important}
  }
  a{color:${C.brand}}
</style>
</head>
<body style="margin:0;padding:0;background:${C.bg};-webkit-text-size-adjust:100%;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">${esc(preheader)}&#8203;&nbsp;&#8203;&nbsp;&#8203;&nbsp;&#8203;&nbsp;&#8203;&nbsp;&#8203;&nbsp;</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${C.bg};">
<tr><td align="center" style="padding:28px 12px;">
  <table role="presentation" class="container" width="600" cellpadding="0" cellspacing="0" border="0" style="width:600px;max-width:600px;">

    ${d.test ? `<tr><td style="padding:0 0 12px;"><div style="background:#fffbeb;border:1px solid #fde68a;color:#92400e;border-radius:10px;padding:10px 14px;font-size:12px;font-weight:600;text-align:center;">Test email — sample data from your SMTP setup check. No action needed.</div></td></tr>` : ""}

    <!-- Header -->
    <tr><td bgcolor="${C.head}" style="background:${C.head};background-image:linear-gradient(135deg,#1e1b4b 0%,#312e81 55%,#0f172a 100%);border-radius:16px 16px 0 0;padding:22px 32px;" class="px">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
        <td valign="middle">
          ${logoUrl ? `<img src="${esc(logoUrl)}" width="36" height="36" alt="" style="display:inline-block;vertical-align:middle;border-radius:8px;background:#ffffff;border:0;">` : ""}
          <span style="display:inline-block;vertical-align:middle;margin-left:${logoUrl ? 10 : 0}px;font-size:16px;font-weight:800;letter-spacing:.06em;color:#ffffff;">SORTYX</span>
        </td>
        <td align="right" valign="middle" style="font-size:11px;color:#c7d2fe;letter-spacing:.06em;text-transform:uppercase;font-weight:600;">Bin alert</td>
      </tr></table>
    </td></tr>

    <!-- Hero -->
    <tr><td bgcolor="${C.card}" style="background:${C.card};padding:30px 32px 8px;" class="px">
      <span style="display:inline-block;padding:5px 11px;border-radius:999px;background:${lm.soft};color:${levelColor};font-size:11px;font-weight:800;letter-spacing:.08em;">&#9679;&nbsp; ${lm.label.toUpperCase()} ALERT &middot; ${level === "critical" ? "BIN FULL" : `${Math.round(d.threshold)}% LEVEL REACHED`}</span>
      <h1 class="h1" style="margin:16px 0 6px;font-size:28px;line-height:1.2;color:${C.ink};font-weight:800;">${esc(b.deviceId)} is <span style="color:${levelColor};">${fill}% full</span></h1>
      <p style="margin:0;font-size:14px;line-height:1.6;color:${C.body};">${hello} this bin has reached your <strong>${lm.label.toLowerCase()} alert level (${Math.round(d.threshold)}%)</strong>. ${copy.action}</p>
    </td></tr>

    <!-- Fill meter -->
    <tr><td bgcolor="${C.card}" style="background:${C.card};padding:22px 32px 6px;" class="px">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
        <tr>
          <td style="font-size:11px;color:${C.muted};font-weight:600;letter-spacing:.06em;text-transform:uppercase;">Overall fill</td>
          <td align="right" style="font-size:11px;color:${C.muted};">${lm.label} level ${Math.round(d.threshold)}%</td>
        </tr>
        <tr><td colspan="2" style="padding-top:8px;">${bar(b.fill, levelColor, 14)}</td></tr>
      </table>
    </td></tr>

    <!-- Stats -->
    <tr><td bgcolor="${C.card}" style="background:${C.card};padding:18px 28px 6px;" class="px">
      <table role="presentation" class="stats" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
        ${stat("Fill level", `${fill}%`, levelColor)}
        ${stat(level === "critical" ? "Full sections" : "Over level", `${fullComps.length} of ${d.compartments.length || 1}`)}
        ${stat("Weight", totalKg ? `${totalKg.toFixed(1)} kg` : "—")}
        ${stat("Battery", b.battery != null ? `${Math.round(b.battery)}%` : "—", b.battery != null && b.battery < 20 ? C.amber : C.ink)}
      </tr></table>
    </td></tr>

    ${
      d.compartments.length
        ? `<!-- Compartments -->
    <tr><td bgcolor="${C.card}" style="background:${C.card};padding:22px 32px 4px;" class="px">
      <div style="font-size:11px;color:${C.muted};font-weight:600;letter-spacing:.06em;text-transform:uppercase;padding-bottom:4px;">Compartments</div>
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${compRows}</table>
    </td></tr>`
        : ""
    }

    <!-- Details -->
    <tr><td bgcolor="${C.card}" style="background:${C.card};padding:22px 32px 8px;" class="px">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#f8fafc;border:1px solid ${C.line};border-radius:12px;">
        <tr><td style="padding:16px 18px;">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="font-size:13px;color:${C.body};">
            <tr><td style="padding:4px 0;color:${C.muted};" width="120">Location</td><td style="padding:4px 0;color:${C.ink};font-weight:600;">${esc(where)}${mapsUrl ? ` &nbsp;<a href="${esc(mapsUrl)}" target="_blank" style="color:${C.brand};font-weight:600;text-decoration:none;font-size:12px;">Open map &rarr;</a>` : ""}</td></tr>
            <tr><td style="padding:4px 0;color:${C.muted};">Customer</td><td style="padding:4px 0;color:${C.ink};">${esc(d.customerName)}</td></tr>
            <tr><td style="padding:4px 0;color:${C.muted};">Bin</td><td style="padding:4px 0;color:${C.ink};">${esc(b.deviceId)}${b.binType && BIN_TYPE[b.binType] ? ` &middot; ${BIN_TYPE[b.binType]}` : ""}</td></tr>
            <tr><td style="padding:4px 0;color:${C.muted};">Last reading</td><td style="padding:4px 0;color:${C.ink};">${esc(when)}</td></tr>
          </table>
        </td></tr>
      </table>
    </td></tr>

    <!-- CTA -->
    <tr><td bgcolor="${C.card}" align="center" style="background:${C.card};padding:24px 32px 30px;border-radius:0 0 16px 16px;" class="px">
      ${button(binUrl, "View live bin status")}
      <p style="margin:14px 0 0;font-size:12px;color:${C.muted};line-height:1.6;">You get at most one email per alert level each time the bin fills. Alerts re-arm automatically after it is emptied.</p>
    </td></tr>

    <!-- Footer -->
    <tr><td style="padding:22px 32px 0;text-align:center;font-size:11px;line-height:1.7;color:${C.muted};" class="px">
      You're receiving this because you're on the alert list for <strong>${esc(d.customerName)}</strong> on the Sortyx platform${/sortyx/i.test(d.organizationName) ? "" : ` (${esc(d.organizationName)})`}.<br>
      ${settingsUrl ? `<a href="${esc(settingsUrl)}" target="_blank" style="color:${C.muted};text-decoration:underline;">Manage alert settings</a> &middot; ` : ""}Sent by Sortyx Intelligence Platform
    </td></tr>

  </table>
</td></tr>
</table>
</body>
</html>`;

  const text = [
    d.test ? "[TEST EMAIL — sample data]\n" : "",
    `${lm.label.toUpperCase()} ALERT — ${fill}% FULL`,
    ``,
    `${d.recipientName ? `Hi ${d.recipientName.split(/\s+/)[0]},` : "Hello,"}`,
    ``,
    `Bin ${b.deviceId} is ${fill}% full and has reached your ${lm.label.toLowerCase()} alert level (${Math.round(d.threshold)}%).`,
    copy.action,
    ``,
    `Location:      ${where}${mapsUrl ? ` (${mapsUrl})` : ""}`,
    `Customer:      ${d.customerName}`,
    `Last reading:  ${when}`,
    b.battery != null ? `Battery:       ${Math.round(b.battery)}%` : "",
    totalKg ? `Weight:        ${totalKg.toFixed(1)} kg` : "",
    ``,
    d.compartments.length ? "Compartments:" : "",
    ...d.compartments.map((c) => `  - ${c.label}: ${pct(c.fill)}${c.fill >= d.threshold ? (level === "critical" ? "  (FULL)" : "  (over level)") : ""}`),
    ``,
    binUrl ? `View live status: ${binUrl}` : "",
    ``,
    `You get at most one email per alert level each fill cycle; alerts re-arm after the bin is emptied.`,
    settingsUrl ? `Manage alert settings: ${settingsUrl}` : "",
    `— Sortyx Intelligence Platform`,
  ]
    .filter((l, i, a) => !(l === "" && a[i - 1] === ""))
    .join("\n");

  return { subject, html, text };
}
