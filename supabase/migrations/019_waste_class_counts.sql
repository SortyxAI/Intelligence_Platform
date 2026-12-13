-- Sortyx Intelligence Platform - Waste Class daily counts (per bin, per day, per class)
--
-- Adds a granular "waste class" level BELOW the existing compartment category.
-- Compartments (bin_compartments / telemetry compartments) are untouched: a waste class
-- is bin-wide and independent of which compartment the item went into.
--
--   waste_classes            catalog of known classes (PLASTIC, METAL, ... , NONE).
--                            New classes are added with a plain INSERT, or are
--                            auto-registered the first time a device reports them.
--   bin_waste_class_daily    one row per (bin, local day, class) holding the item count.
--                            Long/normalised layout: adding a class never needs a schema
--                            change and never touches existing bins or rows.
--
-- Write path: the MQTT bridge calls upsert_bin_waste_class_counts() with the CUMULATIVE
-- counts for the day reported by the device (the device's local dated file is the source
-- of truth). Upserts use GREATEST(), so the call is idempotent: duplicate (QoS1) or
-- out-of-order (offline outbox) messages can never inflate or roll back a count.
--
-- Safety: purely additive (new tables, new function, new view). No existing table,
-- column, policy or function is altered. Idempotent: safe to re-run.
-- Rollback: supabase/rollbacks/019_waste_class_counts_down.sql

