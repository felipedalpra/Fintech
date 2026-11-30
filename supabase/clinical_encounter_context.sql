-- Leitura contextual dos registros associados ao atendimento.
-- Executar depois de clinical_encounter_links.sql.

begin;

create or replace function public.list_clinical_encounter_links(
  p_encounter_id uuid
)
returns setof public.clinical_encounter_links
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select links.*
  from public.clinical_encounter_links links
  join public.clinical_encounters encounters
    on encounters.id = links.encounter_id
   and encounters.user_id = links.user_id
  where links.encounter_id = p_encounter_id
    and links.user_id = public.data_owner_id()
    and public.has_clinical_access()
  order by links.linked_at desc;
$$;

revoke all on function public.list_clinical_encounter_links(uuid)
from public, anon;

grant execute on function public.list_clinical_encounter_links(uuid)
to authenticated;

commit;
