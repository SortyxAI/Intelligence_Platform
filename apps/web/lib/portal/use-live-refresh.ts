"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";

/** Supabase Realtime `in` filters accept at most 100 values. */
const CHUNK = 100;

type Watch = { table: "bins" | "bin_compartments" | "telemetry_events" | "alerts" | "activity_log"; column: "id" | "bin_id" };

const DEFAULT_WATCH: Watch[] = [
  { table: "bins", column: "id" },
  { table: "bin_compartments", column: "bin_id" },
  { table: "telemetry_events", column: "bin_id" },
  { table: "alerts", column: "bin_id" },
];

/**
 * Subscribes to realtime changes for ONLY the given bins and calls `onChange`
 * (default: router.refresh(), which re-runs the scoped server query) — debounced so
 * a burst of telemetry produces one refresh.
 *
 * The filters are applied server-side by Supabase Realtime, so other customers'
 * events are never delivered to this browser.
 */
export function useLiveRefresh(
  binIds: string[],
  opts: { onChange?: () => void; watch?: Watch[]; debounceMs?: number } = {}
) {
  const router = useRouter();
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  const onChangeRef = useRef(opts.onChange);
  onChangeRef.current = opts.onChange;

  const key = binIds.slice().sort().join(",");
  const watchKey = (opts.watch ?? DEFAULT_WATCH).map((w) => `${w.table}:${w.column}`).join("|");
  const debounceMs = opts.debounceMs ?? 800;

  useEffect(() => {
    setUpdatedAt(new Date());
    if (!key) return;
    const ids = key.split(",");
    const watch = opts.watch ?? DEFAULT_WATCH;
    const supabase = createClient();
    let timer: ReturnType<typeof setTimeout> | null = null;

    const fire = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        setUpdatedAt(new Date());
        if (onChangeRef.current) onChangeRef.current();
        else router.refresh();
      }, debounceMs);
    };

    const channel = supabase.channel(`portal-live-${Math.random().toString(36).slice(2)}`);
    for (let i = 0; i < ids.length; i += CHUNK) {
      const filter = `in.(${ids.slice(i, i + CHUNK).join(",")})`;
      for (const w of watch) {
        channel.on(
          "postgres_changes",
          { event: "*", schema: "public", table: w.table, filter: `${w.column}=${filter}` },
          fire
        );
      }
    }
    channel.subscribe();

    return () => {
      if (timer) clearTimeout(timer);
      supabase.removeChannel(channel);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, watchKey, debounceMs, router]);

  return { updatedAt };
}
