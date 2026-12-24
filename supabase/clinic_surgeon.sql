-- Cirurgiao cadastrado na clinica, para os formularios de cirurgia, consulta e Agenda.
-- Executar ANTES de publicar o site: o app passa a gravar consultations.surgeon.
-- clinical_author_identity() nao serve aqui: volta vazia para quem nao tem acesso clinico
-- (gestao e parte da equipe), que tambem registra cirurgias e consultas. Aqui sai so o nome.

begin;

alter table public.consultations add column if not exists surgeon text;

create or replace function public.clinic_surgeon_name()
returns text
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select nullif(btrim(c.clinical_professional_name), '')
  from public.clinics c
  where c.owner_id = public.data_owner_id()
  order by c.created_at
  limit 1
$$;

revoke all on function public.clinic_surgeon_name() from public, anon;
grant execute on function public.clinic_surgeon_name() to authenticated;

commit;

notify pgrst, 'reload schema';
