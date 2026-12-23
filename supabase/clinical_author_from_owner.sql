-- Todos os membros com acesso clinico emitem com a identidade profissional
-- configurada na conta owner da clinica (definicao da clinica, 23/12/2026: a
-- conta owner guarda os dados do Dr. Augusto e a equipe prescreve em nome dele).
--
-- Substitui a regra anterior, em que cada membro usava clinic_members.professional_*.
-- Vale para tudo que resolve autoria por esta funcao: receitas, pedidos de exame,
-- evolucoes, adendos, anamneses, planos de tratamento, protocolos e anexos.
-- Quem de fato emitiu continua registrado em created_by e nos logs de acesso.
-- Nao altera nenhum registro ja emitido. Idempotente.

begin;

create or replace function public.clinical_author_identity()
returns table(author_name text, author_registration text, author_council text)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select
    c.clinical_professional_name,
    c.clinical_professional_registration,
    c.clinical_professional_council
  from public.clinics c
  where c.owner_id = public.data_owner_id()
    and public.has_clinical_access()
    and nullif(btrim(c.clinical_professional_name), '') is not null
    and nullif(btrim(c.clinical_professional_registration), '') is not null
  order by c.created_at
  limit 1
$$;

revoke all on function public.clinical_author_identity() from public, anon;
grant execute on function public.clinical_author_identity() to authenticated;

commit;
