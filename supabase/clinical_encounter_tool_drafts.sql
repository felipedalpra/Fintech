-- Preserva rascunhos de ferramentas diferentes no mesmo autosave.
-- Migration aditiva para instalações que já aplicaram clinical_encounters_foundation.sql.
-- Não altera registros existentes: apenas atualiza a RPC de merge do draft.

begin;

create or replace function public.save_clinical_encounter(
  p_encounter_id uuid,
  p_patch jsonb,
  p_request_id uuid,
  p_expected_version bigint default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  owner_id uuid := public.data_owner_id();
  encounter_row public.clinical_encounters%rowtype;
  next_draft jsonb;
  next_version bigint;
  existing_revision public.clinical_encounter_revisions%rowtype;
begin
  if auth.uid() is null or not public.has_clinical_access() then
    raise exception 'Acesso clinico nao autorizado.' using errcode = '42501';
  end if;
  if p_encounter_id is null or p_request_id is null or jsonb_typeof(p_patch) <> 'object' then
    raise exception 'Atendimento, requisicao e alteracao JSON sao obrigatorios.' using errcode = '22023';
  end if;

  select * into existing_revision
  from public.clinical_encounter_revisions
  where user_id = owner_id and request_id = p_request_id;
  if found then
    select * into encounter_row from public.clinical_encounters where id = existing_revision.encounter_id and user_id = owner_id;
    return public.clinical_encounter_payload(encounter_row);
  end if;

  select * into encounter_row
  from public.clinical_encounters
  where id = p_encounter_id and user_id = owner_id
  for update;
  if not found then
    raise exception 'Atendimento clinico nao encontrado.' using errcode = '42501';
  end if;
  if encounter_row.status not in ('active', 'paused') then
    raise exception 'Atendimento clinico nao esta aberto para edicao.' using errcode = '55000';
  end if;
  if p_expected_version is not null and p_expected_version <> encounter_row.version then
    raise exception 'O atendimento foi alterado em outra sessao; recarregue o rascunho antes de salvar.' using errcode = '40001';
  end if;

  next_draft := encounter_row.draft || p_patch;
  if p_patch ? 'toolDrafts' and jsonb_typeof(p_patch->'toolDrafts') = 'object' then
    next_draft := next_draft || jsonb_build_object(
      'toolDrafts',
      coalesce(encounter_row.draft->'toolDrafts', '{}'::jsonb) || (p_patch->'toolDrafts')
    );
  end if;
  next_version := encounter_row.version + 1;
  update public.clinical_encounters
  set draft = next_draft,
      version = next_version,
      status = 'active',
      last_saved_by = auth.uid(),
      last_saved_at = timezone('utc', now()),
      updated_at = timezone('utc', now())
  where id = encounter_row.id;

  insert into public.clinical_encounter_revisions(user_id, encounter_id, version, draft, saved_by, request_id)
  values (owner_id, encounter_row.id, next_version, next_draft, auth.uid(), p_request_id);
  insert into public.clinical_encounter_events(user_id, encounter_id, event_type, actor_id, version, metadata, request_id)
  values (owner_id, encounter_row.id, 'autosaved', auth.uid(), next_version,
    jsonb_build_object('keys', (select coalesce(jsonb_agg(keys.key), '[]'::jsonb) from jsonb_object_keys(p_patch) as keys(key))), p_request_id);

  select * into encounter_row from public.clinical_encounters where id = encounter_row.id;
  return public.clinical_encounter_payload(encounter_row);
end;
$$;

revoke all on function public.save_clinical_encounter(uuid, jsonb, uuid, bigint) from public, anon;
grant execute on function public.save_clinical_encounter(uuid, jsonb, uuid, bigint) to authenticated;

commit;
