-- Réplica mínima del entorno de Supabase para probar migraciones en un Postgres local.
-- auth.uid() lee el claim `sub` igual que en Supabase (request.jwt.claim.sub / request.jwt.claims).
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN BYPASSRLS; END IF;
END $$;

CREATE SCHEMA IF NOT EXISTS auth;
GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;

CREATE TABLE IF NOT EXISTS auth.users (
  id uuid PRIMARY KEY,
  email text,
  raw_user_meta_data jsonb DEFAULT '{}'::jsonb
);

CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid
LANGUAGE sql STABLE
AS $$
  SELECT coalesce(
    nullif(current_setting('request.jwt.claim.sub', true), ''),
    (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')
  )::uuid;
$$;
GRANT EXECUTE ON FUNCTION auth.uid() TO anon, authenticated, service_role;

-- Privilegios por defecto de Supabase en public: las tablas nacen con todos los permisos para
-- anon/authenticated y RLS es quien filtra. Se reproduce para que las pruebas cubran lo mismo.
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO anon, authenticated, service_role;

-- PRIV-20261122: tipos de auth equivalentes a Supabase; idempotente en réplicas ampliadas.
ALTER TABLE auth.users ADD COLUMN IF NOT EXISTS banned_until timestamptz,
 ADD COLUMN IF NOT EXISTS email_confirmed_at timestamptz,
 ADD COLUMN IF NOT EXISTS deleted_at timestamptz,
 ADD COLUMN IF NOT EXISTS raw_app_meta_data jsonb DEFAULT '{}',
 ADD COLUMN IF NOT EXISTS encrypted_password varchar,
 ADD COLUMN IF NOT EXISTS phone text;
CREATE TABLE IF NOT EXISTS auth.sessions(id uuid PRIMARY KEY,user_id uuid NOT NULL REFERENCES auth.users(id));
ALTER TABLE auth.sessions ADD COLUMN IF NOT EXISTS not_after timestamptz;
CREATE TABLE IF NOT EXISTS auth.refresh_tokens(id bigserial PRIMARY KEY,user_id varchar,session_id uuid,revoked boolean);
CREATE TABLE IF NOT EXISTS auth.identities(id uuid PRIMARY KEY,user_id uuid NOT NULL REFERENCES auth.users(id),identity_data jsonb,provider text);
CREATE OR REPLACE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$
 SELECT coalesce(nullif(current_setting('request.jwt.claims',true),'')::jsonb,'{}'::jsonb);
$$;
GRANT EXECUTE ON FUNCTION auth.jwt() TO anon,authenticated,service_role;
