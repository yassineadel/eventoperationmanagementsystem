BEGIN;
ALTER TABLE public.site_pages ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.site_pages FROM PUBLIC, anon, authenticated;
COMMIT;
