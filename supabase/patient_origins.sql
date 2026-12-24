-- Spec: docs/superpowers/plans/2026-12-24-origem-dos-pacientes.md
-- Como cada pessoa (paciente ou lead) conheceu a clínica, quem indicou e há quanto tempo seguia.
-- Uma linha por pessoa. Aditivo e idempotente; nada existente é alterado.
-- Rodar DEPOIS de crm_contacts_schema.sql, crm_manual_lead.sql e meta. ANTES de publicar o app.

begin;
set local lock_timeout = '5s';

create table if not exists public.patient_origins (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  patient_id uuid unique references public.patients(id) on delete cascade,
  contact_id uuid unique references public.crm_contacts(id) on delete cascade,
  source text check (source in ('indicacao','instagram','google','facebook','site','anuncio','outro')),
  source_detail text,
  channel text check (channel in ('whatsapp','direct','telefone','presencial','site','outro')),
  referred_by_patient_id uuid references public.patients(id) on delete set null,
  referred_by_name text,
  followed_for text check (followed_for in ('menos_1m','1_6m','6_12m','1_2a','mais_2a')),
  recorded_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint patient_origins_person_check check (num_nonnulls(patient_id, contact_id) = 1)
);
create index if not exists idx_patient_origins_owner on public.patient_origins(user_id);
create index if not exists idx_patient_origins_referrer on public.patient_origins(referred_by_patient_id) where referred_by_patient_id is not null;

alter table public.patient_origins enable row level security;
drop policy if exists "Patient origins clinic read" on public.patient_origins;
create policy "Patient origins clinic read" on public.patient_origins
  for select to authenticated using (user_id = public.data_owner_id());
revoke all on public.patient_origins from anon, authenticated;
grant select on public.patient_origins to authenticated;

-- 'auto' (criado pela automação) e 'WhatsApp' (canal) não dizem como a pessoa conheceu a clínica;
-- outro texto digitado vira 'outro', guardado por extenso em source_detail.
-- Texto usado na coluna "Origem do lead" do CRM <-> código guardado aqui.
create or replace function public.patient_origin_label(p_code text)
returns text language sql immutable set search_path = public, pg_temp as $$
  select case p_code when 'indicacao' then 'Indicação' when 'instagram' then 'Instagram' when 'google' then 'Google'
    when 'facebook' then 'Facebook' when 'site' then 'Site' when 'anuncio' then 'Anúncio' when 'outro' then 'Outro' end
$$;
create or replace function public.patient_origin_code(p_label text)
returns text language sql immutable set search_path = public, pg_temp as $$
  select case lower(btrim(coalesce(p_label, '')))
    when '' then null when 'auto' then null when 'whatsapp' then null
    when 'indicação' then 'indicacao' when 'indicacao' then 'indicacao'
    when 'instagram' then 'instagram' when 'google' then 'google' when 'facebook' then 'facebook' when 'site' then 'site'
    when 'anúncio' then 'anuncio' when 'anuncio' then 'anuncio' when 'meta' then 'anuncio' else 'outro' end
$$;

-- Única porta de gravação. p_only_missing: não troca uma origem que já existe (lead novo de quem já é paciente).
create or replace function public.save_patient_origin(
  p_patient uuid, p_contact uuid, p_source text, p_source_detail text default null, p_channel text default null,
  p_referred_by_patient uuid default null, p_referred_by_name text default null, p_followed_for text default null,
  p_only_missing boolean default false
)
returns public.patient_origins
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  owner_now uuid := public.data_owner_id();
  pid uuid := p_patient;
  cid uuid := p_contact;
  src text := nullif(btrim(coalesce(p_source, '')), '');
  ref_patient uuid;
  ref_name text;
  saved public.patient_origins;
