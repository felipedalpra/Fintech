import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'

const sql = readFileSync(join(process.cwd(), 'supabase/clinical_encounter_context.sql'), 'utf8')

test('contexto do atendimento consulta somente seus próprios vínculos', () => {
  expect(sql).toContain('create or replace function public.list_clinical_encounter_links')
  expect(sql).toContain('where links.encounter_id = p_encounter_id')
  expect(sql).toContain('links.user_id = public.data_owner_id()')
  expect(sql).toContain('public.has_clinical_access()')
  expect(sql).toContain('order by links.linked_at desc')
})

test('RPC de contexto não fica disponível anonimamente', () => {
  expect(sql).toContain('revoke all on function public.list_clinical_encounter_links(uuid)')
  expect(sql).toContain('grant execute on function public.list_clinical_encounter_links(uuid)')
})
