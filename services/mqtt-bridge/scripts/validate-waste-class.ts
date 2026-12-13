// Validation for the bridge's waste-class write path.
//
//   npx tsx services/mqtt-bridge/scripts/validate-waste-class.ts
//       unit checks with a fake Supabase client (no network)
//
//   WC_PSQL="psql -h <host> -p <port> -U postgres -d <db>" WC_BIN_ID=<uuid> \
//     npx tsx services/mqtt-bridge/scripts/validate-waste-class.ts
//       additionally runs the RPC for real against a Postgres that has migration 019
//       (use a scratch database, never production).
import { execFileSync } from "node:child_process";
import type { SupabaseClient } from "@supabase/supabase-js";
import { persistWasteClassCounts, resetWasteClassSinkState } from "../src/waste-class-sink.js";

let failures = 0;
function eq(name: string, actual: unknown, expected: unknown) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) {
    console.error(`FAIL ${name}: got ${a}, expected ${e}`);
    failures++;
  } else console.log(`PASS ${name}`);
}

const logs: string[] = [];
const log = {
  info: (_o: object, m?: string) => logs.push(`info:${m}`),
  warn: (_o: object, m?: string) => logs.push(`warn:${m}`),
  error: (_o: object, m?: string) => logs.push(`error:${m}`),
  debug: (_o: object, m?: string) => logs.push(`debug:${m}`),
};

type RpcResult = { data: unknown; error: { code?: string; message: string } | null };
function fakeClient(handler: (fn: string, args: Record<string, unknown>) => RpcResult | Promise<RpcResult>) {
  const calls: { fn: string; args: Record<string, unknown> }[] = [];
  const client = {
    rpc: async (fn: string, args: Record<string, unknown>) => {
      calls.push({ fn, args });
      return handler(fn, args);
    },
  } as unknown as SupabaseClient;
  return { client, calls };
}

const base = { binId: "bin-1", deviceId: "SRTX-1", recordedAt: "2026-12-13T10:00:00Z" };

