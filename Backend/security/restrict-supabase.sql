-- Prisma-only access. Existing owners keep access. No row data is modified.
-- One atomic statement. Abort on changed policies, unexpected grants or lock contention.
DO $hafletna$
DECLARE
  target text;
  role_name text;
  relation_oid oid;
  rights_count integer;
BEGIN
  PERFORM set_config('lock_timeout', '2s', true);
  FOREACH target IN ARRAY ARRAY[
    '_prisma_migrations',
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
    EXECUTE format('LOCK TABLE public.%I IN ACCESS EXCLUSIVE MODE', target);
    SELECT oid INTO STRICT relation_oid FROM pg_class
    WHERE relnamespace = 'public'::regnamespace AND relname = target AND relkind = 'r'
      AND relowner = current_user::regrole AND relrowsecurity = false AND NOT relforcerowsecurity;
    IF EXISTS (SELECT FROM pg_policy WHERE polrelid = relation_oid) THEN
      RAISE EXCEPTION 'Review policies on %', target;
    END IF;
    FOREACH role_name IN ARRAY ARRAY['anon','authenticated'] LOOP
      SELECT count(*) INTO rights_count FROM pg_class c, LATERAL aclexplode(c.relacl) a
        WHERE c.oid = relation_oid AND a.grantee = role_name::regrole
        AND NOT a.is_grantable AND a.grantor = c.relowner
        AND a.privilege_type IN ('SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER');
      IF rights_count <> 7 THEN
        RAISE EXCEPTION 'Unexpected permissions for % on %', role_name, target;
      END IF;
      EXECUTE format('REVOKE SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.%I FROM %I', target, role_name);
      IF has_table_privilege(role_name, relation_oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') THEN
        RAISE EXCEPTION 'Unexpected effective privileges on %', target;
      END IF;
    END LOOP;
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', target);
  END LOOP;
END
$hafletna$;
