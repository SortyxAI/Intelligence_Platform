import type { SupabaseClient } from "@supabase/supabase-js";
import {
  extractWasteClassSnapshot,
  localDateKey,
  type WasteClassSnapshot,
} from "@sortyx/shared";

/**
 * Persists a device's cumulative daily waste-class counts into bin_waste_class_daily
 * via the upsert_bin_waste_class_counts() RPC (migration 019).
 *
 * Guarantees for the existing telemetry flow:
 * - Never throws: every failure is logged and swallowed.
 * - Payloads without a waste-class block (older firmware) are a no-op.
 * - If the migration has not been applied yet (RPC missing), it logs ONE warning and
 *   pauses for RPC_MISSING_BACKOFF_MS instead of erroring on every message.
 * - Idempotent: the RPC only ever raises counts, so QoS1 duplicates and outbox replays
 *   are harmless.
 */

type Logger = {
  info: (obj: object, msg?: string) => void;
  warn: (obj: object, msg?: string) => void;
  error: (obj: object, msg?: string) => void;
  debug: (obj: object, msg?: string) => void;
};

const RPC_NAME = "upsert_bin_waste_class_counts";
const RPC_MISSING_BACKOFF_MS = 10 * 60 * 1000;

// Device-local day used when an enhanced device omits wasteClassDate (kiosks run on IST).
function fallbackOffsetMinutes(): number {
  const raw = Number(process.env.WASTE_CLASS_TZ_OFFSET_MINUTES ?? 330);
  return Number.isFinite(raw) && Math.abs(raw) <= 14 * 60 ? Math.round(raw) : 330;
}

let rpcMissingUntil = 0;

function isMissingRpc(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  // PGRST202: function not in PostgREST schema cache. 42883: undefined function.
  // 42P01: undefined table (function exists but tables were dropped).
  return (
    error.code === "PGRST202" ||
    error.code === "42883" ||
    error.code === "42P01" ||
    /could not find the function/i.test(error.message ?? "")
  );
}

export type WasteClassPersistResult =
  | { status: "skipped"; reason: "no-data" | "rpc-unavailable" }
  | { status: "ok"; snapshot: WasteClassSnapshot; rowsWritten: number }
  | { status: "error"; message: string };

export async function persistWasteClassCounts(
  supabase: SupabaseClient,
  log: Logger,
  args: { binId: string; deviceId: string; payload: Record<string, unknown>; recordedAt: string },
): Promise<WasteClassPersistResult> {
  try {
    const snapshot = extractWasteClassSnapshot(
      args.payload,
      localDateKey(args.recordedAt, fallbackOffsetMinutes()),
    );
    if (!snapshot) return { status: "skipped", reason: "no-data" };

    if (Date.now() < rpcMissingUntil) return { status: "skipped", reason: "rpc-unavailable" };

    const { data, error } = await supabase.rpc(RPC_NAME, {
      p_bin_id: args.binId,
      p_count_date: snapshot.date,
      p_counts: snapshot.counts,
    });

    if (error) {
      if (isMissingRpc(error)) {
        rpcMissingUntil = Date.now() + RPC_MISSING_BACKOFF_MS;
        log.warn(
          { deviceId: args.deviceId, code: error.code },
          "Waste-class RPC not available - apply migration 019_waste_class_counts.sql. Pausing waste-class writes for 10 min; telemetry unaffected.",
        );
        return { status: "skipped", reason: "rpc-unavailable" };
      }
      log.error({ deviceId: args.deviceId, code: error.code, err: error.message }, "Waste-class upsert failed");
      return { status: "error", message: error.message };
    }

    const rowsWritten = typeof data === "number" ? data : 0;
    log.debug(
      { deviceId: args.deviceId, date: snapshot.date, classes: Object.keys(snapshot.counts).length, rowsWritten },
      "Waste-class counts stored",
    );
    return { status: "ok", snapshot, rowsWritten };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    log.error({ deviceId: args.deviceId, err: message }, "Waste-class persistence crashed (ignored)");
    return { status: "error", message };
  }
}

/** Test hook: clear the missing-RPC backoff. */
export function resetWasteClassSinkState(): void {
  rpcMissingUntil = 0;
}
