-- Spec: docs/superpowers/plans/2026-12-23-abater-extrato-cirurgia.md
-- Protege o abatimento de uma entrada do extrato em cirurgia. Nao altera nenhum lancamento.
-- Rodar DEPOIS de extra_revenue_receipt_match.sql e ANTES de publicar o app.

begin;

create or replace function public.guard_extra_revenue_surgery_settlement()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_surgery uuid;
begin
  -- Tirar a entrada do financeiro deixaria a cirurgia paga por um dinheiro que nao existe mais.
  if old.archived_at is null and new.archived_at is not null
     and old.receipt_match->>'createdReceipt' = 'true' then
    raise exception 'Esta entrada foi abatida de uma cirurgia. Desfaca o abatimento na ficha do paciente antes de remover.' using errcode = '55000';
  end if;

  if new.receipt_match is distinct from old.receipt_match
     and 'true' in (coalesce(new.receipt_match->>'createdReceipt', ''), coalesce(old.receipt_match->>'createdReceipt', '')) then
    v_surgery := coalesce(
      case when new.receipt_match->>'createdReceipt' = 'true' then new.receipt_match->>'sourceId' end,
      old.receipt_match->>'sourceId')::uuid;
    if not exists (select 1 from public.surgeries where id = v_surgery and user_id = new.user_id) then
      raise exception 'Cirurgia fora do escopo da clinica.' using errcode = '42501';
    end if;
    -- O abatimento renumera as parcelas; conciliacao e cobranca apontam para o numero antigo.
    if exists (
      select 1
      from public.financial_entries entry
      join public.financial_installments installment on installment.financial_entry_id = entry.id
      where entry.user_id = new.user_id and entry.source_type = 'surgery' and entry.source_id = v_surgery
        and entry.source_component = 'revenue'
        and (exists (select 1 from public.bank_reconciliations reconciliation
               where reconciliation.financial_installment_id = installment.id and reconciliation.reversed_at is null)
          or exists (select 1 from public.billing_charges charge
               where charge.financial_installment_id = installment.id and charge.status not in ('canceled', 'refunded', 'failed')))
    ) then
      raise exception 'Esta cirurgia tem conciliacao bancaria ou cobranca ativa. Desfaca esse vinculo antes.' using errcode = '55000';
    end if;
  end if;
  return new;
end
$$;

revoke all on function public.guard_extra_revenue_surgery_settlement() from public, anon, authenticated;

drop trigger if exists trg_extra_revenues_surgery_settlement on public.extra_revenues;
create trigger trg_extra_revenues_surgery_settlement
before update of receipt_match, archived_at on public.extra_revenues
for each row execute function public.guard_extra_revenue_surgery_settlement();

commit;
