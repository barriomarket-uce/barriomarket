-- BarrioMarket: 13 logical schemas in a single PostgreSQL 16 database, one login role per service.
-- Identical for Docker Compose and RDS. Run with psql, passing one password per role:
--   psql -v ON_ERROR_STOP=1 -v pw_auth=... -v pw_order_cmd=... ... -v pw_backup=... -f bm-schemas.sql
-- Idempotent: re-running it rotates the passwords and keeps existing schemas.

-- PostgreSQL 16: the creator gets SET and INHERIT on the roles it creates,
-- required for CREATE SCHEMA ... AUTHORIZATION <role> (community PostgreSQL; RDS needs
-- the explicit GRANT inside bm_create_service_schema).
SET createrole_self_grant = 'set, inherit';

CREATE EXTENSION IF NOT EXISTS postgis;

REVOKE CREATE ON SCHEMA public FROM PUBLIC;

-- Creates (or updates) a service role and the schema it owns; other roles get no access.
CREATE OR REPLACE FUNCTION public.bm_create_service_schema(p_schema text, p_role text, p_password text)
RETURNS void
LANGUAGE plpgsql
AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = p_role) THEN
    EXECUTE format('CREATE ROLE %I LOGIN PASSWORD %L', p_role, p_password);
  ELSE
    EXECUTE format('ALTER ROLE %I WITH LOGIN PASSWORD %L', p_role, p_password);
  END IF;

  -- RDS PostgreSQL 16 ignores createrole_self_grant (no membership row is created for the
  -- creator), so the SET option needed by CREATE SCHEMA ... AUTHORIZATION is granted explicitly.
  EXECUTE format('GRANT %I TO %I WITH SET TRUE, INHERIT TRUE', p_role, current_user);

  EXECUTE format('CREATE SCHEMA IF NOT EXISTS %I AUTHORIZATION %I', p_schema, p_role);
  EXECUTE format('REVOKE ALL ON SCHEMA %I FROM PUBLIC', p_schema);
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO %I', current_database(), p_role);
  EXECUTE format('ALTER ROLE %I IN DATABASE %I SET search_path = %I, public',
                 p_role, current_database(), p_schema);
END;
$$;

REVOKE CONNECT ON DATABASE barriomarket FROM PUBLIC;

SELECT public.bm_create_service_schema('auth_tenant',  'svc_auth',         :'pw_auth');
SELECT public.bm_create_service_schema('order_write',  'svc_order_cmd',    :'pw_order_cmd');
SELECT public.bm_create_service_schema('order_read',   'svc_order_qry',    :'pw_order_qry');
SELECT public.bm_create_service_schema('payment',      'svc_payment',      :'pw_payment');
SELECT public.bm_create_service_schema('inventory',    'svc_inventory',    :'pw_inventory');
SELECT public.bm_create_service_schema('catalog',      'svc_catalog',      :'pw_catalog');
SELECT public.bm_create_service_schema('fleet',        'svc_fleet',        :'pw_fleet');
SELECT public.bm_create_service_schema('billing',      'svc_billing',      :'pw_billing');
SELECT public.bm_create_service_schema('notification', 'svc_notification', :'pw_notification');
SELECT public.bm_create_service_schema('reporting',    'svc_reporting',    :'pw_reporting');
SELECT public.bm_create_service_schema('ai_audit',     'svc_ai',           :'pw_ai');
SELECT public.bm_create_service_schema('merchant',     'svc_merchant',     :'pw_merchant');
SELECT public.bm_create_service_schema('n8n',          'svc_n8n',          :'pw_n8n');

-- Read-only role for the backup CronJob (pg_dump)
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'svc_backup') THEN
    CREATE ROLE svc_backup LOGIN;
  END IF;
END;
$$;
ALTER ROLE svc_backup WITH PASSWORD :'pw_backup';
GRANT CONNECT ON DATABASE barriomarket TO svc_backup;
GRANT pg_read_all_data TO svc_backup;

-- Isolation check: must return 13 rows, one per schema and its owner
SELECT n.nspname AS schema, r.rolname AS owner
FROM pg_namespace n
JOIN pg_roles r ON r.oid = n.nspowner
WHERE r.rolname LIKE 'svc\_%'
ORDER BY n.nspname;
