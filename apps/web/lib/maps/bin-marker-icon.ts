import L from "leaflet";
import { FULL_THRESHOLD } from "@/lib/portal/bin-status";

/** Fill-level → pin colour (same bands as the fill bars across the app). */
export const BIN_PIN_COLORS = {
  green: "#16a34a",
  amber: "#f59e0b",
  red: "#dc2626",
} as const;

export const FILL_WARN_THRESHOLD = 60;

export function binPinColor(fill: number | null | undefined): string {
  const f = Number(fill ?? 0) || 0;
  if (f >= FULL_THRESHOLD) return BIN_PIN_COLORS.red;
  if (f >= FILL_WARN_THRESHOLD) return BIN_PIN_COLORS.amber;
  return BIN_PIN_COLORS.green;
}

export function isOfflineStatus(status: string) {
  return status === "offline" || status === "unregistered";
}

type PinOptions = {
  color: string;
  /** Bigger pin, used for full bins and route start/end. */
  large?: boolean;
  /** Soft pulsing halo under the pin (bins that need collection). */
  pulse?: boolean;
  /** Small badge on the pin's shoulder, e.g. a route stop number. */
  badge?: string | number;
  /** 0–100: fill level drawn inside the bin glyph. */
  fill?: number | null;
  /** Small grey dot marking a bin that isn't reporting. */
  offline?: boolean;
};

const cache = new Map<string, L.DivIcon>();
let seq = 0;

/**
 * A teardrop map pin with a white rounded-bin glyph inside. Rendered as a
 * Leaflet divIcon (inline SVG), so it stays crisp at any zoom and needs no
 * image assets. Styling lives in globals.css under `.bin-pin`.
 */
export function binPinIcon({ color, large = false, pulse = false, badge, fill, offline = false }: PinOptions): L.DivIcon {
  const f = fill == null || Number.isNaN(fill) ? null : Math.max(0, Math.min(100, Math.round(fill)));
  const key = `${color}|${large}|${pulse}|${badge ?? ""}|${f ?? ""}|${offline}`;
  const hit = cache.get(key);
  if (hit) return hit;

  const uid = `bp${++seq}`;
  const w = large ? 40 : 32;
  const h = Math.round(w * 1.3);

  // Fill level shown as a liquid level inside the bin body (body spans y 12.5→27.5).
  const bodyTop = 12.5;
  const bodyH = 15;
  const levelH = f == null ? 0 : (bodyH * f) / 100;
  const level =
    f == null || f === 0
      ? ""
      : `<rect x="12" y="${(bodyTop + bodyH - levelH).toFixed(2)}" width="16" height="${levelH.toFixed(2)}" fill="${color}" opacity="0.35"/>`;

  const svg = `
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 52" width="${w}" height="${h}" aria-hidden="true">
  <defs>
    <linearGradient id="${uid}g" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#fff" stop-opacity="0.28"/>
      <stop offset="1" stop-color="#fff" stop-opacity="0"/>
    </linearGradient>
    <clipPath id="${uid}b"><path d="M12.6 12.5h14.8l-1.3 13.6a1.6 1.6 0 0 1-1.6 1.4h-9a1.6 1.6 0 0 1-1.6-1.4z"/></clipPath>
  </defs>
  <path d="M20 1.5C9.8 1.5 1.5 9.6 1.5 19.6c0 12.6 15.4 28.3 17.3 30.2a1.7 1.7 0 0 0 2.4 0C23.1 47.9 38.5 32.2 38.5 19.6 38.5 9.6 30.2 1.5 20 1.5z" fill="${color}" stroke="#fff" stroke-width="2.5"/>
  <path d="M20 1.5C9.8 1.5 1.5 9.6 1.5 19.6c0 3 .9 6.2 2.3 9.3C8 19 13.5 13 20 13s12 6 16.2 15.9c1.4-3.1 2.3-6.3 2.3-9.3C38.5 9.6 30.2 1.5 20 1.5z" fill="url(#${uid}g)"/>
  <circle cx="20" cy="19.5" r="12.2" fill="#fff"/>
  <g transform="translate(20 19.6) scale(0.78) translate(-20 -17.6)">
  <g clip-path="url(#${uid}b)">${level}</g>
  <path d="M12.6 12.5h14.8l-1.3 13.6a1.6 1.6 0 0 1-1.6 1.4h-9a1.6 1.6 0 0 1-1.6-1.4z" fill="none" stroke="${color}" stroke-width="1.8" stroke-linejoin="round"/>
  <path d="M11 10.2h18" stroke="${color}" stroke-width="2" stroke-linecap="round"/>
  <path d="M17.4 10V8.6a1 1 0 0 1 1-1h3.2a1 1 0 0 1 1 1V10" fill="none" stroke="${color}" stroke-width="1.6" stroke-linecap="round"/>
  <path d="M17.6 15.5v8.4M22.4 15.5v8.4" stroke="${color}" stroke-width="1.5" stroke-linecap="round" opacity="0.75"/>
  </g>
</svg>`;

  const badgeHtml =
    badge == null ? "" : `<span class="bin-pin__badge" style="border-color:${color};color:${color}">${badge}</span>`;
  const offlineHtml = offline ? `<span class="bin-pin__offline" title="Offline"></span>` : "";
  const pulseHtml = pulse ? `<span class="bin-pin__pulse" style="background:${color}"></span>` : "";

  const icon = L.divIcon({
    className: "bin-pin",
    html: `${pulseHtml}<span class="bin-pin__svg">${svg}</span>${badgeHtml}${offlineHtml}`,
    iconSize: [w, h],
    iconAnchor: [w / 2, h - 1],
    popupAnchor: [0, -h + 6],
  });
  cache.set(key, icon);
  return icon;
}
