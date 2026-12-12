/** Single source of truth for customer-facing bin status rules. */

export const FULL_THRESHOLD = 85;
export const WARN_THRESHOLD = 60;

export type BinLike = { status: string; latest_fill_level: number | string | null };

export function fillOf(b: BinLike): number {
  const n = typeof b.latest_fill_level === "string" ? parseFloat(b.latest_fill_level) : b.latest_fill_level ?? 0;
  return Number.isFinite(n) ? n : 0;
}

export function isFull(b: BinLike) {
  return fillOf(b) >= FULL_THRESHOLD;
}

/** "Not connected" (unregistered) bins are treated as offline for the customer. */
export function isOffline(b: BinLike) {
  return b.status === "offline" || b.status === "unregistered";
}

export type BinView = "all" | "full" | "offline" | "online";

export const BIN_VIEWS: BinView[] = ["all", "full", "offline", "online"];

export function matchesView(b: BinLike, view: BinView) {
  switch (view) {
    case "full":
      return isFull(b);
    case "offline":
      return isOffline(b);
    case "online":
      return !isOffline(b);
    default:
      return true;
  }
}

export function parseView(v: string | string[] | undefined | null): BinView {
  const s = Array.isArray(v) ? v[0] : v;
  return BIN_VIEWS.includes(s as BinView) ? (s as BinView) : "all";
}

export const STATUS_META: Record<string, { label: string; variant: "success" | "destructive" | "warning" | "neutral" | "secondary" }> = {
  active: { label: "Online", variant: "success" },
  offline: { label: "Offline", variant: "destructive" },
  unregistered: { label: "Not connected", variant: "neutral" },
  maintenance: { label: "Maintenance", variant: "warning" },
  decommissioned: { label: "Decommissioned", variant: "secondary" },
};

/** Admin bin list filters: bin statuses plus derived views shared with the dashboard KPIs. */
export const BIN_FILTERS = ["all", "full", "active", "offline", "unregistered", "maintenance", "decommissioned"] as const;
export type BinFilter = (typeof BIN_FILTERS)[number];

export function parseBinFilter(v: string | string[] | undefined | null): BinFilter {
  const s = Array.isArray(v) ? v[0] : v;
  return (BIN_FILTERS as readonly string[]).includes(s ?? "") ? (s as BinFilter) : "all";
}
