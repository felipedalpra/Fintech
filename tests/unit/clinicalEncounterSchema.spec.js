import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'

const sql = readFileSync(join(process.cwd(), 'supabase/clinical_encounters_foundation.sql'), 'utf8')

test('atendimento clinico e aditivo, protegido por RLS e nao duplica uma origem aberta', () => {
  expect(sql).toContain('create table if not exists public.clinical_encounters')
  expect(sql).toContain('references public.patients(id) on delete restrict')
  expect(sql).toContain("where source_id is not null and status in ('active', 'paused')")
  expect(sql).toContain('alter table public.clinical_encounters enable row level security')
  expect(sql).toContain('user_id = public.data_owner_id() and public.has_clinical_access()')
  expect(sql).toContain('revoke insert, update, delete on public.clinical_encounters from anon, authenticated')
})

test('RPCs derivam a clínica da sessão e registram autosave versionado', () => {
  expect(sql).toContain('owner_id uuid := public.data_owner_id()')
  expect(sql).toContain('create or replace function public.start_or_resume_clinical_encounter')
  expect(sql).toContain('create or replace function public.save_clinical_encounter')
  expect(sql).toContain('create or replace function public.finalize_clinical_encounter')
  expect(sql).toContain('clinical_encounter_revisions')
  expect(sql).toContain("event_type in ('started', 'resumed', 'autosaved', 'finalized', 'cancelled')")
  expect(sql).not.toMatch(/p_user_id|p_owner_id/)
})

test('rascunho e validado como objeto JSON e nao aceita conteúdo arbitrário', () => {
  expect(sql).toContain("draft jsonb not null default '{}'::jsonb")
  expect(sql).toContain("check (jsonb_typeof(draft) = 'object')")
  expect(sql).toContain("jsonb_typeof(coalesce(p_initial_state, '{}'::jsonb)) <> 'object'")
  expect(sql).toContain("jsonb_typeof(p_patch) <> 'object'")
})

test('autosave de ferramentas faz merge por chave sem apagar outro rascunho', () => {
  expect(sql).toContain("if p_patch ? 'toolDrafts' and jsonb_typeof(p_patch->'toolDrafts') = 'object' then")
  expect(sql).toContain("coalesce(encounter_row.draft->'toolDrafts', '{}'::jsonb) || (p_patch->'toolDrafts')")
})
