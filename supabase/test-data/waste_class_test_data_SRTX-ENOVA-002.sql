-- =====================================================================================
-- TEST DATA - Waste classes for bin SRTX-ENOVA-002
-- =====================================================================================
-- Purpose: realistic daily waste-class counts for building/verifying the dashboard
-- (bin detail "Waste Classes" panel: Today / 7 days / 30 days) and the reports
-- (CSV sections 7-8, PDF "Waste Classes"). Uses a different class mix from
-- SRTX-ENOVA-001 so multi-bin and per-bin report sections can be compared.
--
-- NOT A MIGRATION. Kept outside supabase/migrations on purpose: `supabase db push`
-- applies every file there, which would put fake counts into production.
-- Run manually against a dev/test project: Supabase Dashboard -> SQL Editor -> Run
--   or: psql "$DATABASE_URL" -f supabase/test-data/waste_class_test_data_SRTX-ENOVA-002.sql
--
-- Requires migration 019_waste_class_counts.sql and a bins row with device_id
-- 'SRTX-ENOVA-002'.
--
-- What it inserts:
--   - the last 90 days up to today (IST), so the 7-day, 30-day and monthly views all fill
--   - 6 classes: PLASTIC, METAL, PAPER, TEXTILES, CHEMICAL-WASTE, LIQUID-WASTE
--   - random counts with a realistic mix (plastic most common, chemical waste rare),
--     busier weekdays, a slow upward trend and some days where a class saw no items
--   - repeatable: setseed() makes every run produce the same numbers
--
-- Re-runnable. Existing counts are only ever raised (GREATEST), matching how
-- the bridge writes, so real device counts for a day are never lowered.
-- Cleanup script: see the bottom of this file.
-- =====================================================================================

DO $$
DECLARE
  v_device   CONSTANT TEXT := 'SRTX-ENOVA-002';
  v_days     CONSTANT INT  := 90;
  v_bin_id   UUID;
  v_org_id   UUID;
  v_today    DATE := (NOW() AT TIME ZONE 'Asia/Kolkata')::DATE;   -- kiosks count per IST day
  v_rows     INT;
BEGIN
  SELECT id, organization_id INTO v_bin_id, v_org_id
  FROM public.bins WHERE device_id = v_device;

  IF v_bin_id IS NULL THEN
    RAISE EXCEPTION 'Bin % not found in public.bins - register it first.', v_device;
  END IF;

  IF to_regclass('public.bin_waste_class_daily') IS NULL THEN
    RAISE EXCEPTION 'Table bin_waste_class_daily missing - apply migration 019_waste_class_counts.sql first.';
  END IF;

  PERFORM setseed(0.5151);   -- repeatable "random" data (different from ENOVA-001)

  WITH classes(code, avg_per_day, zero_chance) AS (
    VALUES
      ('PLASTIC',        15.0, 0.00),
      ('PAPER',           9.0, 0.03),
      ('METAL',           6.0, 0.08),
      ('LIQUID-WASTE',    3.0, 0.20),
      ('TEXTILES',        2.0, 0.40),
      ('CHEMICAL-WASTE',  0.7, 0.70)
  ),
  days AS (
    SELECT
      d::DATE AS day,
      -- weekends ~40% quieter
      CASE WHEN EXTRACT(ISODOW FROM d) IN (6, 7) THEN 0.6 ELSE 1.0 END
      -- gentle growth over the period (0.8x -> 1.2x)
      * (0.8 + 0.4 * (1.0 - (v_today - d::DATE)::NUMERIC / v_days)) AS factor
    FROM generate_series(v_today - (v_days - 1), v_today, INTERVAL '1 day') AS d
  ),
  generated AS (
    SELECT
      dy.day,
      c.code,
      CASE
        WHEN random() < c.zero_chance THEN 0
        -- today is only partly over: scale to the share of the IST day elapsed
        ELSE GREATEST(0, ROUND(
               c.avg_per_day * dy.factor * (0.6 + random() * 0.8)
               * CASE WHEN dy.day = v_today
                      THEN EXTRACT(EPOCH FROM (NOW() AT TIME ZONE 'Asia/Kolkata')::TIME) / 86400.0
                      ELSE 1 END
             ))::INT
      END AS cnt
    FROM days dy CROSS JOIN classes c
  )
  INSERT INTO public.bin_waste_class_daily AS t
    (bin_id, organization_id, count_date, waste_class, item_count)
  SELECT v_bin_id, v_org_id, g.day, g.code, g.cnt
  FROM generated g
  WHERE g.cnt > 0
  ON CONFLICT (bin_id, count_date, waste_class) DO UPDATE
    SET item_count = GREATEST(t.item_count, EXCLUDED.item_count),
        updated_at = NOW();

  GET DIAGNOSTICS v_rows = ROW_COUNT;
  RAISE NOTICE 'Waste-class test data: % row(s) written for % (% days up to %).',
    v_rows, v_device, v_days, v_today;
END
$$;

-- Quick look at what was loaded --------------------------------------------------------
SELECT d.waste_class,
       SUM(d.item_count)                                                    AS items_90d,
       SUM(d.item_count) FILTER (WHERE d.count_date > (NOW() AT TIME ZONE 'Asia/Kolkata')::DATE - 30) AS items_30d,
       SUM(d.item_count) FILTER (WHERE d.count_date = (NOW() AT TIME ZONE 'Asia/Kolkata')::DATE)       AS items_today
FROM public.bin_waste_class_daily d
JOIN public.bins b ON b.id = d.bin_id
WHERE b.device_id = 'SRTX-ENOVA-002'
GROUP BY d.waste_class
ORDER BY items_90d DESC;

-- =====================================================================================
-- CLEANUP (run separately when done testing)
-- Removes ALL waste-class rows for this bin in the last 90 days, including any real
-- counts the device reported in that window.
-- =====================================================================================
-- DELETE FROM public.bin_waste_class_daily d
-- USING public.bins b
-- WHERE b.id = d.bin_id
--   AND b.device_id = 'SRTX-ENOVA-002'
--   AND d.count_date > (NOW() AT TIME ZONE 'Asia/Kolkata')::DATE - 90;
