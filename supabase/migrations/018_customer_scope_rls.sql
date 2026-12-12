-- Sortyx Intelligence Platform - Strict customer data scoping (defense in depth)
--
-- Problem: customer profiles carry an organization_id, and several SELECT/UPDATE
-- policies matched on `organization_id = get_user_org_id()` for ANY role. That let a
-- customer read (and update) alerts, telemetry, activity and waste records of every
-- other customer's bins in the same organization.
--
-- Fix: organization-wide access is now admin-only. Customers only match rows that
-- belong to a bin assigned to their own customer_id. Idempotent: safe to re-run.

-- Telemetry --------------------------------------------------------------------
DROP POLICY IF EXISTS telemetry_select ON public.telemetry_events;
CREATE POLICY telemetry_select ON public.telemetry_events FOR SELECT USING (
  (public.get_user_role() = 'admin' AND organization_id = public.get_user_org_id())
  OR (
    public.get_user_role() = 'customer'
    AND EXISTS (
      SELECT 1 FROM public.bins b
      WHERE b.id = telemetry_events.bin_id
        AND b.customer_id IS NOT NULL
        AND b.customer_id = public.get_user_customer_id()
    )
  )
);

-- Alerts -----------------------------------------------------------------------
DROP POLICY IF EXISTS alerts_select ON public.alerts;
CREATE POLICY alerts_select ON public.alerts FOR SELECT USING (
  (public.get_user_role() = 'admin' AND organization_id = public.get_user_org_id())
  OR (
    public.get_user_role() = 'customer'
    AND EXISTS (
      SELECT 1 FROM public.bins b
      WHERE b.id = alerts.bin_id
        AND b.customer_id IS NOT NULL
        AND b.customer_id = public.get_user_customer_id()
    )
  )
);

-- Customers may acknowledge / resolve alerts only on their own bins.
DROP POLICY IF EXISTS alerts_update ON public.alerts;
CREATE POLICY alerts_update ON public.alerts FOR UPDATE USING (
  (public.get_user_role() = 'admin' AND organization_id = public.get_user_org_id())
  OR (
    public.get_user_role() = 'customer'
    AND EXISTS (
      SELECT 1 FROM public.bins b
      WHERE b.id = alerts.bin_id
        AND b.customer_id IS NOT NULL
        AND b.customer_id = public.get_user_customer_id()
    )
  )
);

-- Activity log -----------------------------------------------------------------
DROP POLICY IF EXISTS activity_select ON public.activity_log;
CREATE POLICY activity_select ON public.activity_log FOR SELECT USING (
  (public.get_user_role() = 'admin' AND organization_id = public.get_user_org_id())
  OR (
    public.get_user_role() = 'customer'
    AND activity_log.bin_id IS NOT NULL
    AND EXISTS (
      SELECT 1 FROM public.bins b
      WHERE b.id = activity_log.bin_id
        AND b.customer_id IS NOT NULL
        AND b.customer_id = public.get_user_customer_id()
    )
  )
);

-- Waste records (environmental impact) -----------------------------------------
DROP POLICY IF EXISTS waste_records_select ON public.waste_records;
CREATE POLICY waste_records_select ON public.waste_records FOR SELECT USING (
  (public.get_user_role() = 'admin' AND organization_id = public.get_user_org_id())
  OR (
    public.get_user_role() = 'customer'
    AND EXISTS (
      SELECT 1 FROM public.bins b
      WHERE b.id = waste_records.bin_id
        AND b.customer_id IS NOT NULL
        AND b.customer_id = public.get_user_customer_id()
    )
  )
);

-- Reports metadata: customers see only the report runs they created.
DROP POLICY IF EXISTS reports_select ON public.reports;
CREATE POLICY reports_select ON public.reports FOR SELECT USING (
  (public.get_user_role() = 'admin' AND organization_id = public.get_user_org_id())
  OR created_by = auth.uid()
);

-- Bin ads: drop the org-wide clause for customers as well.
DROP POLICY IF EXISTS bin_ads_select ON public.bin_ads;
CREATE POLICY bin_ads_select ON public.bin_ads FOR SELECT USING (
  EXISTS (
    SELECT 1 FROM public.bins b WHERE b.id = bin_ads.bin_id AND (
      (public.get_user_role() = 'admin' AND b.organization_id = public.get_user_org_id())
      OR (
        public.get_user_role() = 'customer'
        AND b.customer_id IS NOT NULL
        AND b.customer_id = public.get_user_customer_id()
      )
    )
  )
);

-- Customers list: a customer sees only its own customer record.
DROP POLICY IF EXISTS customers_select ON public.customers;
CREATE POLICY customers_select ON public.customers FOR SELECT USING (
  (public.get_user_role() = 'admin' AND organization_id = public.get_user_org_id())
  OR (public.get_user_role() = 'customer' AND id = public.get_user_customer_id())
);

-- Profiles: customers see only their own profile (no other users' email/phone).
DROP POLICY IF EXISTS profiles_select ON public.profiles;
CREATE POLICY profiles_select ON public.profiles FOR SELECT USING (
  id = auth.uid()
  OR (public.get_user_role() = 'admin' AND organization_id = public.get_user_org_id())
);
