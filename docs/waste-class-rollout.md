# Waste Class — rollout guide

A **waste class** is the granular material class of each sorted item (PLASTIC, METAL, GLASS,
PAPER, CARDBOARD, FOOD-WASTE, TEXTILES, E-WASTE, CHEMICAL-WASTE, HYGIENE-WASTE, INERT-WASTE,
MIXED-WASTE, LIQUID-WASTE, GARDEN-WASTE). It sits one level **below** the compartment category,
which is unchanged. Classes are counted per bin per day.

## End-to-end flow

```
Cloud Run classifier  ──►  Edge kiosk (3-bin-updated)  ──►  MQTT broker  ──►  mqtt-bridge  ──►  Supabase  ──►  Web dashboard / reports
/api/three-mgrn-classify   counts at LID_CLOSING into a      telemetry doc +    RPC upsert          bin_waste_     bin detail panel,
returns  waste_class       local dated JSON file; shows      wasteClass,        (idempotent,        class_daily    CSV / PDF report
(null if not recognised)   counts on the kiosk panel         wasteClassDate,    monotonic)
                                                             wasteClassCounts
```

| Component | Repo / path | Change |
|---|---|---|
| Database | `supabase/migrations/019_waste_class_counts.sql` | New `waste_classes`, `bin_waste_class_daily`, RPC `upsert_bin_waste_class_counts`, view `bin_waste_class_daily_report` |
| Shared contract | `packages/shared/src/waste-class.ts` | Class list, normalisation, lenient payload extractor |
| MQTT bridge | `services/mqtt-bridge/src/waste-class-sink.ts` | Stores the counts; never blocks telemetry |
| Web | `apps/web/components/bins/bin-waste-class-panel.tsx`, `lib/reports/*` | Bin detail panel; report section (JSON/CSV/PDF) |
| Classifier | `sortyx-tv-app/backend/classify.py` | Extra `WASTE_CLASS:` line in the three-mgrn prompt; `waste_class` in the response |
| Edge kiosk | `3-bin-updated/backend/app/services/waste_class_service.py` (+ sorting, MQTT, API, frontend) | Local dated file, MQTT fields, kiosk display |

## Telemetry contract (additive)

```json
{
  "deviceId": "SRTX-ENOVA-001",
  "timestamp": "2026-12-13T09:41:07Z",
  "compartments": [ ...unchanged... ],
  "cameraStatus": "ok", "sensorHealth": "ok", "internetStatus": "online",
  "wasteClass": "PLASTIC",
  "wasteClassDate": "2026-12-13",
  "wasteClassCounts": { "PLASTIC": 12, "GLASS": 3, "NONE": 1 }
}
```

- `wasteClassCounts` are **cumulative for the device's IST day**, read from the local file, so
  every message is a full snapshot. Duplicates (QoS 1) and late outbox messages are harmless:
  the database only ever raises a count (`GREATEST`).
- `NONE` = the classifier response had no class (older classifier, or unparsable output).
- Older devices omit the three fields. Older bridges ignore them.

## Prerequisites

