-- Spec: docs/superpowers/plans/2026-12-23-sinal-duplicado-extrato.md
-- Guarda a decisao da gestao: esta entrada do extrato e (ou nao) o mesmo dinheiro ja registrado na
-- cirurgia/consulta. So adiciona coluna; nao altera nenhum lancamento. Rodar ANTES de publicar o app.

begin;

alter table public.extra_revenues add column if not exists receipt_match jsonb;

alter table public.extra_revenues drop constraint if exists extra_revenues_receipt_match_check;
alter table public.extra_revenues add constraint extra_revenues_receipt_match_check check (
  receipt_match is null or coalesce(
    receipt_match->>'status' in ('same', 'different')
    and receipt_match->>'sourceType' in ('surgery', 'consultation')
    and receipt_match->>'sourceId' ~* '^[0-9a-f-]{36}$', false)
);

create or replace function public.guard_extra_revenue_receipt_match()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_current jsonb;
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
  if auth.uid() is not null and not public.finance_role_can_manage() then
    raise exception 'Somente a gestao financeira confirma pagamentos repetidos.' using errcode = '42501';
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

revoke all on function public.guard_extra_revenue_receipt_match() from public, anon, authenticated;

drop trigger if exists trg_extra_revenues_receipt_match on public.extra_revenues;
create trigger trg_extra_revenues_receipt_match
before insert or update of receipt_match on public.extra_revenues
for each row execute function public.guard_extra_revenue_receipt_match();

commit;
