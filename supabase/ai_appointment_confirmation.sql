-- Confirmação operacional de consultas e cirurgias pelo assistente.
-- Executar depois de erp_relational_schema.sql.

alter table public.consultations
  add column if not exists confirmation_status text not null default 'pendente';
alter table public.consultations
  add column if not exists confirmed_at timestamptz;
alter table public.consultations
  add column if not exists confirmed_by uuid references auth.users(id) on delete set null;

alter table public.surgeries
  add column if not exists confirmation_status text not null default 'pendente';
alter table public.surgeries
  add column if not exists confirmed_at timestamptz;
alter table public.surgeries
  add column if not exists confirmed_by uuid references auth.users(id) on delete set null;

alter table public.consultations
  drop constraint if exists consultations_confirmation_status_check;
alter table public.consultations
  add constraint consultations_confirmation_status_check
  check (confirmation_status in ('pendente', 'confirmado', 'cancelado'));

alter table public.surgeries
  drop constraint if exists surgeries_confirmation_status_check;
alter table public.surgeries
  add constraint surgeries_confirmation_status_check
  check (confirmation_status in ('pendente', 'confirmado', 'cancelado'));

create index if not exists idx_consultations_confirmation
  on public.consultations(user_id, confirmation_status, date);
create index if not exists idx_surgeries_confirmation
  on public.surgeries(user_id, confirmation_status, date);
