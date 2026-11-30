-- Fundacao do ciclo de vida do atendimento clinico.
-- Executar depois de access_control_schema.sql, patients_schema.sql e
-- clinical_record_foundation_schema.sql.
--
-- Esta migration e aditiva: nao reescreve consultas, cirurgias, prontuarios ou
-- documentos existentes. O atendimento referencia a agenda quando houver um
-- compromisso, e guarda somente o rascunho/contexto ainda nao consolidado.

begin;

create extension if not exists pgcrypto;

create table if not exists public.clinical_encounters (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete restrict,
  patient_id uuid not null references public.patients(id) on delete restrict,
  source_type text not null default 'standalone'
    check (source_type in ('consultation', 'surgery', 'standalone')),
  source_id uuid,
  status text not null default 'active'
    check (status in ('active', 'paused', 'finalized', 'cancelled')),
  draft jsonb not null default '{}'::jsonb
    check (jsonb_typeof(draft) = 'object'),
  version bigint not null default 0 check (version >= 0),
  started_by uuid not null references auth.users(id) on delete restrict,
  last_saved_by uuid references auth.users(id) on delete restrict,
  finalized_by uuid references auth.users(id) on delete restrict,
  started_at timestamptz not null default timezone('utc', now()),
  last_saved_at timestamptz not null default timezone('utc', now()),
  finalized_at timestamptz,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  request_id uuid not null,
  unique (user_id, request_id),
  constraint clinical_encounters_source_required
    check ((source_type = 'standalone' and source_id is null)
      or (source_type <> 'standalone' and source_id is not null)),
  constraint clinical_encounters_finalization_consistent
    check ((status = 'finalized') = (finalized_at is not null and finalized_by is not null))
);

-- Um compromisso da agenda nao pode abrir dois atendimentos simultaneos.
create unique index if not exists idx_clinical_encounters_open_source
  on public.clinical_encounters(user_id, source_type, source_id)
  where source_id is not null and status in ('active', 'paused');

-- Para uma ficha aberta sem compromisso, evita duas sessoes concorrentes do
-- mesmo paciente. Depois de finalizado, um novo atendimento pode ser iniciado.
create unique index if not exists idx_clinical_encounters_open_standalone
  on public.clinical_encounters(user_id, patient_id)
  where source_type = 'standalone' and status in ('active', 'paused');

create index if not exists idx_clinical_encounters_patient_history
  on public.clinical_encounters(user_id, patient_id, started_at desc);

create table if not exists public.clinical_encounter_revisions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete restrict,
  encounter_id uuid not null references public.clinical_encounters(id) on delete restrict,
  version bigint not null check (version > 0),
  draft jsonb not null check (jsonb_typeof(draft) = 'object'),
  saved_by uuid not null references auth.users(id) on delete restrict,
  request_id uuid not null,
  saved_at timestamptz not null default timezone('utc', now()),
  unique (user_id, request_id),
  unique (encounter_id, version)
);

create index if not exists idx_clinical_encounter_revisions_history
  on public.clinical_encounter_revisions(encounter_id, version desc);

create table if not exists public.clinical_encounter_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete restrict,
  encounter_id uuid not null references public.clinical_encounters(id) on delete restrict,
  event_type text not null
    check (event_type in ('started', 'resumed', 'autosaved', 'finalized', 'cancelled')),
  actor_id uuid references auth.users(id) on delete set null,
  version bigint,
  metadata jsonb not null default '{}'::jsonb
    check (jsonb_typeof(metadata) = 'object'),
  request_id uuid not null,
  occurred_at timestamptz not null default timezone('utc', now()),
  unique (user_id, request_id)
);

create index if not exists idx_clinical_encounter_events_history
  on public.clinical_encounter_events(encounter_id, occurred_at desc);

alter table public.clinical_encounters enable row level security;
alter table public.clinical_encounter_revisions enable row level security;
alter table public.clinical_encounter_events enable row level security;

drop policy if exists "Clinical encounters authorized read" on public.clinical_encounters;
create policy "Clinical encounters authorized read"
on public.clinical_encounters
for select to authenticated
using (user_id = public.data_owner_id() and public.has_clinical_access());

drop policy if exists "Clinical encounter revisions authorized read" on public.clinical_encounter_revisions;
create policy "Clinical encounter revisions authorized read"
on public.clinical_encounter_revisions
for select to authenticated
using (user_id = public.data_owner_id() and public.has_clinical_access());

