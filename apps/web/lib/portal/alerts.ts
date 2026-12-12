/** Shared (server + client) definitions for the customer alerts view. */

export const ALERT_SELECT =
  "id, alert_type, severity, message, created_at, acknowledged_at, resolved_at, bin_id, bins(device_id, location_name)";

/** Most recent alerts loaded into the view (active ones are always the newest subset). */
export const ALERT_LIMIT = 200;

type BinRef = { device_id: string; location_name: string | null };

export type AlertRow = {
  id: string;
  alert_type: string;
  severity: string;
  message: string;
  created_at: string;
  acknowledged_at: string | null;
  resolved_at: string | null;
  bin_id: string;
  bins: BinRef | BinRef[] | null;
};

export const binOf = (a: AlertRow): BinRef | null => (Array.isArray(a.bins) ? a.bins[0] ?? null : a.bins);
