-- whatsapp_chat_profiles.sql
-- Nome verdadeiro do grupo e foto do grupo/pessoa, lidos direto do WhatsApp.
-- Aditivo e idempotente. Só o servidor grava; o navegador apenas lê, com o
-- mesmo alcance das mensagens (administração ou responsável pelo número).
begin;

create table if not exists public.whatsapp_chat_profiles (
  user_id uuid not null references auth.users(id) on delete cascade,
  whatsapp_number_id uuid not null references public.whatsapp_numbers(id) on delete cascade,
  address text not null check (length(trim(address)) > 0),
  name text,
  photo_url text,
  checked_at timestamptz not null default now(),
  primary key (whatsapp_number_id, address)
);
create index if not exists idx_whatsapp_chat_profiles_owner on public.whatsapp_chat_profiles(user_id, checked_at desc);

alter table public.whatsapp_chat_profiles enable row level security;
revoke all on public.whatsapp_chat_profiles from anon, authenticated;
grant select on public.whatsapp_chat_profiles to authenticated;

drop policy if exists "WhatsApp chat profiles scoped" on public.whatsapp_chat_profiles;
create policy "WhatsApp chat profiles scoped" on public.whatsapp_chat_profiles
  for select to authenticated
  using (
    user_id = (select public.data_owner_id())
    and (
      (select public.is_clinic_admin())
      or whatsapp_number_id in (select id from public.whatsapp_numbers where assigned_user_id = (select auth.uid()))
    )
  );

comment on column public.whatsapp_chat_profiles.name is 'Nome do grupo no WhatsApp. Nunca o nome de um participante.';
comment on column public.whatsapp_chat_profiles.photo_url is 'Endereço temporário da foto no WhatsApp; expira e é renovado.';
commit;
