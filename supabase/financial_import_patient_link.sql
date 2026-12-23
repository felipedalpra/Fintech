-- Spec: docs/superpowers/plans/2026-12-23-recebimentos-importados-na-ficha.md
-- A aprovacao da planilha passa a gravar, na MESMA transacao, o paciente confirmado na revisao
-- (extra_revenues.patient_id e financial_entries.party_id). Sem paciente no payload o resultado e
-- identico ao de financial_import_atomic_approval.sql: o app antigo continua funcionando.
-- Rodar DEPOIS de financial_import_atomic_approval.sql e ANTES de publicar o app.

begin;

create or replace function public.approve_financial_import_lines(
  p_batch_id uuid,
  p_items jsonb
)
returns table(
  approved_line_id uuid,
  approved_source_id uuid,
  approved_collection text,
  source_created boolean
)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_actor uuid := auth.uid();
  v_owner uuid := public.data_owner_id();
  v_batch public.financial_import_batches%rowtype;
  v_line public.financial_import_lines%rowtype;
  v_item jsonb;
  v_record jsonb;
  v_line_id uuid;
  v_source_id uuid;
  v_collection text;
  v_chart_account_id uuid;
  v_patient_id uuid;
  v_competence_date date;
  v_category text;
  v_cost_center text;
  v_origin_label text;
  v_entry_id uuid;
  v_source_type text;
  v_direction text;
  v_party_type text;
  v_inserted integer;
  v_seen uuid[] := array[]::uuid[];
  v_approved_count integer := 0;
