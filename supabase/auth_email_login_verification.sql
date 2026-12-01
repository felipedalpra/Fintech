-- Verificação adicional por e-mail no primeiro acesso e após 10 dias sem login.
-- Migração aditiva: não altera nem remove sessões, usuários ou dados existentes.

create table if not exists public.auth_email_login_state (
  user_id uuid primary key references auth.users(id) on delete cascade,
  first_login_verified_at timestamptz,
  last_login_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.auth_email_login_state enable row level security;

drop policy if exists "auth email login state own rows" on public.auth_email_login_state;
create policy "auth email login state own rows"
  on public.auth_email_login_state
  for select to authenticated
  using (user_id = auth.uid());

create or replace function public.email_login_verification_status()
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  current_user_id uuid := auth.uid();
  state_row public.auth_email_login_state;
begin
  if current_user_id is null then
    raise exception 'Sessao obrigatoria.' using errcode = '42501';
  end if;

  select * into state_row
  from public.auth_email_login_state
  where user_id = current_user_id;

  if not found or state_row.first_login_verified_at is null then
    return jsonb_build_object(
      'required', true,
      'reason', 'first_login',
      'first_login_verified_at', state_row.first_login_verified_at,
      'last_login_at', state_row.last_login_at
    );
  end if;

  if state_row.last_login_at is null or state_row.last_login_at <= now() - interval '10 days' then
    return jsonb_build_object(
      'required', true,
      'reason', 'inactive_login',
      'first_login_verified_at', state_row.first_login_verified_at,
      'last_login_at', state_row.last_login_at
    );
  end if;

  return jsonb_build_object(
    'required', false,
    'reason', null,
    'first_login_verified_at', state_row.first_login_verified_at,
    'last_login_at', state_row.last_login_at
  );
end;
$$;

create or replace function public.record_email_login()
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  current_user_id uuid := auth.uid();
  login_time timestamptz := now();
begin
  if current_user_id is null then
    raise exception 'Sessao obrigatoria.' using errcode = '42501';
  end if;

  insert into public.auth_email_login_state (user_id, last_login_at, updated_at)
  values (current_user_id, login_time, login_time)
  on conflict (user_id) do update
    set last_login_at = excluded.last_login_at,
        updated_at = excluded.updated_at;

  return jsonb_build_object('recorded', true, 'last_login_at', login_time);
end;
$$;

create or replace function public.complete_email_login_verification()
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  current_user_id uuid := auth.uid();
  verification_time timestamptz := now();
begin
  if current_user_id is null then
    raise exception 'Sessao obrigatoria.' using errcode = '42501';
  end if;

  insert into public.auth_email_login_state (user_id, first_login_verified_at, last_login_at, updated_at)
  values (current_user_id, verification_time, verification_time, verification_time)
  on conflict (user_id) do update
    set first_login_verified_at = coalesce(auth_email_login_state.first_login_verified_at, excluded.first_login_verified_at),
        last_login_at = excluded.last_login_at,
        updated_at = excluded.updated_at;

  return jsonb_build_object('verified', true, 'last_login_at', verification_time);
end;
$$;

revoke all on table public.auth_email_login_state from anon, authenticated;
revoke all on function public.email_login_verification_status() from public, anon;
revoke all on function public.record_email_login() from public, anon;
revoke all on function public.complete_email_login_verification() from public, anon;
grant execute on function public.email_login_verification_status() to authenticated;
grant execute on function public.record_email_login() to authenticated;
grant execute on function public.complete_email_login_verification() to authenticated;

-- Usuários que já existiam antes desta migration não são tratados como novos:
-- o histórico disponível no Auth define a referência inicial da política.
insert into public.auth_email_login_state (user_id, first_login_verified_at, last_login_at, updated_at)
select
  u.id,
  coalesce(u.last_sign_in_at, u.created_at),
  u.last_sign_in_at,
  now()
from auth.users u
on conflict (user_id) do nothing;
