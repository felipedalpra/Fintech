-- Executar somente em banco local descartavel e vazio.
\set ON_ERROR_STOP on
do $$ begin
  if not exists (select 1 from pg_roles where rolname='anon') then create role anon; end if;
  if not exists (select 1 from pg_roles where rolname='authenticated') then create role authenticated; end if;
end $$;
create schema auth;
create table auth.users(id uuid primary key);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
create function public.data_owner_id() returns uuid language sql stable as $$ select nullif(current_setting('test.owner', true), '')::uuid $$;
grant usage on schema auth, public to authenticated, anon;
create table public.patients(id uuid primary key, user_id uuid, full_name text);
create table public.crm_contacts(id uuid primary key, user_id uuid, full_name text, patient_id uuid references public.patients(id));
create table public.opportunities(id int primary key, user_id uuid, patient_id uuid, contact_id uuid, source text, meta_lead_id text, title text, created_at timestamptz default now());
grant select, insert, update on public.opportunities, public.crm_contacts to authenticated;

insert into auth.users values ('90000000-0000-4000-8000-000000000001'), ('90000000-0000-4000-8000-000000000002');
\set a '''90000000-0000-4000-8000-000000000001'''
\set b '''90000000-0000-4000-8000-000000000002'''
insert into public.patients select ('50000000-0000-4000-8000-00000000000' || n)::uuid, :a, 'Paciente ' || n from generate_series(1, 8) n;
insert into public.patients values ('50000000-0000-4000-8000-000000000009', :b, 'De outra clinica');
insert into public.crm_contacts select ('60000000-0000-4000-8000-00000000000' || n)::uuid, :a, 'Contato ' || n, null from generate_series(1, 6) n;
insert into public.opportunities(id, user_id, patient_id, source) values
  (1, :a, '50000000-0000-4000-8000-000000000001', 'auto'), (2, :a, '50000000-0000-4000-8000-000000000002', 'Google'),
  (3, :a, '50000000-0000-4000-8000-000000000003', 'Evento X'), (4, :a, '50000000-0000-4000-8000-000000000004', null);

\ir ../../supabase/patient_origins.sql
\ir ../../supabase/patient_origins.sql

do $$ begin
  assert (select count(*) = 2 from public.patient_origins), 'auto e vazio continuam sem origem';
  assert (select source = 'google' from public.patient_origins where patient_id::text like '%2');
  assert (select source = 'outro' and source_detail = 'Evento X' from public.patient_origins where patient_id::text like '%3'), 'texto da clinica preservado';
  assert (select string_agg(coalesce(source, '-'), ',' order by id) = 'auto,Google,Evento X,-' from public.opportunities), 'a migracao nao muda oportunidades';
  assert not has_table_privilege('authenticated', 'public.patient_origins', 'insert');
  assert not has_table_privilege('authenticated', 'public.patient_origins', 'update');
  assert not has_table_privilege('authenticated', 'public.patient_origins', 'delete');
  assert not has_table_privilege('anon', 'public.patient_origins', 'select');
  assert not has_function_privilege('anon', 'public.save_patient_origin(uuid,uuid,text,text,text,uuid,text,text,boolean)', 'execute');
end $$;

set role authenticated;
set test.uid = '90000000-0000-4000-8000-000000000001';
set test.owner = '90000000-0000-4000-8000-000000000001';

do $$
declare
  p text := '50000000-0000-4000-8000-00000000000'; c text := '60000000-0000-4000-8000-00000000000';
  o public.patient_origins; failed boolean;
