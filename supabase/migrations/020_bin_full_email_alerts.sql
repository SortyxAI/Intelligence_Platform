-- Sortyx Intelligence Platform - "Bin is full" email alerts
--
-- When a bin's fill level first reaches the organisation's alert threshold
-- (default 90%), Postgres calls the web app (pg_net), which emails the customer
-- assigned to the bin through SMTP (Hostinger, alerts@sortyx.com).
--
--  * One email per fill cycle: bins.full_alert_sent_at is set when the email is
--    sent and cleared automatically once the bin drops below
--    (threshold - 20) — i.e. after it has been emptied.
--  * Failed sends retry at most every 15 minutes while the bin stays full.
--  * The trigger never blocks telemetry: any error inside it is swallowed.
--
-- Setup after running this migration (SQL editor, once per project):
--   select vault.create_secret('https://<your-app>.vercel.app/api/notifications/bin-full', 'bin_alert_webhook_url');
--   select vault.create_secret('<same value as ALERT_WEBHOOK_SECRET in Vercel>', 'bin_alert_webhook_secret');
-- Until both secrets exist the trigger does nothing.
--
-- Idempotent: safe to re-run.

CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions;

-- Organisation-level settings ----------------------------------------------------
ALTER TABLE public.organizations
  ADD COLUMN IF NOT EXISTS full_alert_threshold NUMERIC(5,2) NOT NULL DEFAULT 90,
  ADD COLUMN IF NOT EXISTS full_alert_email_enabled BOOLEAN NOT NULL DEFAULT true;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'organizations_full_alert_threshold_range') THEN
    ALTER TABLE public.organizations
      ADD CONSTRAINT organizations_full_alert_threshold_range
      CHECK (full_alert_threshold >= 50 AND full_alert_threshold <= 100);
  END IF;
END $$;

-- Per-bin alert state ---------------------------------------------------------------
ALTER TABLE public.bins
  ADD COLUMN IF NOT EXISTS full_alert_sent_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS full_alert_requested_at TIMESTAMPTZ;

-- Delivery log ----------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.notification_log (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  bin_id UUID REFERENCES public.bins(id) ON DELETE CASCADE,
  channel TEXT NOT NULL DEFAULT 'email',
  kind TEXT NOT NULL,                    -- 'bin_full' | 'test'
  recipients TEXT[] NOT NULL DEFAULT '{}',
  status TEXT NOT NULL,                  -- 'sent' | 'partial' | 'failed' | 'skipped'
  fill_level NUMERIC(5,2),
  error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_notification_log_org ON public.notification_log(organization_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_notification_log_bin ON public.notification_log(bin_id, created_at DESC);

ALTER TABLE public.notification_log ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS notification_log_select ON public.notification_log;
CREATE POLICY notification_log_select ON public.notification_log FOR SELECT USING (
  public.get_user_role() = 'admin' AND organization_id = public.get_user_org_id()
);
-- Writes happen only through the service role (bypasses RLS).

-- Trigger ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.bin_full_email_check()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_threshold NUMERIC := 90;
  v_enabled BOOLEAN := true;
  v_fill NUMERIC := COALESCE(NEW.latest_fill_level, 0);
  v_url TEXT;
  v_secret TEXT;
BEGIN
  SELECT o.full_alert_threshold, o.full_alert_email_enabled
    INTO v_threshold, v_enabled
    FROM public.organizations o
   WHERE o.id = NEW.organization_id;
  v_threshold := COALESCE(v_threshold, 90);
  v_enabled := COALESCE(v_enabled, true);

  -- Re-arm once the bin has been emptied (hysteresis avoids repeat emails
  -- from a sensor hovering around the threshold).
  IF v_fill < v_threshold - 20 THEN
    NEW.full_alert_sent_at := NULL;
    NEW.full_alert_requested_at := NULL;
    RETURN NEW;
  END IF;

  IF NOT v_enabled
     OR NEW.customer_id IS NULL
     OR v_fill < v_threshold
     OR NEW.full_alert_sent_at IS NOT NULL
     OR (NEW.full_alert_requested_at IS NOT NULL AND NEW.full_alert_requested_at > NOW() - INTERVAL '15 minutes')
  THEN
    RETURN NEW;
  END IF;

  BEGIN
    SELECT decrypted_secret INTO v_url FROM vault.decrypted_secrets WHERE name = 'bin_alert_webhook_url' LIMIT 1;
    SELECT decrypted_secret INTO v_secret FROM vault.decrypted_secrets WHERE name = 'bin_alert_webhook_secret' LIMIT 1;

    IF v_url IS NOT NULL AND v_secret IS NOT NULL THEN
      PERFORM net.http_post(
        url := v_url,
        body := jsonb_build_object('bin_id', NEW.id, 'fill_level', v_fill),
        headers := jsonb_build_object(
          'Content-Type', 'application/json',
          'Authorization', 'Bearer ' || v_secret
        ),
        timeout_milliseconds := 15000
      );
      NEW.full_alert_requested_at := NOW();
    END IF;
  EXCEPTION WHEN OTHERS THEN
    -- Never block telemetry ingestion because of a notification problem.
    RAISE WARNING 'bin_full_email_check: %', SQLERRM;
  END;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS bins_full_email_check ON public.bins;
CREATE TRIGGER bins_full_email_check
  BEFORE UPDATE OF latest_fill_level ON public.bins
  FOR EACH ROW EXECUTE FUNCTION public.bin_full_email_check();
