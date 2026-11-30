import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'

const sql = readFileSync(join(process.cwd(), 'supabase/clinical_encounter_links.sql'), 'utf8')

test('vinculos do atendimento reutilizam registros canonicos e respeitam o paciente', () => {
  expect(sql).toContain('create table if not exists public.clinical_encounter_links')
  expect(sql).toContain('references public.clinical_encounters(id) on delete restrict')
  expect(sql).toContain('unique (user_id, encounter_id, source_type, source_id)')
  expect(sql).toContain("source_patient_id is distinct from encounter_row.patient_id")
  expect(sql).toContain('link_clinical_encounter_source')
  expect(sql).not.toMatch(/p_user_id|p_owner_id/)
})

test('escritas dos vínculos só acontecem pela RPC protegida e são idempotentes', () => {
  expect(sql).toContain('alter table public.clinical_encounter_links enable row level security')
  expect(sql).toContain('revoke insert, update, delete on public.clinical_encounter_links from anon, authenticated')
  expect(sql).toContain('where user_id = owner_id')
  expect(sql).toContain('and request_id = p_request_id')
  expect(sql).toContain('grant execute on function public.link_clinical_encounter_source(uuid, text, uuid, uuid)')
})