1. **Back up**, or confirm point-in-time recovery is on, for the Supabase project the bridge
   writes to (the Intelligence Platform project, not the kiosk's own project).
2. PostgreSQL 15+ for the reporting view. All current Supabase projects run 15+; on older
   versions the migration skips only the view, with a NOTICE.
3. Deploy rights for: the Supabase project, the mqtt-bridge (GCP), the web app (Vercel), the
   Cloud Run classifier, and SSH access to each kiosk.

## Deployment order

Every step is backward compatible with the steps not yet done, so the rollout can stop at any
point without breaking telemetry.

### 1. Database migration

```bash
cd Intelligence_Platform
npx supabase db push            # applies 019_waste_class_counts.sql
# or: Supabase Dashboard → SQL Editor → paste supabase/migrations/019_waste_class_counts.sql → Run
```

The migration is purely additive: it creates new objects only and does not alter any existing
table, column, policy or function. It is idempotent, so it is safe to re-run.

Verify:

```sql
select count(*) from public.waste_classes;                     -- 15 (14 classes + NONE)
select proname from pg_proc where proname = 'upsert_bin_waste_class_counts';
select tablename from pg_publication_tables
 where pubname = 'supabase_realtime' and tablename = 'bin_waste_class_daily';
```

### 2. MQTT bridge

```bash
cd Intelligence_Platform/services/mqtt-bridge
npm run build                     # typecheck + bundle
./deploy_gcp.ps1                  # existing deployment script
```

- Before the edge rollout, nothing changes: payloads carry no waste-class block.
- If the bridge is deployed **before** step 1, it logs one warning
  (`Waste-class RPC not available - apply migration 019…`), pauses waste-class writes for
  10 minutes and keeps processing telemetry normally.
- Optional env: `WASTE_CLASS_TZ_OFFSET_MINUTES` (default `330`, IST) is used only if a device
  sends counts without `wasteClassDate`.

### 3. Web app

Deploy as usual (Vercel). The bin detail page gains a **Waste Classes** panel
(Today / 7 days / 30 days, live), and reports gain a **Waste Classes** section. Without the
migration, the panel shows "not available" and the report omits the section.

### 4. Classifier (Cloud Run)

```bash
cd sortyx-tv-app
./deploy-classify.ps1             # existing deployment script
```

Only `/api/three-mgrn-classify` changes. The response gains `waste_class`; every existing field
and the bin decision are unchanged. The model writes one extra short line (about 5 output
tokens), well inside the existing `max_output_tokens=96` and 10 s timeout. Latency impact
should be negligible, but measure p50/p95 response time before and after on the Cloud Run
dashboard.

Tests: `pytest backend/tests -q` (Vertex AI is stubbed).

### 5. Edge kiosks

```bash
cd 3-bin-updated && git pull
# backend/.env (optional; these are the defaults)
WASTE_CLASS_ENABLED=true
WASTE_CLASS_DATA_DIR=./data/waste_classes
WASTE_CLASS_RETENTION_DAYS=90
cd frontend && npm run build:rpi
sudo systemctl restart sortyx-backend sortyx-frontend
```

Verify on the kiosk:

```bash
curl -s localhost:8000/api/waste-classes/today          # {"enabled": true, "date": ..., "counts": {...}}
ls backend/data/waste_classes/                          # waste_classes_<DEVICE>_<YYYY-MM-DD>.json
journalctl -u sortyx-backend | grep -E "Waste class recorded|classes .* item"
```

Then sort one item and check, in Supabase:

```sql
select count_date, waste_class, item_count, updated_at
from public.bin_waste_class_daily d join public.bins b on b.id = d.bin_id
where b.device_id = '<DEVICE_ID>' order by updated_at desc;
```

Kiosks work against both classifier versions: with the old one, every item counts as `NONE`.

## Operating notes

- **Local file is the day's key storage**: `backend/data/waste_classes/` (git-ignored). It is
  written atomically (temp file + fsync + rename) at the closing end of each cycle and reloaded on
  restart. After midnight (IST) a new file starts, and the previous day's final counts are sent
  once more. Files older than `WASTE_CLASS_RETENTION_DAYS` are pruned. A corrupt file is renamed
  `*.corrupt-<timestamp>` and the day restarts from 0. The cloud keeps its higher counts, so
  no history is lost there.
- **Speed**: recording is in memory (about 30 µs). The file write runs in a worker thread
  after the lid has closed. Neither touches classification or lid opening.
- **Adding a class**: add it to `WASTE_CLASSES` and the prompt in `classify.py`, then optionally
  insert a label:
  `insert into waste_classes (code, label, sort_order) values ('WOOD-WASTE','Wood Waste',150);`
  Without the insert, the class is auto-registered the first time a bin reports it
  (`auto_registered = true`). The edge and the bridge need no change.
- **Switch off on a kiosk**: `WASTE_CLASS_ENABLED=false`. Telemetry then matches the
  pre-feature payload exactly.

## Portal: dashboard, bin detail and reports

- **Waste Classes panel** (`components/waste-classes/waste-class-panel.tsx`) is shared by the
  main dashboard (all bins, below the Live Map) and the bin detail page (one bin). Periods:
  Today, 7, 30, 90 days and Custom (from/to, up to 366 days; IST dates). Ranges over 92 days
  chart per month. Data is read under RLS, so admins see their organisation and customers
  their own bins.
- **Reports → Bins filter**: multi-select under Period; empty = all bins. Sent as
  `bin_ids=<uuid,uuid>` to `/api/reports/export`, which rejects any bin outside the caller's
  scope (404) or outside the chosen customer (400). The PDF/CSV list the selected bins.
- **PDF → Individual Bin Metrics**: each bin card now has its waste-class table (items and
  share per class); bins without items say so. Omitted if migration 019 is not applied.

No database changes beyond migration 019.

## Rollback

| Layer | Action |
|---|---|
| Edge | `WASTE_CLASS_ENABLED=false` + restart, or redeploy the previous build |
| Classifier | redeploy the previous revision (edge then counts `NONE`) |
| Web / bridge | redeploy the previous build |
| Database | run `supabase/rollbacks/019_waste_class_counts_down.sql` manually. It drops the waste-class history, so export first. It is kept outside `migrations/` so `db push` never runs it |

## Verification performed

- Migration applied twice, then rolled back twice and re-applied, on PostgreSQL 14 (view
  skipped) and PostgreSQL 15 (view created), on a Supabase-like schema built from migrations
  001–018 with seed data. A schema diff confirmed that no existing object changed, and the
  rollback restored the original schema.
- RPC: duplicates write 0 rows, older snapshots never lower a count, invalid keys and values
  are skipped, unknown classes are auto-registered, and the `authenticated` role cannot execute
  the RPC or write to the table.
- RLS: admins see only their organisation, customers only their own bins, including through
  the view.
- Bridge: `npx tsx services/mqtt-bridge/scripts/validate-waste-class.ts` (fake client; set
  `WC_PSQL` and `WC_BIN_ID` to also run against a scratch Postgres).
- Shared contract: `npx tsx packages/shared/scripts/validate-waste-class.ts`.
