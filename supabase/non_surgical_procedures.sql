-- Procedimentos não cirúrgicos usando o mesmo fluxo financeiro de atendimentos.
-- Aditiva e idempotente: registros existentes continuam sendo cirurgias.
begin;

alter table public.procedures
  add column if not exists procedure_type text not null default 'surgery';

alter table public.procedures
  drop constraint if exists procedures_procedure_type_check;
alter table public.procedures
  add constraint procedures_procedure_type_check
  check (procedure_type in ('surgery', 'procedure'));

alter table public.surgeries
  add column if not exists record_type text not null default 'surgery';

alter table public.surgeries
  drop constraint if exists surgeries_record_type_check;
alter table public.surgeries
  add constraint surgeries_record_type_check
  check (record_type in ('surgery', 'procedure'));

create index if not exists idx_procedures_type on public.procedures(user_id, procedure_type);
create index if not exists idx_surgeries_record_type on public.surgeries(user_id, record_type, date desc);

commit;