drop policy if exists "Clinical encounter events authorized read" on public.clinical_encounter_events;
create policy "Clinical encounter events authorized read"
on public.clinical_encounter_events
for select to authenticated
using (user_id = public.data_owner_id() and public.has_clinical_access());

revoke insert, update, delete on public.clinical_encounters from anon, authenticated;
revoke insert, update, delete on public.clinical_encounter_revisions from anon, authenticated;
revoke insert, update, delete on public.clinical_encounter_events from anon, authenticated;
grant select on public.clinical_encounters to authenticated;
grant select on public.clinical_encounter_revisions to authenticated;
grant select on public.clinical_encounter_events to authenticated;

create or replace function public.prevent_clinical_encounter_history_mutation()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  raise exception 'Historico do atendimento clinico e imutavel.' using errcode = '55000';
end;
$$;

drop trigger if exists trg_clinical_encounter_revisions_immutable on public.clinical_encounter_revisions;
create trigger trg_clinical_encounter_revisions_immutable
before update or delete on public.clinical_encounter_revisions
for each row execute function public.prevent_clinical_encounter_history_mutation();

drop trigger if exists trg_clinical_encounter_events_immutable on public.clinical_encounter_events;
create trigger trg_clinical_encounter_events_immutable
before update or delete on public.clinical_encounter_events
for each row execute function public.prevent_clinical_encounter_history_mutation();

create or replace function public.clinical_encounter_payload(p_encounter public.clinical_encounters)
returns jsonb
language sql
stable
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'id', p_encounter.id,
    'user_id', p_encounter.user_id,
    'patient_id', p_encounter.patient_id,
    'source_type', p_encounter.source_type,
    'source_id', p_encounter.source_id,
    'status', p_encounter.status,
    'draft', p_encounter.draft,
    'version', p_encounter.version,
    'started_at', p_encounter.started_at,
    'last_saved_at', p_encounter.last_saved_at,
    'finalized_at', p_encounter.finalized_at
  );
$$;

revoke all on function public.clinical_encounter_payload(public.clinical_encounters) from public, anon;

create or replace function public.start_or_resume_clinical_encounter(
  p_patient_id uuid,
  p_source_type text default 'standalone',
  p_source_id uuid default null,
  p_request_id uuid default gen_random_uuid(),
  p_initial_state jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  owner_id uuid := public.data_owner_id();
  existing public.clinical_encounters%rowtype;
  linked_patient_id uuid;
  resumed boolean := false;
begin
  if auth.uid() is null or not public.has_clinical_access() then
    raise exception 'Acesso clinico nao autorizado.' using errcode = '42501';
  end if;
  if p_patient_id is null or p_request_id is null then
    raise exception 'Paciente e identificador da requisicao sao obrigatorios.' using errcode = '22023';
  end if;
  if p_source_type not in ('consultation', 'surgery', 'standalone') then
    raise exception 'Origem do atendimento invalida.' using errcode = '22023';
  end if;
  if (p_source_type = 'standalone' and p_source_id is not null)
     or (p_source_type <> 'standalone' and p_source_id is null) then
    raise exception 'A origem do atendimento nao corresponde ao identificador informado.' using errcode = '22023';
  end if;
  if jsonb_typeof(coalesce(p_initial_state, '{}'::jsonb)) <> 'object' then
    raise exception 'O estado inicial do atendimento deve ser um objeto JSON.' using errcode = '22023';
  end if;
  if not exists (select 1 from public.patients p where p.id = p_patient_id and p.user_id = owner_id) then
    raise exception 'Paciente fora do escopo da clinica.' using errcode = '42501';
  end if;

  if p_source_type = 'consultation' then
    select c.patient_id into linked_patient_id
    from public.consultations c
    where c.id = p_source_id and c.user_id = owner_id;
  elsif p_source_type = 'surgery' then
    select s.patient_id into linked_patient_id
    from public.surgeries s
    where s.id = p_source_id and s.user_id = owner_id;
  end if;

  if p_source_type <> 'standalone' and linked_patient_id is distinct from p_patient_id then
    raise exception 'O compromisso nao pertence ao paciente informado.' using errcode = '42501';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(
    owner_id::text || ':clinical-encounter:' ||
      coalesce(p_source_type || ':' || p_source_id::text, 'standalone:' || p_patient_id::text), 31));

  select * into existing
  from public.clinical_encounters
  where user_id = owner_id and request_id = p_request_id;
  if found then
    return jsonb_build_object('encounter', public.clinical_encounter_payload(existing), 'resumed', false);
  end if;

  select * into existing
  from public.clinical_encounters
  where user_id = owner_id
    and patient_id = p_patient_id
    and source_type = p_source_type
    and source_id is not distinct from p_source_id
    and status in ('active', 'paused')
  order by started_at desc
  limit 1
  for update;

  if found then
    update public.clinical_encounters
    set status = 'active', last_saved_by = auth.uid(), updated_at = timezone('utc', now())
    where id = existing.id;
    select * into existing from public.clinical_encounters where id = existing.id;
    insert into public.clinical_encounter_events(user_id, encounter_id, event_type, actor_id, version, request_id)
    values (owner_id, existing.id, 'resumed', auth.uid(), existing.version, p_request_id);
    resumed := true;
  else
    insert into public.clinical_encounters(
      user_id, patient_id, source_type, source_id, draft, started_by, last_saved_by, request_id
    ) values (
      owner_id, p_patient_id, p_source_type, p_source_id,
      coalesce(p_initial_state, '{}'::jsonb), auth.uid(), auth.uid(), p_request_id
    ) returning * into existing;
    insert into public.clinical_encounter_events(user_id, encounter_id, event_type, actor_id, version, request_id)
    values (owner_id, existing.id, 'started', auth.uid(), existing.version, p_request_id);
  end if;

  return jsonb_build_object('encounter', public.clinical_encounter_payload(existing), 'resumed', resumed);
