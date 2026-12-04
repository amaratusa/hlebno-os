-- Счётчики относятся к серверу, не к публичному API Supabase.
ALTER TABLE public."SkuCounter" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."RateLimitBucket" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public."SkuCounter", public."RateLimitBucket" FROM PUBLIC;

DO $$
DECLARE
  browser_role text;
BEGIN
  FOREACH browser_role IN ARRAY ARRAY['anon', 'authenticated', 'service_role']
  LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = browser_role) THEN
      EXECUTE format('REVOKE ALL ON TABLE public."SkuCounter", public."RateLimitBucket" FROM %I', browser_role);
    END IF;
  END LOOP;

  -- Поддержка раздельных ролей миграции и приложения. В локальных установках
  -- PostgreSQL владелец, создавший таблицы, сохраняет обычный серверный доступ.
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hlebno_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public."SkuCounter", public."RateLimitBucket" TO hlebno_app;
    DROP POLICY IF EXISTS hlebno_server_counter ON public."SkuCounter";
    DROP POLICY IF EXISTS hlebno_server_counter ON public."RateLimitBucket";
    CREATE POLICY hlebno_server_counter ON public."SkuCounter" FOR ALL TO hlebno_app USING (true) WITH CHECK (true);
    CREATE POLICY hlebno_server_counter ON public."RateLimitBucket" FOR ALL TO hlebno_app USING (true) WITH CHECK (true);
  END IF;
END
$$;