begin
  if v_actor is null or v_owner is null or not public.finance_role_can_manage() then
    raise exception 'Acesso financeiro nao autorizado.' using errcode = '42501';
  end if;
  if p_batch_id is null or jsonb_typeof(p_items) <> 'array' then
    raise exception 'Lote ou linhas de importacao invalidos.' using errcode = '22023';
  end if;
  if jsonb_array_length(p_items) < 1 or jsonb_array_length(p_items) > 50 then
    raise exception 'Cada aprovacao deve conter entre 1 e 50 linhas.' using errcode = '22023';
  end if;

  select * into v_batch
  from public.financial_import_batches
  where id = p_batch_id
    and user_id = v_owner
    and archived_at is null
    and status in ('reviewing', 'ready')
  for update;

  if not found then
    raise exception 'Lote fora do escopo da clinica ou indisponivel.' using errcode = '42501';
  end if;

  for v_item in select value from jsonb_array_elements(p_items)
  loop
    begin
      v_line_id := (v_item->>'line_id')::uuid;
      v_source_id := (v_item->>'source_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'Identificador de linha ou origem invalido.' using errcode = '22023';
    end;
    v_collection := v_item->>'collection';
    v_record := v_item->'record';

    if v_line_id is null or v_source_id is null or v_record is null
       or v_collection not in ('extraRevenues', 'expenses') then
      raise exception 'Payload de aprovacao incompleto.' using errcode = '22023';
    end if;
    if v_line_id = any(v_seen) then
      raise exception 'A mesma linha foi enviada duas vezes no bloco.' using errcode = '22023';
    end if;
    v_seen := array_append(v_seen, v_line_id);

    select * into v_line
    from public.financial_import_lines
    where batch_id = p_batch_id
      and id = v_line_id
      and user_id = v_owner
      and archived_at is null
    for update;

    if not found then
      raise exception 'Linha de importacao fora do escopo da clinica.' using errcode = '42501';
    end if;
    if v_line.source_id is distinct from v_source_id then
      raise exception 'A origem informada nao pertence a esta linha.' using errcode = '22023';
    end if;
    if v_line.review_status = 'rejected' then
      raise exception 'Linha rejeitada precisa ser reaberta antes da aprovacao.' using errcode = '22023';
    end if;
    if (v_line.amount > 0 and v_collection <> 'extraRevenues')
       or (v_line.amount < 0 and v_collection <> 'expenses') then
      raise exception 'O tipo da origem nao corresponde ao sinal do lancamento.' using errcode = '22023';
    end if;

    v_source_type := case when v_collection = 'extraRevenues' then 'extra_revenue' else 'expense' end;
    v_direction := case when v_collection = 'extraRevenues' then 'receivable' else 'payable' end;
    v_party_type := case when v_collection = 'extraRevenues' then 'other' else 'supplier' end;

    -- Retry e aba antiga sao leitura idempotente: depois de aprovada, a linha nunca regrava a
    -- origem, o titulo ou a parcela com um snapshot possivelmente defasado do navegador.
    if v_line.review_status = 'approved' then
      if not (
        (v_collection = 'extraRevenues' and exists (
          select 1 from public.extra_revenues source
          where source.id = v_source_id and source.user_id = v_owner and source.archived_at is null
        )) or
        (v_collection = 'expenses' and exists (
          select 1 from public.expenses source
          where source.id = v_source_id and source.user_id = v_owner and source.archived_at is null
        ))
      ) or not exists (
        select 1
        from public.financial_entries entry
        join public.financial_installments installment
          on installment.financial_entry_id = entry.id
         and installment.user_id = v_owner
         and installment.archived_at is null
        where entry.user_id = v_owner
          and entry.source_type = v_source_type
          and entry.source_id = v_source_id
          and entry.source_component = 'revenue'
          and entry.archived_at is null
      ) then
        raise exception 'Linha aprovada possui persistencia financeira incompleta; nenhuma regravacao foi feita.'
          using errcode = '40001';
      end if;

      approved_line_id := v_line_id;
      approved_source_id := v_source_id;
      approved_collection := v_collection;
      source_created := false;
      v_approved_count := v_approved_count + 1;
      return next;
      continue;
    end if;

    begin
      v_chart_account_id := nullif(v_record->>'chartAccountId', '')::uuid;
      -- Paciente so existe em entrada; despesa com esse campo e ignorada.
      v_patient_id := case when v_collection = 'extraRevenues'
        then nullif(v_record->>'patientId', '')::uuid else null end;
      v_competence_date := coalesce(nullif(v_record->>'competenceDate', '')::date, v_line.posted_date);
    exception when invalid_text_representation or datetime_field_overflow then
      raise exception 'Plano de contas ou competencia invalido.' using errcode = '22023';
    end;

    if v_patient_id is not null and not exists (
      select 1 from public.patients patient
      where patient.id = v_patient_id and patient.user_id = v_owner
    ) then
      raise exception 'Paciente fora do escopo da clinica.' using errcode = '42501';
    end if;

    if v_chart_account_id is not null and not exists (
      select 1 from public.chart_accounts account
      where account.id = v_chart_account_id
        and account.user_id = v_owner
        and account.is_active is not false
    ) then
      raise exception 'Plano de contas fora do escopo da clinica.' using errcode = '42501';
    end if;
    if v_chart_account_id is not null and not exists (
      select 1 from public.chart_accounts account
      where account.id = v_chart_account_id
        and account.user_id = v_owner
        and account.is_active is not false
        and account.node_type = 'account'
        and (
          (v_direction = 'receivable' and account.nature in ('revenue', 'financial_revenue', 'unclassified'))
          or
          (v_direction = 'payable' and account.nature in (
            'revenue_deduction', 'direct_cost', 'operating_expense', 'depreciation',
            'financial_expense', 'income_tax', 'unclassified'
          ))
        )
    ) then
      raise exception 'Plano de contas incompativel com o tipo do lancamento.' using errcode = '22023';
    end if;

    v_category := left(coalesce(nullif(btrim(v_record->>'category'), ''),
      case when v_line.amount > 0 then 'outras_receitas' else 'outros' end), 160);
    v_cost_center := nullif(left(btrim(coalesce(v_record->>'costCenter', '')), 160), '');
    v_origin_label := format('Importacao %s · linha %s', v_batch.file_name, v_line.line_index);

    if v_collection = 'extraRevenues' then
      insert into public.extra_revenues (
        id, user_id, description, category, value, date, received_date, status,
        competence_date, due_date, cost_center, origin_label, chart_account_id,
        patient_id, is_financial_import, archived_at
      ) values (
        v_source_id, v_owner, coalesce(nullif(btrim(v_line.description), ''), 'Receita importada'),
        v_category, abs(v_line.amount), v_line.posted_date, v_line.posted_date, 'recebido',
        v_competence_date, v_line.posted_date, v_cost_center, v_origin_label,
        v_chart_account_id, v_patient_id, true, null
      )
      on conflict (id) do nothing;
      get diagnostics v_inserted = row_count;
      if v_inserted = 0 and not exists (
        select 1 from public.extra_revenues
        where id = v_source_id and user_id = v_owner
      ) then
        raise exception 'Identificador da origem ja pertence a outra clinica.' using errcode = '23505';
      end if;
    else
      insert into public.expenses (
        id, user_id, description, category, value, due_date, payment_date, status,
        competence_date, cost_center, origin_label, chart_account_id,
        is_financial_import, archived_at
      ) values (
        v_source_id, v_owner, coalesce(nullif(btrim(v_line.description), ''), 'Despesa importada'),
        v_category, abs(v_line.amount), v_line.posted_date, v_line.posted_date, 'pago',
        v_competence_date, v_cost_center, v_origin_label, v_chart_account_id, true, null
      )
      on conflict (id) do nothing;
      get diagnostics v_inserted = row_count;
      if v_inserted = 0 and not exists (
        select 1 from public.expenses
        where id = v_source_id and user_id = v_owner
      ) then
        raise exception 'Identificador da origem ja pertence a outra clinica.' using errcode = '23505';
      end if;
    end if;

    -- A origem operacional e o razao precisam confirmar juntos. Sem estas duas escritas, a tela
    -- poderia somar a origem em memoria enquanto auditorias/relatorios relacionais ainda nao a
    -- encontrassem no titulo e na parcela canonicos.
    insert into public.financial_entries (
      user_id, direction, source_type, source_id, source_component, description,
      party_type, party_id, party_name_snapshot, category, cost_center, origin_label, chart_account_id,
      competence_date, issue_date, total_amount, status, archived_at, updated_at
    ) values (
      v_owner, v_direction, v_source_type, v_source_id, 'revenue',
      coalesce(nullif(btrim(v_line.description), ''), case when v_line.amount > 0 then 'Receita importada' else 'Despesa importada' end),
      case when v_patient_id is not null then 'patient' else v_party_type end, v_patient_id, coalesce(nullif(btrim(v_line.description), ''), ''), v_category, v_cost_center,
      v_origin_label, v_chart_account_id, v_competence_date, v_line.posted_date,
      abs(v_line.amount), 'paid', null, timezone('utc', now())
    )
    on conflict (user_id, source_type, source_id, source_component) do update
    set direction = excluded.direction,
        description = excluded.description,
        party_type = excluded.party_type,
        party_id = excluded.party_id,
        party_name_snapshot = excluded.party_name_snapshot,
        category = excluded.category,
        cost_center = excluded.cost_center,
        origin_label = excluded.origin_label,
        chart_account_id = excluded.chart_account_id,
        competence_date = excluded.competence_date,
        issue_date = excluded.issue_date,
        total_amount = excluded.total_amount,
        status = excluded.status,
        archived_at = null,
        updated_at = excluded.updated_at
    returning id into v_entry_id;

    insert into public.financial_installments (
      user_id, financial_entry_id, installment_number, amount, paid_amount, due_date,
      settlement_date, payment_method, fees_amount, interest_amount, discount_amount,
      status, archived_at, updated_at
    ) values (
      v_owner, v_entry_id, 1, abs(v_line.amount), abs(v_line.amount), v_line.posted_date,
      v_line.posted_date, null, 0, 0, 0, 'paid', null, timezone('utc', now())
    )
    on conflict (financial_entry_id, installment_number) do update
    set amount = excluded.amount,
        paid_amount = excluded.paid_amount,
        due_date = excluded.due_date,
        settlement_date = excluded.settlement_date,
        status = excluded.status,
        archived_at = null,
        updated_at = excluded.updated_at;

    update public.financial_import_lines
    set review_status = 'approved',
        reviewed_by = v_actor,
        reviewed_at = coalesce(reviewed_at, timezone('utc', now()))
    where batch_id = p_batch_id
      and id = v_line_id
      and source_id = v_source_id
      and user_id = v_owner;

    if not found then
      raise exception 'O banco nao confirmou o progresso da linha.' using errcode = '40001';
    end if;

    approved_line_id := v_line_id;
    approved_source_id := v_source_id;
    approved_collection := v_collection;
    source_created := v_inserted = 1;
    v_approved_count := v_approved_count + 1;
    return next;
  end loop;

  insert into public.audit_logs(user_id, actor_id, action, entity_type, entity_id, details)
  values (
    v_owner,
    v_actor,
    'approve_financial_import_lines',
    'financial_import_batch',
    p_batch_id,
    jsonb_build_object('approved_count', v_approved_count, 'line_ids', to_jsonb(v_seen))
  );
end
$$;

revoke all on function public.approve_financial_import_lines(uuid, jsonb) from public, anon;
grant execute on function public.approve_financial_import_lines(uuid, jsonb) to authenticated;

commit;
