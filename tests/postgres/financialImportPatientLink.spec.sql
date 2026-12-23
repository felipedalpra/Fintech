-- Executar somente em banco local descartavel e vazio. Reaproveita o cenario da aprovacao atomica.
\set ON_ERROR_STOP on
\ir financialImportAtomicApproval.spec.sql

create table public.patients(id uuid primary key, user_id uuid not null, full_name text not null);
alter table public.extra_revenues add column if not exists patient_id uuid references public.patients(id);
alter table public.extra_revenues add column if not exists is_financial_import boolean not null default false;
insert into public.patients values
  ('70000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', 'Paciente da clinica'),
  ('70000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000002', 'Paciente de outra clinica');

insert into public.financial_import_batches
select (jsonb_populate_record(batch, '{"id":"30000000-0000-4000-8000-000000000009","file_hash":"hash-paciente","status":"reviewing","file_name":"paciente.xlsx"}')).*
from public.financial_import_batches batch where id = '30000000-0000-4000-8000-000000000001';
insert into public.financial_import_lines
select (jsonb_populate_record(line, jsonb_build_object(
  'id', '40000000-0000-4000-8000-00000000009' || n, 'batch_id', '30000000-0000-4000-8000-000000000009',
  'source_line_key', 'paciente-' || n,
  'line_index', n, 'amount', 150, 'review_status', 'pending', 'reviewed_by', null, 'reviewed_at', null, 'archived_at', null))).*
from public.financial_import_lines line, generate_series(1, 3) n
where line.batch_id = '30000000-0000-4000-8000-000000000001' and line.id = '40000000-0000-4000-8000-000000000001';

\ir ../../supabase/financial_import_patient_link.sql

create function pg_temp.approve(n integer, record jsonb) returns void language sql as $$
  select public.approve_financial_import_lines('30000000-0000-4000-8000-000000000009', jsonb_build_array(jsonb_build_object(
    'line_id', '40000000-0000-4000-8000-00000000009' || n, 'source_id', (select source_id from public.financial_import_lines where id = ('40000000-0000-4000-8000-00000000009' || n)::uuid),
    'collection', 'extraRevenues', 'record', record)))
$$;

set request.jwt.claim.sub = '20000000-0000-4000-8000-000000000001';
select pg_temp.approve(1, '{"category":"Cirurgia","patientId":"70000000-0000-4000-8000-000000000001"}');
select pg_temp.approve(2, '{"category":"Cirurgia"}');
do $$
begin
  begin
    perform pg_temp.approve(3, '{"category":"Cirurgia","patientId":"70000000-0000-4000-8000-000000000002"}');
    raise exception 'Aceitou paciente de outra clinica.' using errcode = 'P0001';
  exception when sqlstate '42501' then null; end;
  if (select count(*) from public.extra_revenues where origin_label like '%paciente.xlsx%') <> 2 then
    raise exception 'Quantidade de entradas incorreta.'; end if;
  if not exists (select 1 from public.extra_revenues where origin_label like '%paciente.xlsx%linha 1' and patient_id = '70000000-0000-4000-8000-000000000001' and value = 150) then
    raise exception 'Paciente nao foi gravado na entrada.'; end if;
  if not exists (select 1 from public.financial_entries where origin_label like '%paciente.xlsx%linha 1' and party_type = 'patient' and party_id = '70000000-0000-4000-8000-000000000001' and total_amount = 150) then
    raise exception 'Paciente nao foi gravado no razao.'; end if;
  if not exists (select 1 from public.financial_entries where origin_label like '%paciente.xlsx%linha 2' and party_type = 'other' and party_id is null) then
    raise exception 'Entrada sem paciente mudou de comportamento.'; end if;
end $$;
select 'financialImportPatientLink.spec.sql: ok' as result;
