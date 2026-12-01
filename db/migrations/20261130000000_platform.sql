-- =============================================================================
-- Platform: the roles, auth schema and helpers the rest of the schema is written
-- against. SuiteBooks runs on plain Postgres (Netlify DB / Neon or any other);
-- the API function signs people in and runs each request as `anon` or
-- `authenticated` with the user's id in `request.jwt.claim.sub`, so the row-level
-- security policies in the later migrations apply to every request.
-- =============================================================================

-- Roles used by row-level security. The database owner (who runs migrations and the
-- API) must be a member so it can `set local role` per request.
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin; end if;
end $$;

do $$
begin
  execute format('grant anon, authenticated, service_role to %I', current_user);
end $$;

create schema if not exists auth;
create schema if not exists extensions;
create schema if not exists storage;
create extension if not exists pgcrypto with schema extensions;

grant usage on schema public, auth, extensions to anon, authenticated, service_role;
grant execute on all functions in schema extensions to anon, authenticated, service_role;

-- Tables and functions created later in `public` are usable by the API roles;
-- row-level security decides which rows each person can see or change.
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Who is making this request (set by the API for the current transaction).
-- ---------------------------------------------------------------------------
create or replace function auth.uid() returns uuid
language sql stable
as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;

-- 'anon' | 'authenticated'; null for trusted server-side work (Stripe webhook, migrations).
create or replace function auth.role() returns text
language sql stable
as $$ select nullif(current_setting('request.jwt.claim.role', true), '') $$;

grant execute on function auth.uid(), auth.role() to anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Sign-in data. Only the database owner (the API) can read these tables.
-- ---------------------------------------------------------------------------
create table if not exists auth.users (
  id                  uuid primary key default gen_random_uuid(),
  email               text not null,
  encrypted_password  text,                          -- bcrypt, via pgcrypto crypt()
  email_confirmed_at  timestamptz,
  raw_user_meta_data  jsonb not null default '{}',
  last_sign_in_at     timestamptz,
  failed_logins       integer not null default 0,
  locked_until        timestamptz,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);
create unique index if not exists users_email_unique on auth.users (lower(email));

-- Refresh tokens are stored hashed; one row per issued token, chained per session.
create table if not exists auth.refresh_tokens (
  token_hash  text primary key,
  user_id     uuid not null references auth.users (id) on delete cascade,
  session_id  uuid not null,
  revoked_at  timestamptz,
  created_at  timestamptz not null default now()
);
create index if not exists refresh_tokens_user_idx on auth.refresh_tokens (user_id);
create index if not exists refresh_tokens_session_idx on auth.refresh_tokens (session_id);

-- Links emailed for confirming an account or resetting a password (stored hashed).
create table if not exists auth.one_time_tokens (
  token_hash  text primary key,
  user_id     uuid not null references auth.users (id) on delete cascade,
  kind        text not null check (kind in ('signup', 'recovery')),
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null,
  used_at     timestamptz
);
create index if not exists one_time_tokens_user_idx on auth.one_time_tokens (user_id, kind, created_at desc);

-- Server secrets generated inside the database, so nothing has to be configured by hand.
create table if not exists auth.config (
  key    text primary key,
  value  text not null
);
insert into auth.config (key, value)
values ('jwt_secret', encode(extensions.gen_random_bytes(32), 'hex'))
on conflict (key) do nothing;

revoke all on all tables in schema auth from anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Storage placeholders: logos live in Netlify Blobs; these tables only exist so the
-- older migrations that mention them still apply. Nothing reads them.
-- ---------------------------------------------------------------------------
create table if not exists storage.buckets (
  id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]
);
create table if not exists storage.objects (
  id uuid primary key default gen_random_uuid(), bucket_id text, name text
);
alter table storage.objects enable row level security;
create or replace function storage.foldername(name text) returns text[]
language sql immutable as $$ select string_to_array(name, '/') $$;
