import { expect, test } from '@playwright/test'
import { buildScenes, closingText, entryDecision, homeCard, intervalText, isNewAccount, neighborScene, normalizeShowState, pendingSteps, sceneProgress } from '../../src/lib/onboardingShow.js'

const pages = ['dashboard', 'meu-dia', 'funnel', 'crm-painel', 'patients', 'inbox', 'calendar', 'consultations', 'sales', 'clinical-records', 'finance', 'financial-import', 'plans', 'goals', 'reports', 'settings']
const owner = buildScenes({ role:'admin', isOwner:true, pages, canUseAi:true })
const ids = scenes => scenes.map(scene => scene.id)
const NEW = '2026-12-26T10:00:00Z', OLD = '2026-05-01T10:00:00Z'

test('dono prepara a clínica e depois faz o tour completo', () => {
  expect(ids(owner)).toEqual(['abertura', 'perfil', 'whatsapp', 'google', 'procedimentos', 'equipe', 'memed', 'financeiro', 'intervalo',
    'hoje', 'crm', 'painel', 'pacientes', 'conversas', 'agenda', 'atendimentos', 'clinico', 'numeros', 'metas', 'coruja', 'final'])
  expect(sceneProgress(owner, owner[2])).toEqual({ position:2, total:7, act:'Primeiro ato' })
})

test('administrador que não é dono não recebe o CRM do dono para preencher', () => {
  expect(ids(buildScenes({ role:'admin', pages, canUseAi:true }))).not.toContain('perfil')
})

test('equipe só vê o que o perfil abre, sem preparação nem financeiro', () => {
  const scenes = buildScenes({ role:'equipe', pages:['meu-dia', 'funnel', 'patients', 'inbox', 'calendar', 'consultations', 'settings'] })
  expect(ids(scenes)).toEqual(['abertura', 'hoje', 'crm', 'pacientes', 'conversas', 'agenda', 'atendimentos', 'final'])
  expect(scenes[1].path).toBe('/app/meu-dia')
  expect(scenes[1].text).not.toContain('números')
  expect(closingText(scenes, {})).not.toContain('falta configurar')
})

test('sem integração do Google no servidor, o passo não aparece', () => {
  expect(ids(buildScenes({ role:'admin', isOwner:true, pages, googleAvailable:false }))).not.toContain('google')
})

test('avançar e voltar pulam só o que o sistema confirmou', () => {
  const checks = { perfil:true, whatsapp:null, google:false }
  expect(neighborScene(owner, 'abertura', 1, checks).id).toBe('whatsapp')
  expect(neighborScene(owner, 'google', -1, checks).id).toBe('whatsapp')
  expect(neighborScene(owner, 'whatsapp', -1, checks).id).toBe('abertura')
  expect(neighborScene(owner, 'final', 1, checks)).toBeNull()
  expect(pendingSteps(owner, checks).map(step => step.id)).toEqual(['whatsapp', 'google', 'procedimentos', 'equipe', 'memed', 'financeiro'])
  expect(intervalText(owner, { perfil:true, whatsapp:true, google:true, procedimentos:true, equipe:true })).toContain('Receitas pela Memed e Lançamentos do financeiro')
})

test('só conta nova abre sozinha; dado ilegível não reabre o show', () => {
  const blank = normalizeShowState()
  const base = { scenes:owner, page:'dashboard', loaded:true }
  expect(isNewAccount(undefined)).toBe(false)
  expect(entryDecision({ ...base, state:blank, createdAt:NEW })).toBe('open')
  expect(entryDecision({ ...base, state:blank, createdAt:OLD })).toBe('none')
  expect(entryDecision({ ...base, state:blank, createdAt:NEW, loaded:false })).toBe('none')
  const running = normalizeShowState({ status:'running', scene:'google', mode:'work' })
  expect(entryDecision({ ...base, state:running, createdAt:NEW, page:'calendar' })).toBe('continue')
  expect(entryDecision({ ...base, state:running, createdAt:NEW })).toBe('interlude')
  expect(entryDecision({ ...base, state:normalizeShowState({ status:'skipped' }), createdAt:NEW })).toBe('none')
  expect(normalizeShowState(['x'])).toEqual(blank)
  expect(normalizeShowState({ status:'outro', mode:1 })).toEqual(blank)
})

test('cartão da tela Hoje: convite, intervalo e pendências reais', () => {
  const card = (state, checks = {}, createdAt = OLD) => homeCard({ state:normalizeShowState(state), loaded:true, createdAt, scenes:owner, checks })
  expect(card({})).toBe('invite')
  expect(card({ invite_dismissed:true })).toBeNull()
  expect(card({ status:'running', scene:'crm' })).toBe('resume')
  expect(card({ status:'finished' }, { whatsapp:false })).toBe('pending')
  expect(card({ status:'finished' }, { whatsapp:null })).toBeNull()
  expect(card({ status:'finished' }, { memed:false, financeiro:false })).toBeNull()
  expect(card({ status:'skipped', pending_hidden:true }, { whatsapp:false })).toBeNull()
})