async function main() {
  // 1. Old firmware payload -> no RPC call at all.
  {
    const { client, calls } = fakeClient(() => ({ data: 0, error: null }));
    const r = await persistWasteClassCounts(client, log, { ...base, payload: { deviceId: "SRTX-1", compartments: [] } });
    eq("legacy payload skipped", r.status, "skipped");
    eq("legacy payload makes no RPC call", calls.length, 0);
  }

  // 2. Enhanced payload -> one RPC with sanitised args.
  {
    const { client, calls } = fakeClient(() => ({ data: 2, error: null }));
    const r = await persistWasteClassCounts(client, log, {
      ...base,
      payload: { wasteClass: "plastic", wasteClassDate: "2026-12-13", wasteClassCounts: { PLASTIC: 3, "food waste": 1, BAD: -2 } },
    });
    eq("enhanced payload ok", r.status, "ok");
    eq("rpc name", calls[0]?.fn, "upsert_bin_waste_class_counts");
    eq("rpc args", calls[0]?.args, { p_bin_id: "bin-1", p_count_date: "2026-12-13", p_counts: { PLASTIC: 3, "FOOD-WASTE": 1 } });
  }

  // 3. Missing date -> IST date of recordedAt (18:45Z = 00:15 IST next day).
  {
    const { client, calls } = fakeClient(() => ({ data: 1, error: null }));
    await persistWasteClassCounts(client, log, {
      ...base,
      recordedAt: "2026-12-13T18:45:00Z",
      payload: { wasteClassCounts: { GLASS: 1 } },
    });
    eq("fallback date is device-local (IST)", calls[0]?.args.p_count_date, "2026-12-14");
  }

  // 4. Migration not applied -> one warning, then backoff (no further calls), never throws.
  {
    resetWasteClassSinkState();
    logs.length = 0;
    const { client, calls } = fakeClient(() => ({
      data: null,
      error: { code: "PGRST202", message: "Could not find the function public.upsert_bin_waste_class_counts" },
    }));
    const payload = { wasteClassCounts: { PLASTIC: 1 } };
    const r1 = await persistWasteClassCounts(client, log, { ...base, payload });
    const r2 = await persistWasteClassCounts(client, log, { ...base, payload });
    eq("missing RPC -> skipped", [r1.status, r2.status], ["skipped", "skipped"]);
    eq("missing RPC -> only one call during backoff", calls.length, 1);
    eq("missing RPC -> exactly one warning", logs.filter((l) => l.startsWith("warn:")).length, 1);
    resetWasteClassSinkState();
  }

  // 5. Other DB error -> reported, not thrown, no backoff.
  {
    const { client, calls } = fakeClient(() => ({ data: null, error: { code: "57014", message: "statement timeout" } }));
    const payload = { wasteClassCounts: { PLASTIC: 1 } };
    const r1 = await persistWasteClassCounts(client, log, { ...base, payload });
    await persistWasteClassCounts(client, log, { ...base, payload });
    eq("db error -> status error", r1.status, "error");
    eq("db error -> retried next message", calls.length, 2);
  }

  // 6. Client throws (network) -> swallowed.
  {
    const { client } = fakeClient(() => {
      throw new Error("fetch failed");
    });
    const r = await persistWasteClassCounts(client, log, { ...base, payload: { wasteClassCounts: { PLASTIC: 1 } } });
    eq("thrown client error swallowed", r.status, "error");
  }

  // 7. Optional: real RPC against a scratch Postgres with migration 019.
  const psql = process.env.WC_PSQL;
  const binId = process.env.WC_BIN_ID;
  if (psql && binId) {
    const [cmd, ...args] = psql.split(/\s+/);
    const run = (sql: string) =>
      execFileSync(cmd, [...args, "-v", "ON_ERROR_STOP=1", "-tA", "-f", "-"], { input: sql }).toString().trim();
    const q = (v: string) => `'${v.replace(/'/g, "''")}'`;
    const { client } = fakeClient((_fn, a) => {
      try {
        const out = run(
          `select upsert_bin_waste_class_counts(${q(String(a.p_bin_id))}::uuid, ${q(String(a.p_count_date))}::date, ${q(JSON.stringify(a.p_counts))}::jsonb);`,
        );
        return { data: Number(out), error: null };
      } catch (e) {
        return { data: null, error: { code: "XX000", message: String(e) } };
      }
    });
    const day = "2031-01-01";
    run(`delete from bin_waste_class_daily where bin_id = ${q(binId)} and count_date = ${q(day)};`);
    const send = (counts: Record<string, number>) =>
      persistWasteClassCounts(client, log, {
        ...base,
        binId,
        payload: { wasteClass: "PLASTIC", wasteClassDate: day, wasteClassCounts: counts },
      });
    const a = await send({ PLASTIC: 1, NONE: 1 });
    const b = await send({ PLASTIC: 1, NONE: 1 }); // duplicate delivery
    const c = await send({ PLASTIC: 3, NONE: 1, GLASS: 2 }); // later cycle
    const d = await send({ PLASTIC: 2 }); // stale outbox message arriving late
    eq("db: rows written per message", [a, b, c, d].map((r) => (r.status === "ok" ? r.rowsWritten : -1)), [2, 0, 2, 0]);
    const rows = run(
      `select string_agg(waste_class || '=' || item_count, ',' order by waste_class) from bin_waste_class_daily where bin_id = ${q(binId)} and count_date = ${q(day)};`,
    );
    eq("db: final counts", rows, "GLASS=2,NONE=1,PLASTIC=3");
    run(`delete from bin_waste_class_daily where bin_id = ${q(binId)} and count_date = ${q(day)};`);
  } else {
    console.log("SKIP db checks (set WC_PSQL and WC_BIN_ID to run against a scratch Postgres)");
  }

  if (failures > 0) {
    console.error(`\n${failures} check(s) failed`);
    process.exit(1);
  }
  console.log("\nAll bridge waste-class checks passed");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
