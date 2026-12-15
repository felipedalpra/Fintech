-- Memed como provedor de prescrições médicas. Migration aditiva e não destrutiva.
-- Executar depois de clinical_documents_schema.sql e suas correções.
begin;

alter table public.clinical_documents
  drop constraint if exists clinical_documents_document_type_check;
alter table public.clinical_documents
  add constraint clinical_documents_document_type_check
  check (document_type in ('exam_request', 'simple_prescription', 'uploaded_pdf', 'memed_prescription'));

alter table public.clinical_documents
  add column if not exists provider text not null default 'manual',
  add column if not exists provider_external_id text,
  add column if not exists provider_status text,
  add column if not exists provider_pdf_url text,
  add column if not exists provider_link text,
  add column if not exists provider_unlock_code text,
  add column if not exists provider_emitted_at timestamptz,
  add column if not exists provider_deleted_at timestamptz,
  add column if not exists encounter_id uuid;

alter table public.clinical_documents
  drop constraint if exists clinical_documents_provider_fields_check;
alter table public.clinical_documents
  add constraint clinical_documents_provider_fields_check
  check (provider <> 'memed' or (document_type in ('memed_prescription', 'exam_request') and provider_external_id is not null));

alter table public.clinical_documents
  drop constraint if exists clinical_documents_provider_check;
alter table public.clinical_documents
  add constraint clinical_documents_provider_check
  check (provider in ('manual', 'bry', 'memed'));

create unique index if not exists clinical_documents_provider_external_unique
  on public.clinical_documents(user_id, provider, provider_external_id)
  where provider_external_id is not null;

create table if not exists public.clinical_document_provider_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  clinic_id uuid not null references public.clinics(id) on delete cascade,
  document_id uuid references public.clinical_documents(id) on delete set null,
  provider text not null check (provider in ('memed', 'bry', 'manual')),
  external_id text not null,
  event_type text not null,
  event_data jsonb not null default '{}'::jsonb check (jsonb_typeof(event_data) = 'object'),
  created_at timestamptz not null default timezone('utc', now()),
  unique(user_id, provider, external_id, event_type)
);

alter table public.clinical_document_provider_events enable row level security;
drop policy if exists "Clinical provider events scoped read" on public.clinical_document_provider_events;
create policy "Clinical provider events scoped read" on public.clinical_document_provider_events
  for select to authenticated using (user_id = public.data_owner_id() and public.has_clinical_access());
revoke insert, update, delete on public.clinical_document_provider_events from authenticated;
grant select on public.clinical_document_provider_events to authenticated;

create table if not exists public.memed_prescribers (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  clinic_id uuid not null references public.clinics(id) on delete cascade,
  professional_user_id uuid not null references auth.users(id) on delete cascade,
  external_id text not null,
  provider_user_id text,
  status text not null default 'linked' check (status in ('linked', 'pending', 'inactive', 'error')),
  last_synced_at timestamptz,
  updated_at timestamptz not null default timezone('utc', now()),
  created_at timestamptz not null default timezone('utc', now()),
  unique(user_id, professional_user_id),
  unique(user_id, external_id)
);

alter table public.memed_prescribers enable row level security;
drop policy if exists "Memed prescribers scoped read" on public.memed_prescribers;
create policy "Memed prescribers scoped read" on public.memed_prescribers
  for select to authenticated using (user_id = public.data_owner_id() and public.has_clinical_access());
revoke insert, update, delete on public.memed_prescribers from authenticated;
grant select on public.memed_prescribers to authenticated;

commit;
