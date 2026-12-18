-- Run once as a migration administrator after restrict-supabase.sql.
-- Assign this group only to a dedicated, non-owner server login.
BEGIN;
SET LOCAL lock_timeout = '2s';
CREATE ROLE hafletna_runtime NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
GRANT USAGE ON SCHEMA public TO hafletna_runtime;
DO $runtime$
DECLARE
  target text;
BEGIN
  FOREACH target IN ARRAY ARRAY[
    'audit_logs',
    'chat_moods',
    'devices',
    'events',
    'holds',
    'knowledge_chunks',
    'notifications',
    'order_items',
    'orders',
    'payments',
    'refunds',
    'scan_records',
    'seats',
    'staff_accounts',
    'staff_event_assignments',
    'ticket_categories',
    'tickets',
    'transfers',
    'users',
    'venue_zones',
    'venues'
  ] LOOP
    IF NOT EXISTS (SELECT FROM pg_class WHERE relnamespace = 'public'::regnamespace
        AND relname = target AND relrowsecurity AND relkind = 'r') THEN
      RAISE EXCEPTION 'Expected RLS on %', target;
    END IF;
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO hafletna_runtime', target);
    EXECUTE format('CREATE POLICY server_access ON public.%I FOR ALL TO hafletna_runtime USING (true) WITH CHECK (true)', target);
  END LOOP;
END
$runtime$;
COMMIT;
