-- Executar somente em banco local descartavel e vazio.
\set ON_ERROR_STOP on
do $$ begin
  if not exists (select 1 from pg_roles where rolname='anon') then create role anon; end if;
  if not exists (select 1 from pg_roles where rolname='authenticated') then create role authenticated; end if;
end $$;
create table public.consultations(id int primary key, patient text);
insert into public.consultations values (1, 'Teste');
create table public.clinics(id int, owner_id uuid, clinical_professional_name text, created_at timestamptz);
create function public.data_owner_id() returns uuid language sql stable as $$ select nullif(current_setting('test.owner', true), '')::uuid $$;
insert into public.clinics values
  (1, '90000000-0000-4000-8000-000000000001', ' Cirurgiao Um ', '2026-01-01'),
  (2, '90000000-0000-4000-8000-000000000001', 'Clinica duplicada', '2026-02-01'),
  (3, '90000000-0000-4000-8000-000000000002', 'Cirurgia Dois', '2026-01-01'),
  (4, '90000000-0000-4000-8000-000000000003', '  ', '2026-01-01');
\ir ../../supabase/clinic_surgeon.sql
\ir ../../supabase/clinic_surgeon.sql
do $$ begin
  assert (select surgeon is null from public.consultations where id=1), 'consulta antiga nao pode ganhar cirurgiao';
  assert not has_function_privilege('anon', 'public.clinic_surgeon_name()', 'execute');
  assert not has_table_privilege('authenticated', 'public.clinics', 'select');
end $$;
set role authenticated;
set test.owner = '90000000-0000-4000-8000-000000000001';
do $$ begin assert public.clinic_surgeon_name() = 'Cirurgiao Um'; end $$;
set test.owner = '90000000-0000-4000-8000-000000000002';
do $$ begin assert public.clinic_surgeon_name() = 'Cirurgia Dois'; end $$;
set test.owner = '90000000-0000-4000-8000-000000000003';
do $$ begin assert public.clinic_surgeon_name() is null; end $$;
set test.owner = '';
do $$ begin assert public.clinic_surgeon_name() is null; end $$;
reset role;
select 'clinicSurgeon OK' as resultado;
