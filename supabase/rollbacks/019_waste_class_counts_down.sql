-- ROLLBACK for supabase/migrations/019_waste_class_counts.sql
--
-- Kept OUTSIDE supabase/migrations on purpose: `supabase db push` applies every file in
-- that folder. Run this manually (SQL Editor / psql) only if the feature must be removed.
--
-- WARNING: drops all stored waste-class history (bin_waste_class_daily) and the class
-- catalog. Export first if the data matters:
--   COPY (SELECT * FROM public.bin_waste_class_daily) TO STDOUT WITH CSV HEADER;
--
-- Nothing else is touched: no existing table, column, policy or function depended on 019.
-- Safe to re-run. Deploy the previous MQTT bridge/web builds first, or leave them: the
-- bridge logs a warning and carries on when the RPC is missing.

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'bin_waste_class_daily'
  ) THEN
    ALTER PUBLICATION supabase_realtime DROP TABLE public.bin_waste_class_daily;
  END IF;
END
$$;

DROP VIEW IF EXISTS public.bin_waste_class_daily_report;
DROP FUNCTION IF EXISTS public.upsert_bin_waste_class_counts(UUID, DATE, JSONB);
DROP TABLE IF EXISTS public.bin_waste_class_daily;
DROP TABLE IF EXISTS public.waste_classes;