begin
  if auth.uid() is null or owner_now is null then raise exception 'Sessão inválida.' using errcode = '42501'; end if;

  if pid is null and cid is not null then
    select patient_id into pid from public.crm_contacts where id = cid and user_id = owner_now;
    if not found then raise exception 'Contato não encontrado.' using errcode = '42501'; end if;
  end if;
  if pid is not null then
    cid := null;
    perform 1 from public.patients where id = pid and user_id = owner_now;
    if not found then raise exception 'Paciente não encontrado.' using errcode = '42501'; end if;
  end if;
  if pid is null and cid is null then raise exception 'Informe a pessoa.' using errcode = '22023'; end if;

  if src = 'indicacao' then
    ref_name := nullif(left(btrim(coalesce(p_referred_by_name, '')), 120), '');
    if p_referred_by_patient is not null then
      if p_referred_by_patient = pid then raise exception 'A pessoa não pode indicar a si mesma.' using errcode = '22023'; end if;
      select id, full_name into ref_patient, ref_name from public.patients where id = p_referred_by_patient and user_id = owner_now;
      if not found then raise exception 'Quem indicou não foi encontrado nesta clínica.' using errcode = '42501'; end if;
    end if;
  end if;

  select * into saved from public.patient_origins
  where user_id = owner_now and (patient_id = pid or contact_id = cid) for update;
  if p_only_missing then
    -- Mesma origem ainda sem detalhes: completa. Origem diferente ou já detalhada: fica como está.
    if saved.source is not null and (saved.source is distinct from src
      or num_nonnulls(saved.referred_by_patient_id, saved.referred_by_name, saved.followed_for, saved.source_detail) > 0) then
      return saved;
    end if;
    p_channel := coalesce(nullif(p_channel, ''), saved.channel);
  end if;

  if pid is not null then
    insert into public.patient_origins as o (user_id, patient_id, source, source_detail, channel, referred_by_patient_id, referred_by_name, followed_for, recorded_by)
    values (owner_now, pid, src, case when src = 'outro' then nullif(left(btrim(coalesce(p_source_detail, '')), 120), '') end,
      nullif(p_channel, ''), ref_patient, ref_name, case when src = 'instagram' then nullif(p_followed_for, '') end, auth.uid())
    on conflict (patient_id) do update set source = excluded.source, source_detail = excluded.source_detail, channel = excluded.channel,
      referred_by_patient_id = excluded.referred_by_patient_id, referred_by_name = excluded.referred_by_name,
      followed_for = excluded.followed_for, recorded_by = excluded.recorded_by, updated_at = now()
    returning * into saved;
  else
    insert into public.patient_origins as o (user_id, contact_id, source, source_detail, channel, referred_by_patient_id, referred_by_name, followed_for, recorded_by)
    values (owner_now, cid, src, case when src = 'outro' then nullif(left(btrim(coalesce(p_source_detail, '')), 120), '') end,
      nullif(p_channel, ''), ref_patient, ref_name, case when src = 'instagram' then nullif(p_followed_for, '') end, auth.uid())
    on conflict (contact_id) do update set source = excluded.source, source_detail = excluded.source_detail, channel = excluded.channel,
      referred_by_patient_id = excluded.referred_by_patient_id, referred_by_name = excluded.referred_by_name,
      followed_for = excluded.followed_for, recorded_by = excluded.recorded_by, updated_at = now()
    returning * into saved;
  end if;

  -- A coluna "Origem do lead" acompanha a pessoa. Lead vindo da Meta guarda a origem automática dele.
  update public.opportunities set source = public.patient_origin_label(src)
  where user_id = owner_now and (patient_id = pid or contact_id = cid) and meta_lead_id is null
    and source is distinct from public.patient_origin_label(src)
    -- Texto digitado pela clínica na coluna não é trocado.
    and (nullif(btrim(coalesce(source, '')), '') is null or lower(btrim(source)) in ('auto', 'whatsapp')
      or lower(btrim(source)) in ('indicacao', 'anuncio')
      or lower(btrim(source)) = lower(public.patient_origin_label(public.patient_origin_code(source))))
    and (src is not null or public.patient_origin_code(source) is not null);
  return saved;
end $$;
revoke all on function public.save_patient_origin(uuid, uuid, text, text, text, uuid, text, text, boolean) from public, anon;
grant execute on function public.save_patient_origin(uuid, uuid, text, text, text, uuid, text, text, boolean) to authenticated;

-- Contato que vira paciente leva a origem junto.
create or replace function public.carry_origin_to_patient()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if new.patient_id is not null and new.patient_id is distinct from old.patient_id
    and exists (select 1 from public.patients where id = new.patient_id and user_id = new.user_id) then
    if exists (select 1 from public.patient_origins where patient_id = new.patient_id and source is not null) then
      return new;
    end if;
    if exists (select 1 from public.patient_origins where contact_id = new.id) then
      delete from public.patient_origins where patient_id = new.patient_id;
      update public.patient_origins
      set patient_id = new.patient_id, contact_id = null, updated_at = now(),
        referred_by_patient_id = nullif(referred_by_patient_id, new.patient_id)
      where contact_id = new.id;
    end if;
  end if;
  return new;
end $$;
revoke all on function public.carry_origin_to_patient() from public, anon, authenticated;
drop trigger if exists carry_origin_to_patient on public.crm_contacts;
create trigger carry_origin_to_patient after update of patient_id on public.crm_contacts
  for each row execute function public.carry_origin_to_patient();