begin
  -- Indicacao por paciente: nome vem do cadastro e a oportunidade acompanha.
  o := public.save_patient_origin((p||1)::uuid, null, 'indicacao', 'x', 'whatsapp', (p||2)::uuid, 'nome falso', '1_2a');
  assert o.referred_by_name = 'Paciente 2' and o.followed_for is null and o.source_detail is null and o.channel = 'whatsapp';
  assert (select source = 'Indicação' from public.opportunities where id = 1);
  -- Trocar a origem limpa os detalhes da anterior.
  o := public.save_patient_origin((p||1)::uuid, null, 'instagram', null, 'direct', (p||2)::uuid, 'x', '6_12m');
  assert o.referred_by_patient_id is null and o.referred_by_name is null and o.followed_for = '6_12m';
  assert (select count(*) = 1 from public.patient_origins where patient_id = (p||1)::uuid), 'uma linha por pessoa';
  -- Texto proprio da clinica na oportunidade nao e trocado.
  perform public.save_patient_origin((p||3)::uuid, null, 'site');
  assert (select source = 'Evento X' from public.opportunities where id = 3);
  -- Autoindicacao, pessoa e indicador de outra clinica sao recusados.
  for i in 1..4 loop
    failed := false;
    begin
      if i = 1 then perform public.save_patient_origin((p||1)::uuid, null, 'indicacao', null, null, (p||1)::uuid);
      elsif i = 2 then perform public.save_patient_origin((p||9)::uuid, null, 'google');
      elsif i = 3 then perform public.save_patient_origin((p||1)::uuid, null, 'indicacao', null, null, (p||9)::uuid);
      else perform public.save_patient_origin((p||1)::uuid, null, 'tiktok'); end if;
    exception when others then failed := true; end;
    assert failed, 'deveria recusar o caso ' || i;
  end loop;

  -- Lead novo: a insercao ja cria a origem e a chamada seguinte completa os detalhes.
  insert into public.opportunities(id, user_id, contact_id, source) values (10, auth.uid(), (c||1)::uuid, 'Indicação');
  o := public.save_patient_origin(null, (c||1)::uuid, 'indicacao', null, 'telefone', null, 'Dr. Fulano', null, true);
  assert o.referred_by_name = 'Dr. Fulano' and o.channel = 'telefone';
  -- Quem ja tem origem detalhada nao e trocado por um lead novo.
  o := public.save_patient_origin(null, (c||1)::uuid, 'google', null, null, null, null, null, true);
  assert o.source = 'indicacao' and o.referred_by_name = 'Dr. Fulano';
  insert into public.opportunities(id, user_id, contact_id, source) values (11, auth.uid(), (c||1)::uuid, 'Google');
  assert (select source = 'indicacao' from public.patient_origins where contact_id = (c||1)::uuid);
  -- Conversao em paciente leva a origem junto.
  update public.crm_contacts set patient_id = (p||5)::uuid where id = (c||1)::uuid;
  assert (select source = 'indicacao' and contact_id is null from public.patient_origins where patient_id = (p||5)::uuid);
  -- Contato ja convertido grava no paciente.
  o := public.save_patient_origin(null, (c||1)::uuid, 'google');
  assert o.patient_id = (p||5)::uuid and o.contact_id is null;
  -- Paciente que ja tinha origem mantem a dele na conversao.
  perform public.save_patient_origin(null, (c||2)::uuid, 'facebook');
  update public.crm_contacts set patient_id = (p||1)::uuid where id = (c||2)::uuid;
  assert (select source = 'instagram' from public.patient_origins where patient_id = (p||1)::uuid);
  -- Canal apenas: WhatsApp nao vira origem, mas fica registrado.
  insert into public.opportunities(id, user_id, contact_id, source) values (12, auth.uid(), (c||3)::uuid, 'whatsapp');
  assert (select source is null and channel = 'whatsapp' from public.patient_origins where contact_id = (c||3)::uuid);
  o := public.save_patient_origin(null, (c||3)::uuid, 'instagram', null, null, null, null, 'menos_1m', true);
  assert o.channel = 'whatsapp' and o.followed_for = 'menos_1m';
  -- Meta e automacao.
  insert into public.opportunities(id, user_id, contact_id, source, meta_lead_id) values (13, auth.uid(), (c||4)::uuid, 'meta', 'm1');
  insert into public.opportunities(id, user_id, contact_id, source) values (14, auth.uid(), (c||5)::uuid, 'auto');
  assert (select source = 'anuncio' from public.patient_origins where contact_id = (c||4)::uuid);
  perform public.save_patient_origin(null, (c||4)::uuid, 'instagram');
  assert (select source = 'meta' from public.opportunities where id = 13), 'lead da Meta guarda a origem automatica';
  assert not exists (select 1 from public.patient_origins where contact_id = (c||5)::uuid);
  -- Oportunidade nova herda a origem da pessoa.
  insert into public.opportunities(id, user_id, patient_id) values (15, auth.uid(), (p||1)::uuid);
  assert (select source = 'Instagram' from public.opportunities where id = 15);
  -- Editar a coluna no CRM muda a pessoa e limpa detalhes; editar outro campo nao mexe em nada.
  update public.opportunities set title = 'Novo', source = source where id = 15;
  assert (select followed_for = '6_12m' from public.patient_origins where patient_id = (p||1)::uuid);
  update public.opportunities set source = 'Google' where id = 15;
  assert (select source = 'google' and followed_for is null from public.patient_origins where patient_id = (p||1)::uuid);
  -- Apagar a resposta: some da oportunidade tambem.
  o := public.save_patient_origin((p||1)::uuid, null, null);
  assert o.source is null and (select source is null from public.opportunities where id = 15);
end $$;

set test.uid = '90000000-0000-4000-8000-000000000002';
set test.owner = '90000000-0000-4000-8000-000000000002';
do $$ begin
  assert (select count(*) = 0 from public.patient_origins), 'outra clinica nao ve';
  -- Oportunidade ou contato apontando para paciente alheio nao toca a origem dele.
  insert into public.opportunities(id, user_id, patient_id, source) values (20, auth.uid(), '50000000-0000-4000-8000-000000000002', 'Site');
  update public.opportunities set source = 'Facebook' where id = 20;
  insert into public.opportunities(id, user_id, patient_id, source) values (21, auth.uid(), '50000000-0000-4000-8000-000000000008', 'Site');
end $$;
reset role;
do $$ begin
  assert (select source = 'google' from public.patient_origins where patient_id = '50000000-0000-4000-8000-000000000002'), 'origem alheia intacta';
  assert not exists (select 1 from public.patient_origins where patient_id = '50000000-0000-4000-8000-000000000008');
end $$;
set role authenticated;
set test.uid = '';
set test.owner = '';
do $$ declare failed boolean := false; begin
  begin perform public.save_patient_origin('50000000-0000-4000-8000-000000000001', null, 'google'); exception when others then failed := true; end;
  assert failed, 'sem sessao nao grava';
end $$;
reset role;
select 'patientOrigins OK' as resultado;
