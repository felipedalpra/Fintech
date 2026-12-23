-- Executar somente em banco local descartavel e vazio:
--   psql -v ON_ERROR_STOP=1 -d <banco_teste> -f tests/postgres/clinicalAuthorFromOwner.spec.sql
\set ON_ERROR_STOP on
create role anon nologin; create role authenticated nologin;
create schema auth;
grant usage on schema auth to authenticated;
create function auth.uid() returns uuid language sql stable
as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
create table public.clinics(id uuid primary key, owner_id uuid, created_at timestamptz default now(),
  clinical_professional_name text, clinical_professional_registration text, clinical_professional_council text default 'CRM');
create table public.clinic_members(clinic_id uuid, user_id uuid, clinical_access boolean, created_at timestamptz default now(),
  professional_name text, professional_registration text, professional_council text default 'CRM');

-- Definicoes iguais as de producao em 23/12/2026.
create function public.data_owner_id() returns uuid language sql stable security definer as $$
  select coalesce(
    (select owner_id from public.clinics where owner_id = auth.uid() order by created_at limit 1),
    (select c.owner_id from public.clinic_members cm join public.clinics c on c.id = cm.clinic_id
     where cm.user_id = auth.uid() order by cm.created_at limit 1))
$$;
create function public.has_clinical_access() returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select auth.uid() is not null and public.data_owner_id() is not null and (
    auth.uid() = public.data_owner_id()
    or exists (select 1 from public.clinic_members cm join public.clinics c on c.id = cm.clinic_id
      where cm.user_id = auth.uid() and cm.clinical_access is true and c.owner_id = public.data_owner_id()))
$$;
\ir ../../supabase/clinical_author_from_owner.sql

insert into public.clinics values
  ('00000000-0000-4000-8000-0000000000c1','00000000-0000-4000-8000-000000000001',now(),'Dr. Clinica','CRM-GO 1','CRM'),
  ('00000000-0000-4000-8000-0000000000c2','00000000-0000-4000-8000-000000000009',now(),'Outra Clinica','CRM-SP 9','CRM');
insert into public.clinic_members(clinic_id,user_id,clinical_access,professional_name,professional_registration) values
  ('00000000-0000-4000-8000-0000000000c1','00000000-0000-4000-8000-000000000002',true,null,null),
  ('00000000-0000-4000-8000-0000000000c1','00000000-0000-4000-8000-000000000003',true,'Outro Registro','CRM-DF 2'),
  ('00000000-0000-4000-8000-0000000000c1','00000000-0000-4000-8000-000000000004',false,null,null);

create function public.expect_author(who text, expected text) returns void language plpgsql as $$
declare got text;
begin
  perform set_config('request.jwt.claim.sub', who, false);
  select author_registration into got from public.clinical_author_identity();
  if got is distinct from expected then raise exception 'usuario %: esperado %, veio %', who, expected, got; end if;
end $$;
grant execute on function public.expect_author(text, text) to authenticated;
set role authenticated;
select public.expect_author('00000000-0000-4000-8000-000000000001','CRM-GO 1'); -- owner
select public.expect_author('00000000-0000-4000-8000-000000000002','CRM-GO 1'); -- membro sem identidade
select public.expect_author('00000000-0000-4000-8000-000000000003','CRM-GO 1'); -- membro com registro proprio
select public.expect_author('00000000-0000-4000-8000-000000000004',null);        -- sem acesso clinico
select public.expect_author('00000000-0000-4000-8000-000000000005',null);        -- sem vinculo
select public.expect_author('00000000-0000-4000-8000-000000000009','CRM-SP 9');  -- outra clinica isolada
select public.expect_author('',null);                                             -- sem sessao
reset role;
do $$ begin
  if has_function_privilege('anon','public.clinical_author_identity()','execute') then raise exception 'anon executa'; end if;
end $$;
select 'OK' as resultado;
