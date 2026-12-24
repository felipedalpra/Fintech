-- 30 dias grátis com cartão cadastrado no início, para clínicas NOVAS.
-- Contas que já existem ficam com access_policy = 'livre' e não mudam em nada.
-- Também fecha a escrita direta em billing_accounts: até aqui o próprio usuário podia
-- alterar o valor contratado e a situação da assinatura pela API.
-- Seguro para executar múltiplas vezes.

begin;

alter table public.billing_accounts
  add column if not exists access_policy text,
  add column if not exists asaas_checkout_id text,
  add column if not exists first_due_date date,
  add column if not exists card_registered_at timestamptz,
  add column if not exists card_change_started_at timestamptz;

-- Só na primeira execução a coluna está vazia: tudo o que já existe vira 'livre'.
update public.billing_accounts set access_policy = 'livre' where access_policy is null;

-- Usuários antigos sem linha de cobrança também são preservados (só na primeira execução,
-- enquanto a coluna ainda não tem o padrão novo).
do $$
begin
  if not exists (
    select 1 from pg_attrdef d join pg_attribute a on a.attrelid = d.adrelid and a.attnum = d.adnum
    where d.adrelid = 'public.billing_accounts'::regclass and a.attname = 'access_policy'
  ) then
    insert into public.billing_accounts (user_id, email, status, selected_plan, access_policy)
    select u.id, u.email, 'active', 'mensal', 'livre' from auth.users u
    on conflict (user_id) do nothing;
  end if;
end $$;

alter table public.billing_accounts
  alter column access_policy set default 'cartao',
  alter column access_policy set not null;
alter table public.billing_accounts drop constraint if exists billing_accounts_access_policy_check;
alter table public.billing_accounts add constraint billing_accounts_access_policy_check check (access_policy in ('livre', 'cartao'));

create unique index if not exists billing_accounts_asaas_checkout_id_key
  on public.billing_accounts (asaas_checkout_id) where asaas_checkout_id is not null;

-- Leitura continua como antes; gravação só pelo servidor.
drop policy if exists "Users insert own billing account" on public.billing_accounts;
drop policy if exists "Users update own billing account" on public.billing_accounts;
revoke insert, update, delete, truncate on public.billing_accounts from anon, authenticated;

create or replace function public.ensure_billing_account()
returns public.billing_accounts
language plpgsql security definer set search_path = public, pg_temp as $$
declare account public.billing_accounts;
begin
  if auth.uid() is null then raise exception 'Sessão ausente.'; end if;
  insert into public.billing_accounts (user_id, email, status, selected_plan, access_policy)
  select u.id, u.email, 'card_pending', 'mensal', 'cartao' from auth.users u where u.id = auth.uid()
  on conflict (user_id) do nothing;
  select * into account from public.billing_accounts where user_id = auth.uid();
  return account;
end $$;

-- Situação da clínica do usuário. A equipe herda a situação do dono.
create or replace function public.billing_access()
returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  owner_uuid uuid;
  account public.billing_accounts;
  today date := (now() at time zone 'America/Sao_Paulo')::date;
  grace constant integer := 7;
  state text := 'ok';
  manager boolean;
begin
  if auth.uid() is null then return null; end if;
  owner_uuid := coalesce(public.data_owner_id(), auth.uid());
  select * into account from public.billing_accounts where user_id = owner_uuid;
  manager := owner_uuid = auth.uid() or exists (
    select 1 from public.clinic_members m join public.clinics c on c.id = m.clinic_id
    where m.user_id = auth.uid() and c.owner_id = owner_uuid and m.role = 'admin');

  if account.user_id is null or (account.access_policy = 'cartao' and account.card_registered_at is null) then
    state := 'card_required';
  elsif account.access_policy = 'cartao' then
    if account.status = 'canceled' and today > coalesce(account.next_due_date, account.first_due_date) then
      state := 'subscription_ended';
    elsif account.status in ('trialing', 'active', 'past_due') and today > coalesce(account.next_due_date, account.first_due_date) + grace then
      state := 'payment_required';
    end if;
  end if;

  return jsonb_build_object(
    'state', state,
    'policy', coalesce(account.access_policy, 'cartao'),
    'status', account.status,
    'nextDueDate', account.next_due_date,
    'manager', manager,
    'checkoutStarted', manager and account.asaas_checkout_id is not null,
    'trialUsed', account.trial_started_at is not null
  );
end $$;

revoke all on function public.ensure_billing_account() from public, anon;
revoke all on function public.billing_access() from public, anon;
grant execute on function public.ensure_billing_account() to authenticated;
grant execute on function public.billing_access() to authenticated;

-- Sem cartão ainda não existe clínica. O servidor (auth.uid() nulo) não é afetado.
create or replace function public.require_card_before_clinic()
returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is not null and not exists (
    select 1 from public.billing_accounts b
    where b.user_id = auth.uid() and (b.access_policy = 'livre' or b.card_registered_at is not null)
  ) then
    raise exception 'Cadastre o cartão para começar os 30 dias grátis.' using errcode = '42501';
  end if;
  return new;
end $$;
revoke all on function public.require_card_before_clinic() from public, anon, authenticated;
drop trigger if exists require_card_before_clinic on public.clinics;
create trigger require_card_before_clinic before insert on public.clinics
  for each row execute function public.require_card_before_clinic();

commit;
notify pgrst, 'reload schema';