-- ---------------------------------------------------------------------------------------
-- 1. Catalog of waste classes
-- ---------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.waste_classes (
  code TEXT PRIMARY KEY
    CHECK (code ~ '^[A-Z][A-Z0-9-]{0,39}$'),
  label TEXT NOT NULL,
  description TEXT,
  sort_order INT NOT NULL DEFAULT 1000,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  -- TRUE when the class was first seen in device telemetry rather than seeded/added by an admin.
  auto_registered BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DROP TRIGGER IF EXISTS waste_classes_updated_at ON public.waste_classes;
CREATE TRIGGER waste_classes_updated_at
  BEFORE UPDATE ON public.waste_classes
  FOR EACH ROW EXECUTE FUNCTION update_updated_at();

-- Seed. ON CONFLICT keeps any admin edits (labels, ordering) on re-run.
INSERT INTO public.waste_classes (code, label, description, sort_order) VALUES
  ('PLASTIC',        'Plastic',        'Plastic bottles, containers, films and rigid plastics', 10),
  ('METAL',          'Metal',          'Cans, tins, foil and metal scrap',                      20),
  ('GLASS',          'Glass',          'Glass bottles and jars',                                30),
  ('PAPER',          'Paper',          'Paper, newspaper and magazines',                        40),
  ('CARDBOARD',      'Cardboard',      'Cardboard boxes and cartons',                           50),
  ('FOOD-WASTE',     'Food Waste',     'Food and kitchen organic waste',                        60),
  ('TEXTILES',       'Textiles',       'Clothes, fabric and cloth',                             70),
  ('E-WASTE',        'E-Waste',        'Electronics, cables, chargers and devices',             80),
  ('CHEMICAL-WASTE', 'Chemical Waste', 'Chemicals, paints, solvents and batteries',             90),
  ('HYGIENE-WASTE',  'Hygiene Waste',  'Diapers, sanitary items, tissues and masks',           100),
  ('INERT-WASTE',    'Inert Waste',    'Ceramics, stones, construction debris',                110),
  ('MIXED-WASTE',    'Mixed Waste',    'Composite or inseparable mixed materials',             120),
  ('LIQUID-WASTE',   'Liquid Waste',   'Liquids and containers with liquid',                   130),
  ('GARDEN-WASTE',   'Garden Waste',   'Leaves, grass, branches and yard waste',               140),
  ('NONE',           'Unclassified',   'The AI response carried no waste class (older classifier or unparsable output)', 9999)
ON CONFLICT (code) DO NOTHING;

ALTER TABLE public.waste_classes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS waste_classes_select ON public.waste_classes;
CREATE POLICY waste_classes_select ON public.waste_classes
  FOR SELECT USING (auth.uid() IS NOT NULL);

DROP POLICY IF EXISTS waste_classes_admin ON public.waste_classes;
CREATE POLICY waste_classes_admin ON public.waste_classes
  FOR ALL
  USING (public.get_user_role() = 'admin')
  WITH CHECK (public.get_user_role() = 'admin');

-- ---------------------------------------------------------------------------------------
-- 2. Daily counts per bin per class
-- ---------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.bin_waste_class_daily (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  bin_id UUID NOT NULL REFERENCES public.bins(id) ON DELETE CASCADE,
  -- Denormalised (as in telemetry_events / waste_records) for RLS and org-wide reporting.
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  -- The device's local calendar day the counts belong to (IST for current kiosks).
  count_date DATE NOT NULL,
  waste_class TEXT NOT NULL REFERENCES public.waste_classes(code) ON UPDATE CASCADE,
  item_count INT NOT NULL DEFAULT 0 CHECK (item_count >= 0),
  first_reported_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT bin_waste_class_daily_unique UNIQUE (bin_id, count_date, waste_class)
);

-- The unique constraint already indexes (bin_id, count_date, waste_class) for per-bin
-- history. These two serve org-wide date-range reports and per-class trend queries.
CREATE INDEX IF NOT EXISTS idx_bwcd_org_date
  ON public.bin_waste_class_daily (organization_id, count_date DESC);
CREATE INDEX IF NOT EXISTS idx_bwcd_class_date
  ON public.bin_waste_class_daily (waste_class, count_date DESC);

ALTER TABLE public.bin_waste_class_daily ENABLE ROW LEVEL SECURITY;

-- Same scoping rules as telemetry/waste records (see 018_customer_scope_rls.sql):
-- admins see their organisation, customers only bins assigned to them.
-- No INSERT/UPDATE/DELETE policies: writes go through the service role (MQTT bridge).
DROP POLICY IF EXISTS bin_waste_class_daily_select ON public.bin_waste_class_daily;
CREATE POLICY bin_waste_class_daily_select ON public.bin_waste_class_daily FOR SELECT USING (
  (public.get_user_role() = 'admin' AND organization_id = public.get_user_org_id())
  OR (
    public.get_user_role() = 'customer'
    AND EXISTS (
      SELECT 1 FROM public.bins b
      WHERE b.id = bin_waste_class_daily.bin_id
        AND b.customer_id IS NOT NULL
        AND b.customer_id = public.get_user_customer_id()
    )
  )
);

-- Table privileges. Supabase's default privileges normally grant these already; stating
-- them keeps the migration correct on projects whose defaults were changed. Row access is
-- still decided by the RLS policies above (authenticated: read-only, scoped).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    GRANT SELECT ON public.waste_classes, public.bin_waste_class_daily TO authenticated;
    -- Admin catalog management (INSERT/UPDATE) is gated by waste_classes_admin.
    GRANT INSERT, UPDATE ON public.waste_classes TO authenticated;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    GRANT ALL ON public.waste_classes, public.bin_waste_class_daily TO service_role;
  END IF;
END
$$;

-- Live dashboard updates (guarded: ADD TABLE is not idempotent on its own).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime')
     AND NOT EXISTS (
       SELECT 1 FROM pg_publication_tables
       WHERE pubname = 'supabase_realtime'
         AND schemaname = 'public'
         AND tablename = 'bin_waste_class_daily'
     ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.bin_waste_class_daily;
  END IF;
END
$$;

-- ---------------------------------------------------------------------------------------
-- 3. Write path used by the MQTT bridge
-- ---------------------------------------------------------------------------------------
-- p_counts: {"PLASTIC": 12, "METAL": 3, "NONE": 1}  (cumulative counts for p_count_date)
-- Invalid keys/values are skipped (never raise), unknown well-formed classes are
-- auto-registered, and existing counts only ever move up (GREATEST).
-- Returns the number of class rows written.
CREATE OR REPLACE FUNCTION public.upsert_bin_waste_class_counts(
  p_bin_id UUID,
  p_count_date DATE,
  p_counts JSONB
) RETURNS INT
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_org_id UUID;
  v_codes TEXT[];
  v_counts INT[];
  v_written INT := 0;
BEGIN
  IF p_bin_id IS NULL OR p_count_date IS NULL
     OR p_counts IS NULL OR jsonb_typeof(p_counts) <> 'object' THEN
    RETURN 0;
  END IF;

  SELECT organization_id INTO v_org_id FROM public.bins WHERE id = p_bin_id;
  IF v_org_id IS NULL THEN
    RETURN 0;
  END IF;

  -- Sanitise once: upper-case codes, keep well-formed codes with numeric counts in range.
  SELECT array_agg(code ORDER BY code), array_agg(cnt ORDER BY code)
    INTO v_codes, v_counts
  FROM (
    SELECT upper(btrim(e.key)) AS code,
           MAX(floor((e.value #>> '{}')::NUMERIC))::INT AS cnt
    FROM jsonb_each(p_counts) AS e
    WHERE jsonb_typeof(e.value) = 'number'
      AND upper(btrim(e.key)) ~ '^[A-Z][A-Z0-9-]{0,39}$'
      AND (e.value #>> '{}')::NUMERIC BETWEEN 0 AND 1000000
    GROUP BY upper(btrim(e.key))
  ) s;

  IF v_codes IS NULL THEN
    RETURN 0;
  END IF;

  -- Auto-register classes the catalog does not know yet (future classes from the AI).
  INSERT INTO public.waste_classes (code, label, auto_registered)
  SELECT c, initcap(replace(lower(c), '-', ' ')), TRUE
  FROM unnest(v_codes) AS c
  ON CONFLICT (code) DO NOTHING;

  INSERT INTO public.bin_waste_class_daily AS t
    (bin_id, organization_id, count_date, waste_class, item_count)
  SELECT p_bin_id, v_org_id, p_count_date, u.code, u.cnt
  FROM unnest(v_codes, v_counts) AS u(code, cnt)
  ON CONFLICT (bin_id, count_date, waste_class) DO UPDATE
    SET item_count = EXCLUDED.item_count,
        updated_at = NOW()
    WHERE EXCLUDED.item_count > t.item_count;

  GET DIAGNOSTICS v_written = ROW_COUNT;
  RETURN v_written;
END;
$$;

-- Only the service role (MQTT bridge) may write counts.
REVOKE ALL ON FUNCTION public.upsert_bin_waste_class_counts(UUID, DATE, JSONB) FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON FUNCTION public.upsert_bin_waste_class_counts(UUID, DATE, JSONB) FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON FUNCTION public.upsert_bin_waste_class_counts(UUID, DATE, JSONB) FROM authenticated;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    GRANT EXECUTE ON FUNCTION public.upsert_bin_waste_class_counts(UUID, DATE, JSONB) TO service_role;
  END IF;
END
$$;

-- ---------------------------------------------------------------------------------------
-- 4. Reporting view (respects the caller's RLS via security_invoker)
-- ---------------------------------------------------------------------------------------
-- security_invoker needs PostgreSQL 15+ (all current Supabase projects). On older
-- servers the view is skipped rather than created without RLS enforcement.
DO $$
BEGIN
  IF current_setting('server_version_num')::INT >= 150000 THEN
    EXECUTE $v$
      CREATE OR REPLACE VIEW public.bin_waste_class_daily_report
      WITH (security_invoker = true) AS
      SELECT
        d.count_date,
        d.organization_id,
        d.bin_id,
        b.device_id,
        b.customer_id,
        b.location_name,
        d.waste_class,
        wc.label AS waste_class_label,
        wc.sort_order AS waste_class_sort_order,
        d.item_count,
        d.updated_at
      FROM public.bin_waste_class_daily d
      JOIN public.bins b ON b.id = d.bin_id
      JOIN public.waste_classes wc ON wc.code = d.waste_class
    $v$;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
      GRANT SELECT ON public.bin_waste_class_daily_report TO authenticated;
    END IF;
  ELSE
    RAISE NOTICE 'PostgreSQL < 15: skipping bin_waste_class_daily_report view (needs security_invoker).';
  END IF;
END
$$;

COMMENT ON TABLE public.waste_classes IS
  'Catalog of granular waste classes (below compartment category). Add rows to introduce new classes.';
COMMENT ON TABLE public.bin_waste_class_daily IS
  'Items per waste class per bin per device-local day. Written by the MQTT bridge from device cumulative counts.';
COMMENT ON FUNCTION public.upsert_bin_waste_class_counts(UUID, DATE, JSONB) IS
  'Idempotent, monotonic upsert of a device''s cumulative daily waste-class counts.';
