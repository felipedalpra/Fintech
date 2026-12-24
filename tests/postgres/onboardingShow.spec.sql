-- Executar somente em banco local descartavel e vazio.
\set ON_ERROR_STOP on
do $$ begin
  if not exists (select 1 from pg_roles where rolname='anon') then create role anon; end if;
  if not exists (select 1 from pg_roles where rolname='authenticated') then create role authenticated; end if;
end $$;
create schema auth;
create table auth.users(id uuid primary key);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
create function public.data_owner_id() returns uuid language sql stable as $$ select nullif(current_setting('test.owner', true), '')::uuid $$;
grant usage on schema auth, public to authenticated, anon;
insert into auth.users values ('90000000-0000-4000-8000-000000000001'), ('90000000-0000-4000-8000-000000000002');
create table public.workspace_preferences (
  user_id uuid not null references auth.users(id), actor_user_id uuid not null references auth.users(id) default auth.uid(),
  onboarding_dismissed_at timestamptz, notification_state jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(), primary key (user_id, actor_user_id));
alter table public.workspace_preferences enable row level security;
create policy "Workspace preferences own access" on public.workspace_preferences for all to authenticated
  using (user_id = public.data_owner_id() and actor_user_id = auth.uid())
  with check (user_id = public.data_owner_id() and actor_user_id = auth.uid());
grant select, insert, update on public.workspace_preferences to authenticated;
insert into public.workspace_preferences(user_id, actor_user_id, notification_state)
  values ('90000000-0000-4000-8000-000000000001', '90000000-0000-4000-8000-000000000001', '{"visto":1}');

\ir ../../supabase/onboarding_show.sql
\ir ../../supabase/onboarding_show.sql

do $$ begin
  assert (select onboarding = '{}'::jsonb and notification_state = '{"visto":1}'::jsonb from public.workspace_preferences), 'preferencias antigas preservadas';
end $$;

set role authenticated;
set test.owner = '90000000-0000-4000-8000-000000000001';
set test.uid = '90000000-0000-4000-8000-000000000002';
do $$ declare failed boolean := false; begin
  assert (select count(*) = 0 from public.workspace_preferences), 'nao le o progresso de outra pessoa';
  insert into public.workspace_preferences(user_id, actor_user_id, onboarding) values (public.data_owner_id(), auth.uid(), '{"status":"running","scene":"crm"}')
    on conflict (user_id, actor_user_id) do update set onboarding = excluded.onboarding;
  assert (select onboarding->>'scene' = 'crm' from public.workspace_preferences);
  begin update public.workspace_preferences set onboarding = '[]'; exception when check_violation then failed := true; end;
  assert failed, 'so aceita objeto';
  failed := false;
  begin insert into public.workspace_preferences(user_id, actor_user_id) values (public.data_owner_id(), '90000000-0000-4000-8000-000000000001'); exception when others then failed := true; end;
  assert failed, 'nao grava em nome de outra pessoa';
end $$;
\echo onboardingShow OK
