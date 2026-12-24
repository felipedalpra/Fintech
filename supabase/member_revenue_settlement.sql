-- Spec: docs/superpowers/plans/2026-12-24-permissao-abater-por-pessoa.md
-- Permite liberar, por pessoa, o abatimento de entradas do extrato em cirurgias. Ninguem e liberado
-- por este arquivo: dono/administrador marca a pessoa em Configuracoes -> Equipe.
-- Tambem devolve ao perfil Equipe a gravacao do financeiro derivado de cirurgia, corrigida em
-- finance_role_access_equipe_surgery.sql e desfeita por financeiro_operacional_role.sql.
-- Rodar DEPOIS de extra_revenue_surgery_settlement.sql e ANTES de publicar o app.

begin;

alter table public.clinic_members add column if not exists can_settle_revenues boolean not null default false;

create or replace function public.member_can_settle_revenues()
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1
    from public.clinic_members member
    join public.clinics clinic on clinic.id = member.clinic_id
    where member.user_id = auth.uid()
      and clinic.owner_id = public.data_owner_id()
      and member.can_settle_revenues
  )
$$;

revoke all on function public.member_can_settle_revenues() from public, anon;
grant execute on function public.member_can_settle_revenues() to authenticated;

create or replace function public.financial_source_allowed_for_current_user(
  source_kind text,
  source_record_id uuid
)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  member_role text;
  owner_now uuid := public.data_owner_id();
begin
  if owner_now is null or auth.uid() is null then
    return false;
  end if;
  if public.finance_role_can_manage() then
    return true;
  end if;

  select member.role into member_role
  from public.clinic_members member
  join public.clinics clinic on clinic.id = member.clinic_id
  where member.user_id = auth.uid()
    and clinic.owner_id = owner_now
  limit 1;

  if member_role = 'financeiro' then
    if source_kind = 'surgery' then
      return exists (select 1 from public.surgeries source where source.id = source_record_id and source.user_id = owner_now);
    end if;
    if source_kind = 'consultation' then
      return exists (select 1 from public.consultations source where source.id = source_record_id and source.user_id = owner_now);
    end if;
    if source_kind = 'product_sale' then
      return exists (select 1 from public.product_sales source where source.id = source_record_id and source.user_id = owner_now);
    end if;
    if source_kind = 'product_purchase' then
      return exists (select 1 from public.product_purchases source where source.id = source_record_id and source.user_id = owner_now);
    end if;
    if source_kind = 'extra_revenue' then
      return exists (select 1 from public.extra_revenues source where source.id = source_record_id and source.user_id = owner_now);
    end if;
    if source_kind = 'expense' then
      return exists (select 1 from public.expenses source where source.id = source_record_id and source.user_id = owner_now);
    end if;
    if source_kind = 'recurrence' then
      return exists (select 1 from public.recorrencias source where source.id = source_record_id and source.user_id = owner_now);
    end if;
    return false;
  end if;

  if source_kind = 'extra_revenue' and public.member_can_settle_revenues() then
    return exists (select 1 from public.extra_revenues source where source.id = source_record_id and source.user_id = owner_now);
  end if;
  if source_kind = 'surgery' and member_role in ('concierge', 'equipe') then
    return exists (select 1 from public.surgeries source where source.id = source_record_id and source.user_id = owner_now);
  end if;
  if source_kind = 'consultation' and member_role in ('concierge', 'equipe') then
    return exists (select 1 from public.consultations source where source.id = source_record_id and source.user_id = owner_now);
  end if;
  if source_kind = 'product_sale' and member_role in ('concierge', 'equipe') then
    return exists (select 1 from public.product_sales source where source.id = source_record_id and source.user_id = owner_now);
  end if;
  if source_kind = 'product_purchase' and member_role in ('concierge', 'equipe') then
    return exists (select 1 from public.product_purchases source where source.id = source_record_id and source.user_id = owner_now);
  end if;
  return false;
end;
$$;

create or replace function public.guard_extra_revenue_receipt_match()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_current jsonb;
  v_settlement boolean;
begin
  -- O app grava por UPSERT, que passa pelo INSERT mesmo quando a linha ja existe: comparar com o
  -- valor salvo evita barrar quem edita outro campo de uma entrada ja confirmada.
  if tg_op = 'UPDATE' then
    v_current := old.receipt_match;
  else
    select source.receipt_match into v_current
    from public.extra_revenues source where source.id = new.id and source.user_id = new.user_id;
  end if;
  if new.receipt_match is not distinct from v_current then
    return new;
  end if;
  -- Membro liberado so abate (e desfaz o abatimento). Decidir sobre repetidos continua da gestao.
  v_settlement := case
    when new.receipt_match is null then coalesce(v_current->>'createdReceipt', '') = 'true'
    else coalesce(new.receipt_match->>'createdReceipt', '') = 'true'
      and coalesce(new.receipt_match->>'status', '') = 'same'
      and (v_current is null or coalesce(v_current->>'createdReceipt', '') = 'true' or v_current->>'status' = 'different')
  end;
  if auth.uid() is not null and not public.finance_role_can_manage()
     and not (v_settlement and public.member_can_settle_revenues()) then
    raise exception 'Voce nao tem permissao para esta acao. Peca para a gestao.' using errcode = '42501';
  end if;
  -- A conciliacao aponta para o titulo desta entrada, que deixaria de contar.
  if new.receipt_match->>'status' = 'same' and exists (
    select 1
    from public.financial_entries entry
    join public.financial_installments installment on installment.financial_entry_id = entry.id
    join public.bank_reconciliations reconciliation on reconciliation.financial_installment_id = installment.id
    where entry.user_id = new.user_id
      and entry.source_type = 'extra_revenue'
      and entry.source_id = new.id
      and reconciliation.reversed_at is null
  ) then
    raise exception 'Desfaca a conciliacao bancaria desta entrada antes de confirmar o pagamento repetido.' using errcode = '55000';
  end if;
  return new;
end
$$;

commit;