-- Oportunidade nova de quem já tem origem nasce com ela preenchida.
create or replace function public.fill_opportunity_source()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if nullif(btrim(coalesce(new.source, '')), '') is null then
    select public.patient_origin_label(o.source) into new.source from public.patient_origins o
    where o.user_id = new.user_id and (o.patient_id = new.patient_id or (new.patient_id is null and o.contact_id = new.contact_id));
  end if;
  return new;
end $$;
revoke all on function public.fill_opportunity_source() from public, anon, authenticated;
drop trigger if exists fill_opportunity_source on public.opportunities;
create trigger fill_opportunity_source before insert on public.opportunities
  for each row execute function public.fill_opportunity_source();

-- Origem escolhida no CRM (coluna, WhatsApp, Meta) alimenta a pessoa. Na criação só preenche o que
-- falta; na edição da coluna vale a escolha mais recente.
create or replace function public.opportunity_source_to_origin()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare
  code text := public.patient_origin_code(new.source);
  via text := case when lower(btrim(coalesce(new.source, ''))) = 'whatsapp' then 'whatsapp' end;
  detail text;
  editing boolean := false;
begin
  if code = 'outro' and lower(btrim(new.source)) <> 'outro' then detail := left(btrim(new.source), 120); end if;
  if tg_op = 'UPDATE' then
    if new.source is not distinct from old.source then return new; end if;
    editing := true;
  end if;
  if code is null and via is null then return new; end if;
  -- A função ignora RLS: só mexe em pessoa da mesma clínica da oportunidade.
  if new.patient_id is not null then
    perform 1 from public.patients where id = new.patient_id and user_id = new.user_id;
  else
    perform 1 from public.crm_contacts where id = new.contact_id and user_id = new.user_id;
  end if;
  if not found then return new; end if;
  if new.patient_id is not null then
    insert into public.patient_origins as o (user_id, patient_id, source, source_detail, channel, recorded_by) values (new.user_id, new.patient_id, code, detail, via, auth.uid())
    on conflict (patient_id) do update set
      source = case when code is not null and (editing or o.source is null) then code else o.source end,
      source_detail = case when detail is not null and (editing or o.source is null) then detail else o.source_detail end,
      channel = coalesce(o.channel, via), updated_at = now();
  elsif new.contact_id is not null then
    insert into public.patient_origins as o (user_id, contact_id, source, source_detail, channel, recorded_by) values (new.user_id, new.contact_id, code, detail, via, auth.uid())
    on conflict (contact_id) do update set
      source = case when code is not null and (editing or o.source is null) then code else o.source end,
      source_detail = case when detail is not null and (editing or o.source is null) then detail else o.source_detail end,
      channel = coalesce(o.channel, via), updated_at = now();
  end if;
  -- Detalhes só valem para a origem a que pertencem.
  update public.patient_origins set
    referred_by_patient_id = case when source = 'indicacao' then referred_by_patient_id end,
    referred_by_name = case when source = 'indicacao' then referred_by_name end,
    followed_for = case when source = 'instagram' then followed_for end,
    source_detail = case when source = 'outro' then source_detail end
  where (patient_id = new.patient_id or (new.patient_id is null and contact_id = new.contact_id))
    and ((source is distinct from 'indicacao' and num_nonnulls(referred_by_patient_id, referred_by_name) > 0)
      or (source is distinct from 'instagram' and followed_for is not null) or (source is distinct from 'outro' and source_detail is not null));
  return new;
end $$;
revoke all on function public.opportunity_source_to_origin() from public, anon, authenticated;
drop trigger if exists opportunity_source_to_origin on public.opportunities;
create trigger opportunity_source_to_origin after insert or update of source on public.opportunities
  for each row execute function public.opportunity_source_to_origin();

-- Origens que a clínica JÁ tinha escolhido no CRM. "auto" e vazio continuam sem origem.
insert into public.patient_origins (user_id, patient_id, source, source_detail)
select distinct on (patient_id) user_id, patient_id, public.patient_origin_code(source),
  case when public.patient_origin_code(source) = 'outro' and lower(btrim(source)) <> 'outro' then left(btrim(source), 120) end
from public.opportunities
where patient_id is not null and public.patient_origin_code(source) is not null order by patient_id, created_at
on conflict (patient_id) do nothing;
insert into public.patient_origins (user_id, contact_id, source, source_detail)
select distinct on (contact_id) user_id, contact_id, public.patient_origin_code(source),
  case when public.patient_origin_code(source) = 'outro' and lower(btrim(source)) <> 'outro' then left(btrim(source), 120) end
from public.opportunities
where patient_id is null and contact_id is not null and public.patient_origin_code(source) is not null order by contact_id, created_at
on conflict (contact_id) do nothing;

commit;
notify pgrst, 'reload schema';
