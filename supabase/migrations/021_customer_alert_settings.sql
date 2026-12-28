-- Sortyx Intelligence Platform - Per-customer alert settings & recipients
--
-- * customer_alert_settings: one row per customer — four fill-level alert rules
--   (critical / high / medium / low: threshold + on/off) and per-channel switches.
--   Defaults: critical 90% ON, high 80%, medium 60%, low 50% OFF; email ON.
-- * customer_alert_recipients: many addresses per customer and channel
--   (email now; whatsapp / sms / telegram reserved for later).
-- * The bins trigger from migration 020 is replaced: it now escalates through the
--   customer's enabled levels — one notification per level per fill cycle.
--
-- Backwards compatible:
--   - every existing customer gets a default settings row;
--   - each customer's email recipients are seeded with the people who received
--     bin-full emails before (contact email + portal users with email on);
--   - new customers are seeded automatically (trigger on customers);
--   - organizations.full_alert_email_enabled stays the organisation-wide master
--     switch; organizations.full_alert_threshold and bins.full_alert_sent_at are
--     no longer used (kept so older code paths don't break).
--
-- Requires 020_bin_full_email_alerts.sql. Idempotent: safe to re-run.

-- Settings -----------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.customer_alert_settings (
  customer_id UUID PRIMARY KEY REFERENCES public.customers(id) ON DELETE CASCADE,
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  critical_threshold NUMERIC(5,2) NOT NULL DEFAULT 90,
  critical_enabled BOOLEAN NOT NULL DEFAULT true,
  high_threshold NUMERIC(5,2) NOT NULL DEFAULT 80,
  high_enabled BOOLEAN NOT NULL DEFAULT false,
  medium_threshold NUMERIC(5,2) NOT NULL DEFAULT 60,
  medium_enabled BOOLEAN NOT NULL DEFAULT false,
  low_threshold NUMERIC(5,2) NOT NULL DEFAULT 50,
  low_enabled BOOLEAN NOT NULL DEFAULT false,
  email_enabled BOOLEAN NOT NULL DEFAULT true,
  whatsapp_enabled BOOLEAN NOT NULL DEFAULT false,
  sms_enabled BOOLEAN NOT NULL DEFAULT false,
  telegram_enabled BOOLEAN NOT NULL DEFAULT false,
  updated_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT customer_alert_thresholds_range CHECK (
    low_threshold BETWEEN 1 AND 100 AND medium_threshold BETWEEN 1 AND 100
    AND high_threshold BETWEEN 1 AND 100 AND critical_threshold BETWEEN 1 AND 100
  ),
  CONSTRAINT customer_alert_thresholds_order CHECK (
    low_threshold < medium_threshold AND medium_threshold < high_threshold AND high_threshold < critical_threshold
  )
);

CREATE INDEX IF NOT EXISTS idx_customer_alert_settings_org ON public.customer_alert_settings(organization_id);

DROP TRIGGER IF EXISTS customer_alert_settings_updated_at ON public.customer_alert_settings;
CREATE TRIGGER customer_alert_settings_updated_at BEFORE UPDATE ON public.customer_alert_settings
  FOR EACH ROW EXECUTE FUNCTION update_updated_at();

-- Recipients ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.customer_alert_recipients (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id UUID NOT NULL REFERENCES public.customers(id) ON DELETE CASCADE,
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  channel TEXT NOT NULL DEFAULT 'email' CHECK (channel IN ('email', 'whatsapp', 'sms', 'telegram')),
  address TEXT NOT NULL CHECK (length(btrim(address)) BETWEEN 3 AND 254),
  label TEXT CHECK (label IS NULL OR length(label) <= 80),
  enabled BOOLEAN NOT NULL DEFAULT true,
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS customer_alert_recipients_unique
  ON public.customer_alert_recipients (customer_id, channel, lower(btrim(address)));
CREATE INDEX IF NOT EXISTS idx_customer_alert_recipients_customer
  ON public.customer_alert_recipients (customer_id, channel);

DROP TRIGGER IF EXISTS customer_alert_recipients_updated_at ON public.customer_alert_recipients;
CREATE TRIGGER customer_alert_recipients_updated_at BEFORE UPDATE ON public.customer_alert_recipients
  FOR EACH ROW EXECUTE FUNCTION update_updated_at();

-- RLS: read for the org's admins and the customer's own users; writes go through
-- the API with the service role (bypasses RLS) after authorisation checks.
ALTER TABLE public.customer_alert_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.customer_alert_recipients ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS customer_alert_settings_select ON public.customer_alert_settings;
CREATE POLICY customer_alert_settings_select ON public.customer_alert_settings FOR SELECT USING (
  (public.get_user_role() = 'admin' AND organization_id = public.get_user_org_id())
  OR (public.get_user_role() = 'customer' AND customer_id = public.get_user_customer_id())
);

DROP POLICY IF EXISTS customer_alert_recipients_select ON public.customer_alert_recipients;
CREATE POLICY customer_alert_recipients_select ON public.customer_alert_recipients FOR SELECT USING (
  (public.get_user_role() = 'admin' AND organization_id = public.get_user_org_id())
  OR (public.get_user_role() = 'customer' AND customer_id = public.get_user_customer_id())
);

-- notification_log gains the customer it was sent for, so customers can see
-- their own delivery history.
ALTER TABLE public.notification_log
  ADD COLUMN IF NOT EXISTS customer_id UUID REFERENCES public.customers(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS alert_level TEXT;
CREATE INDEX IF NOT EXISTS idx_notification_log_customer ON public.notification_log(customer_id, created_at DESC);

DROP POLICY IF EXISTS notification_log_select ON public.notification_log;
CREATE POLICY notification_log_select ON public.notification_log FOR SELECT USING (
  (public.get_user_role() = 'admin' AND organization_id = public.get_user_org_id())
  OR (public.get_user_role() = 'customer' AND customer_id IS NOT NULL AND customer_id = public.get_user_customer_id())
);

-- Per-bin escalation state ---------------------------------------------------------
ALTER TABLE public.bins
  ADD COLUMN IF NOT EXISTS alert_level_notified TEXT
    CHECK (alert_level_notified IS NULL OR alert_level_notified IN ('low', 'medium', 'high', 'critical')),
  ADD COLUMN IF NOT EXISTS alert_level_requested TEXT
    CHECK (alert_level_requested IS NULL OR alert_level_requested IN ('low', 'medium', 'high', 'critical'));

-- Carry over 020's state: a bin already emailed this cycle counts as "critical notified".
UPDATE public.bins SET alert_level_notified = 'critical'
 WHERE full_alert_sent_at IS NOT NULL AND alert_level_notified IS NULL;

-- Seed existing customers ------------------------------------------------------------
INSERT INTO public.customer_alert_settings (customer_id, organization_id)
SELECT c.id, c.organization_id FROM public.customers c
ON CONFLICT (customer_id) DO NOTHING;

INSERT INTO public.customer_alert_recipients (customer_id, organization_id, channel, address, label)
SELECT c.id, c.organization_id, 'email', btrim(c.email), 'Primary contact'
  FROM public.customers c
 WHERE c.email IS NOT NULL AND btrim(c.email) LIKE '%_@_%._%'
ON CONFLICT DO NOTHING;

INSERT INTO public.customer_alert_recipients (customer_id, organization_id, channel, address, label)
SELECT p.customer_id, c.organization_id, 'email', btrim(p.email), NULLIF(btrim(COALESCE(p.full_name, '')), '')
  FROM public.profiles p
  JOIN public.customers c ON c.id = p.customer_id
 WHERE p.role = 'customer' AND COALESCE(p.notify_email, true)
   AND p.email IS NOT NULL AND btrim(p.email) LIKE '%_@_%._%'
ON CONFLICT DO NOTHING;

-- New customers: default settings + contact email as the first recipient.
CREATE OR REPLACE FUNCTION public.seed_customer_alert_settings()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.customer_alert_settings (customer_id, organization_id)
  VALUES (NEW.id, NEW.organization_id)
  ON CONFLICT (customer_id) DO NOTHING;

  IF NEW.email IS NOT NULL AND btrim(NEW.email) LIKE '%_@_%._%' THEN
    INSERT INTO public.customer_alert_recipients (customer_id, organization_id, channel, address, label)
    VALUES (NEW.id, NEW.organization_id, 'email', btrim(NEW.email), 'Primary contact')
    ON CONFLICT DO NOTHING;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS customers_seed_alert_settings ON public.customers;
CREATE TRIGGER customers_seed_alert_settings
  AFTER INSERT ON public.customers
  FOR EACH ROW EXECUTE FUNCTION public.seed_customer_alert_settings();

-- Level helpers ----------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.alert_level_rank(level TEXT)
RETURNS INT LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE level WHEN 'low' THEN 1 WHEN 'medium' THEN 2 WHEN 'high' THEN 3 WHEN 'critical' THEN 4 ELSE 0 END
$$;

-- Replace 020's trigger body: escalate through the customer's enabled levels.
CREATE OR REPLACE FUNCTION public.bin_full_email_check()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  s public.customer_alert_settings%ROWTYPE;
  v_org_enabled BOOLEAN := true;
  v_fill NUMERIC := COALESCE(NEW.latest_fill_level, 0);
  v_level TEXT := NULL;
  v_lowest NUMERIC := NULL;
  v_url TEXT;
  v_secret TEXT;
BEGIN
  IF NEW.customer_id IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT * INTO s FROM public.customer_alert_settings WHERE customer_id = NEW.customer_id;
  IF NOT FOUND THEN
    -- Defaults (critical 90% only) for a customer without a settings row.
    s.critical_threshold := 90; s.critical_enabled := true;
    s.high_threshold := 80;     s.high_enabled := false;
    s.medium_threshold := 60;   s.medium_enabled := false;
    s.low_threshold := 50;      s.low_enabled := false;
    s.email_enabled := true;
  END IF;

  -- Lowest enabled threshold decides when the bin counts as "emptied".
  v_lowest := LEAST(
    CASE WHEN s.low_enabled THEN s.low_threshold END,
    CASE WHEN s.medium_enabled THEN s.medium_threshold END,
    CASE WHEN s.high_enabled THEN s.high_threshold END,
    CASE WHEN s.critical_enabled THEN s.critical_threshold END
  );

  -- Re-arm once the bin has been emptied (20-point hysteresis below the lowest
  -- enabled level), so the next fill cycle notifies again.
  IF v_lowest IS NULL OR v_fill < v_lowest - 20 THEN
    NEW.alert_level_notified := NULL;
    NEW.alert_level_requested := NULL;
    NEW.full_alert_sent_at := NULL;
    NEW.full_alert_requested_at := NULL;
    RETURN NEW;
  END IF;

  -- Highest enabled level the bin has reached.
  v_level := CASE
    WHEN s.critical_enabled AND v_fill >= s.critical_threshold THEN 'critical'
    WHEN s.high_enabled AND v_fill >= s.high_threshold THEN 'high'
    WHEN s.medium_enabled AND v_fill >= s.medium_threshold THEN 'medium'
    WHEN s.low_enabled AND v_fill >= s.low_threshold THEN 'low'
  END;
  IF v_level IS NULL OR public.alert_level_rank(v_level) <= public.alert_level_rank(NEW.alert_level_notified) THEN
    RETURN NEW;
  END IF;

  SELECT o.full_alert_email_enabled INTO v_org_enabled FROM public.organizations o WHERE o.id = NEW.organization_id;
  IF NOT COALESCE(v_org_enabled, true) OR NOT COALESCE(s.email_enabled, true) THEN
    RETURN NEW;
  END IF;

  -- Throttle retries of the same level to once per 15 minutes; a higher level goes out immediately.
  IF public.alert_level_rank(v_level) <= public.alert_level_rank(NEW.alert_level_requested)
     AND NEW.full_alert_requested_at IS NOT NULL
     AND NEW.full_alert_requested_at > NOW() - INTERVAL '15 minutes' THEN
    RETURN NEW;
  END IF;

  BEGIN
    SELECT decrypted_secret INTO v_url FROM vault.decrypted_secrets WHERE name = 'bin_alert_webhook_url' LIMIT 1;
    SELECT decrypted_secret INTO v_secret FROM vault.decrypted_secrets WHERE name = 'bin_alert_webhook_secret' LIMIT 1;

    IF v_url IS NOT NULL AND v_secret IS NOT NULL THEN
      PERFORM net.http_post(
        url := v_url,
        body := jsonb_build_object('bin_id', NEW.id, 'fill_level', v_fill, 'level', v_level),
        headers := jsonb_build_object(
          'Content-Type', 'application/json',
          'Authorization', 'Bearer ' || v_secret
        ),
        timeout_milliseconds := 15000
      );
      NEW.alert_level_requested := v_level;
      NEW.full_alert_requested_at := NOW();
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'bin_full_email_check: %', SQLERRM;
  END;

  RETURN NEW;
END;
$$;

-- Also fire when a bin is (re)assigned to a customer, not only on new readings.
DROP TRIGGER IF EXISTS bins_full_email_check ON public.bins;
CREATE TRIGGER bins_full_email_check
  BEFORE UPDATE OF latest_fill_level, customer_id ON public.bins
  FOR EACH ROW EXECUTE FUNCTION public.bin_full_email_check();
