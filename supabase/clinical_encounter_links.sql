-- Vincula os registros clinicos canonicos ao atendimento sem duplicar entidades.
-- Executar depois de clinical_encounters_foundation.sql e das migrations dos
-- respectivos modulos clinicos.

begin;

create table if not exists public.clinical_encounter_links (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete restrict,
  encounter_id uuid not null references public.clinical_encounters(id) on delete restrict,
  patient_id uuid not null references public.patients(id) on delete restrict,
  source_type text not null check (source_type in (
    'medical_record',
    'anamnesis',
    'clinical_document',
    'treatment_plan',
    'treatment_session',
    'clinical_asset'
  )),
  source_id uuid not null,
  linked_by uuid not null references auth.users(id) on delete restrict,
  request_id uuid not null,
  linked_at timestamptz not null default timezone('utc', now()),
  unique (user_id, encounter_id, source_type, source_id),
  unique (user_id, request_id)
);

create index if not exists idx_clinical_encounter_links_encounter
  on public.clinical_encounter_links(user_id, encounter_id, linked_at desc);

create index if not exists idx_clinical_encounter_links_source
  on public.clinical_encounter_links(user_id, source_type, source_id);

alter table public.clinical_encounter_links enable row level security;

drop policy if exists "Clinical encounter links authorized read"
on public.clinical_encounter_links;

create policy "Clinical encounter links authorized read"
on public.clinical_encounter_links
for select to authenticated
using (user_id = public.data_owner_id() and public.has_clinical_access());

revoke insert, update, delete on public.clinical_encounter_links from anon, authenticated;
grant select on public.clinical_encounter_links to authenticated;

create or replace function public.link_clinical_encounter_source(
  p_encounter_id uuid,
  p_source_type text,
  p_source_id uuid,
  p_request_id uuid
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  owner_id uuid := public.data_owner_id();
  encounter_row public.clinical_encounters%rowtype;
  existing public.clinical_encounter_links%rowtype;
  source_patient_id uuid;
  link_id uuid;
begin
  if auth.uid() is null or not public.has_clinical_access() then
    raise exception 'Acesso clinico nao autorizado.' using errcode = '42501';
  end if;

  if p_encounter_id is null
     or p_source_type is null
     or p_source_id is null
     or p_request_id is null then
    raise exception 'Atendimento, origem e requisicao sao obrigatorios.' using errcode = '22023';
  end if;

  select * into encounter_row
  from public.clinical_encounters
  where id = p_encounter_id
    and user_id = owner_id;

  if not found then
    raise exception 'Atendimento clinico nao encontrado.' using errcode = '42501';
  end if;

  if encounter_row.status not in ('active', 'paused') then
    raise exception 'Nao e possivel vincular registros a um atendimento finalizado.' using errcode = '55000';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(
    owner_id::text || ':clinical-encounter-link:' || p_encounter_id::text || ':' ||
      p_source_type || ':' || p_source_id::text,
    43
  ));

  select * into existing
  from public.clinical_encounter_links
  where user_id = owner_id
    and request_id = p_request_id;

  if found then
    if existing.encounter_id <> p_encounter_id
       or existing.source_type <> p_source_type
       or existing.source_id <> p_source_id then
      raise exception 'Identificador de requisicao reutilizado com origem diferente.' using errcode = '22023';
    end if;
    return existing.id;
  end if;

  if p_source_type = 'medical_record' then
    select mr.patient_id into source_patient_id
    from public.medical_records mr
    where mr.id = p_source_id and mr.user_id = owner_id;
  elsif p_source_type = 'anamnesis' then
    select ca.patient_id into source_patient_id
    from public.clinical_anamneses ca
    where ca.id = p_source_id and ca.user_id = owner_id;
  elsif p_source_type = 'clinical_document' then
    select cd.patient_id into source_patient_id
    from public.clinical_documents cd
    where cd.id = p_source_id and cd.user_id = owner_id;
  elsif p_source_type = 'treatment_plan' then
    select ctp.patient_id into source_patient_id
    from public.clinical_treatment_plans ctp
    where ctp.id = p_source_id and ctp.user_id = owner_id;
  elsif p_source_type = 'treatment_session' then
    select cts.patient_id into source_patient_id
    from public.clinical_treatment_sessions cts
    where cts.id = p_source_id and cts.user_id = owner_id;
  elsif p_source_type = 'clinical_asset' then
    select asset.patient_id into source_patient_id
    from public.clinical_assets asset
    where asset.id = p_source_id and asset.user_id = owner_id;
  else
    raise exception 'Tipo de registro clinico invalido.' using errcode = '22023';
  end if;

  if source_patient_id is null then
    raise exception 'Registro clinico fora do escopo da clinica.' using errcode = '42501';
  end if;

  if source_patient_id is distinct from encounter_row.patient_id then
    raise exception 'O registro clinico pertence a outro paciente.' using errcode = '42501';
  end if;

  select id into link_id
  from public.clinical_encounter_links
  where user_id = owner_id
    and encounter_id = p_encounter_id
    and source_type = p_source_type
    and source_id = p_source_id;

  if link_id is not null then
    return link_id;
  end if;

  insert into public.clinical_encounter_links(
    user_id,
    encounter_id,
    patient_id,
    source_type,
    source_id,
    linked_by,
    request_id
  )
  values (
    owner_id,
    p_encounter_id,
    encounter_row.patient_id,
    p_source_type,
    p_source_id,
    auth.uid(),
    p_request_id
  )
  returning id into link_id;

  return link_id;
end;
$$;

revoke all on function public.link_clinical_encounter_source(uuid, text, uuid, uuid)
from public, anon;

grant execute on function public.link_clinical_encounter_source(uuid, text, uuid, uuid)
to authenticated;

commit;