end;
$$;

revoke all on function public.start_or_resume_clinical_encounter(uuid, text, uuid, uuid, jsonb) from public, anon;
grant execute on function public.start_or_resume_clinical_encounter(uuid, text, uuid, uuid, jsonb) to authenticated;

create or replace function public.get_clinical_encounter(p_encounter_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  owner_id uuid := public.data_owner_id();
  encounter_row public.clinical_encounters%rowtype;
begin
  if auth.uid() is null or not public.has_clinical_access() then
    raise exception 'Acesso clinico nao autorizado.' using errcode = '42501';
  end if;
  select * into encounter_row
  from public.clinical_encounters
  where id = p_encounter_id and user_id = owner_id;
  if not found then
    raise exception 'Atendimento clinico nao encontrado.' using errcode = '42501';
  end if;
  return public.clinical_encounter_payload(encounter_row);
end;
$$;

revoke all on function public.get_clinical_encounter(uuid) from public, anon;
grant execute on function public.get_clinical_encounter(uuid) to authenticated;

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

create or replace function public.finalize_clinical_encounter(p_encounter_id uuid, p_request_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  owner_id uuid := public.data_owner_id();
  encounter_row public.clinical_encounters%rowtype;
  existing_event public.clinical_encounter_events%rowtype;
begin
  if auth.uid() is null or not public.has_clinical_access() then
    raise exception 'Acesso clinico nao autorizado.' using errcode = '42501';
  end if;
  if p_encounter_id is null or p_request_id is null then
    raise exception 'Atendimento e requisicao sao obrigatorios.' using errcode = '22023';
  end if;
  select * into existing_event
  from public.clinical_encounter_events
  where user_id = owner_id and request_id = p_request_id;
  if found then
    select * into encounter_row from public.clinical_encounters where id = existing_event.encounter_id and user_id = owner_id;
    return public.clinical_encounter_payload(encounter_row);
  end if;
  select * into encounter_row
  from public.clinical_encounters
  where id = p_encounter_id and user_id = owner_id
  for update;
  if not found then
    raise exception 'Atendimento clinico nao encontrado.' using errcode = '42501';
  end if;
  if encounter_row.status = 'finalized' then
    return public.clinical_encounter_payload(encounter_row);
  end if;
  if encounter_row.status not in ('active', 'paused') then
    raise exception 'Atendimento clinico nao esta aberto para finalizacao.' using errcode = '55000';
  end if;

  update public.clinical_encounters
  set status = 'finalized', finalized_by = auth.uid(), finalized_at = timezone('utc', now()),
      last_saved_by = auth.uid(), last_saved_at = timezone('utc', now()), updated_at = timezone('utc', now())
  where id = encounter_row.id;
  insert into public.clinical_encounter_events(user_id, encounter_id, event_type, actor_id, version, request_id)
  values (owner_id, encounter_row.id, 'finalized', auth.uid(), encounter_row.version, p_request_id);
  select * into encounter_row from public.clinical_encounters where id = encounter_row.id;
  return public.clinical_encounter_payload(encounter_row);
end;
$$;

revoke all on function public.finalize_clinical_encounter(uuid, uuid) from public, anon;
grant execute on function public.finalize_clinical_encounter(uuid, uuid) to authenticated;

commit;
