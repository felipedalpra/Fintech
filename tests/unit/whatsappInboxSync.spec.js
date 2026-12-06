import { expect, test } from '@playwright/test'
import { chunkWhatsAppMessageIds, historicalPageTargetsConversation, mergeWhatsAppMessageRows, reconcileWhatsAppMessageRows, reconcileWhatsAppMessageWindow, removeWhatsAppMessageRow, shouldStartHistoricalLoad, whatsappLoadIsCurrent, whatsappNumberScopeChanged, WHATSAPP_REALTIME_FALLBACK_POLL_MS } from '../../src/lib/whatsappInboxSync.js'

test('mescla atualizações pontuais sem descartar histórico nem joins já carregados', () => {
  const current = [
    { id:'old', created_at:'2026-10-10T10:00:00Z', body:'Preservada', patients:{ full_name:'Ana' } },
    { id:'changed', created_at:'2026-10-10T11:00:00Z', body:'Antes', status:'sent', patients:{ full_name:'Bia' } },
  ]
  const merged = mergeWhatsAppMessageRows(current, [
    { id:'changed', created_at:'2026-10-10T11:00:00Z', body:'Depois', status:'read' },
    { id:'new', created_at:'2026-10-10T12:00:00Z', body:'Nova' },
  ])

  expect(merged.map(row => row.id)).toEqual(['new', 'changed', 'old'])
  expect(merged.find(row => row.id === 'changed')).toMatchObject({ body:'Depois', status:'read', patients:{ full_name:'Bia' } })
})

test('remoção em tempo real afeta somente a linha informada', () => {
  expect(removeWhatsAppMessageRow([{ id:'one' }, { id:'two' }], 'one')).toEqual([{ id:'two' }])
})

test('revalidação completa cobre uma queda do realtime em até 30 segundos', () => {
  expect(WHATSAPP_REALTIME_FALLBACK_POLL_MS).toBeLessThanOrEqual(30_000)
  expect(WHATSAPP_REALTIME_FALLBACK_POLL_MS).toBeGreaterThanOrEqual(15_000)
})

test('lotes de ids têm tamanho limitado e removem duplicatas', () => {
  const ids = [...Array.from({ length:85 }, (_, index) => `message-${index}`), 'message-0']
  const chunks = chunkWhatsAppMessageIds(ids, 80)
  expect(chunks).toHaveLength(2)
  expect(chunks[0]).toHaveLength(80)
  expect(chunks[1]).toHaveLength(5)
})

test('resposta vazia por RLS remove da memória somente os ids revalidados', () => {
  const current = [
    { id:'revoked', created_at:'2026-10-10T11:00:00Z' },
    { id:'untouched', created_at:'2026-10-10T10:00:00Z' },
  ]
  expect(reconcileWhatsAppMessageRows(current, ['revoked'], [])).toEqual([current[1]])
})

test('carga completa antiga não sobrescreve evento realtime recebido durante a consulta', () => {
  const staleWindow = [{ id:'message', created_at:'2026-10-10T10:00:00Z', status:'sent' }]
  const current = [
    { id:'new', created_at:'2026-10-10T11:00:00Z', status:'sent' },
    { id:'message', created_at:'2026-10-10T10:00:00Z', status:'read' },
  ]
  const versions = new Map([['new', 2], ['message', 3], ['revoked', 4]])
  const reconciled = reconcileWhatsAppMessageWindow(current, [...staleWindow, { id:'revoked', created_at:'2026-10-10T09:00:00Z' }], versions, 1)

  expect(reconciled.map(row => row.id)).toEqual(['new', 'message'])
  expect(reconciled.find(row => row.id === 'message')?.status).toBe('read')
})

test('refresh da janela recente não apaga histórico profundo já carregado em segundo plano', () => {
  const current = [
    { id:'recente', whatsapp_number_id:'num-1', created_at:'2026-11-01T12:00:00Z' },
    { id:'antiga-1', whatsapp_number_id:'num-1', created_at:'2026-01-01T08:00:00Z' },
    { id:'antiga-2', whatsapp_number_id:'num-1', created_at:'2026-01-02T08:00:00Z' },
  ]
  // A janela fresca só devolveu a mensagem recente (ex.: refresh de 30s / fallback),
  // mas o scope 'num-1' está marcado como "capped" porque a última página bateu no
  // limite da consulta — ou seja, pode haver histórico mais antigo fora da janela.
  const loadedWindow = [{ id:'recente', whatsapp_number_id:'num-1', created_at:'2026-11-01T12:00:00Z' }]
  const cappedScopeIds = new Set(['num-1'])

  const reconciled = reconcileWhatsAppMessageWindow(current, loadedWindow, new Map(), 0, cappedScopeIds)

  expect(reconciled.map(row => row.id).sort()).toEqual(['antiga-1', 'antiga-2', 'recente'])
})

test('mensagem dentro do alcance da janela mas ausente da resposta é removida (RLS/exclusão), mesmo com scope capped', () => {
  const current = [
    { id:'dentro-removida', whatsapp_number_id:'num-1', created_at:'2026-11-01T11:30:00Z' },
    { id:'ainda-presente-1', whatsapp_number_id:'num-1', created_at:'2026-11-01T11:00:00Z' },
    { id:'ainda-presente-2', whatsapp_number_id:'num-1', created_at:'2026-11-01T12:00:00Z' },
  ]
  // A busca capped devolveu as duas pontas do intervalo (11:00 e 12:00); a mensagem das
  // 11:30 está DENTRO desse intervalo e não veio na resposta — foi removida de verdade,
  // não está "fora do alcance" da janela.
  const loadedWindow = [
    { id:'ainda-presente-1', whatsapp_number_id:'num-1', created_at:'2026-11-01T11:00:00Z' },
    { id:'ainda-presente-2', whatsapp_number_id:'num-1', created_at:'2026-11-01T12:00:00Z' },
  ]
  const cappedScopeIds = new Set(['num-1'])

  const reconciled = reconcileWhatsAppMessageWindow(current, loadedWindow, new Map(), 0, cappedScopeIds)

  expect(reconciled.map(row => row.id).sort()).toEqual(['ainda-presente-1', 'ainda-presente-2'])
})

test('scope não capped (janela devolveu tudo) remove normalmente o que não veio na resposta', () => {
  const current = [
    { id:'sumiu', whatsapp_number_id:'num-2', created_at:'2026-01-01T08:00:00Z' },
    { id:'presente', whatsapp_number_id:'num-2', created_at:'2026-11-01T12:00:00Z' },
  ]
  const loadedWindow = [{ id:'presente', whatsapp_number_id:'num-2', created_at:'2026-11-01T12:00:00Z' }]

  const reconciled = reconcileWhatsAppMessageWindow(current, loadedWindow, new Map(), 0, new Set())

  expect(reconciled.map(row => row.id)).toEqual(['presente'])
})

test('saúde do número não recarrega histórico, mas reatribuição recarrega', () => {
  const previous = { id:'number', assigned_user_id:'member-a', last_webhook_event:'message.received' }
  expect(whatsappNumberScopeChanged(previous, {
    eventType:'UPDATE',
    new:{ ...previous, last_webhook_event:'message.status' },
  })).toBe(false)
  expect(whatsappNumberScopeChanged(previous, {
    eventType:'UPDATE',
    new:{ ...previous, assigned_user_id:'member-b' },
  })).toBe(true)
  expect(whatsappNumberScopeChanged(previous, { eventType:'DELETE', old:previous })).toBe(true)
})

test('carga histórica de outra conversa não arma restauração de scroll da conversa aberta', () => {
  const keyOf = row => row.key
  const pageDeOutraConversa = [{ key:'numero-1:contato:5511999990000' }]
  const pageDaConversaAberta = [{ key:'numero-1:contato:5511988880000' }]

  expect(historicalPageTargetsConversation(pageDeOutraConversa, 'numero-1:contato:5511988880000', keyOf)).toBe(false)
  expect(historicalPageTargetsConversation(pageDaConversaAberta, 'numero-1:contato:5511988880000', keyOf)).toBe(true)
  expect(historicalPageTargetsConversation(pageDeOutraConversa, null, keyOf)).toBe(false)
})

test('backfill histórico não repete para o mesmo scope, mas recomeça quando o scope muda', () => {
  expect(shouldStartHistoricalLoad(-1, 4)).toBe(true)
  expect(shouldStartHistoricalLoad(4, 4)).toBe(false)
  expect(shouldStartHistoricalLoad(4, 5)).toBe(true)
})

test('resposta iniciada antes da revogação ou de carga mais nova é descartada', () => {
  const started = { ownerId:'clinic', scopeGeneration:4, requestId:10 }
  expect(whatsappLoadIsCurrent(started, { ownerId:'clinic', scopeGeneration:4, requestId:10 })).toBe(true)
  expect(whatsappLoadIsCurrent(started, { ownerId:'clinic', scopeGeneration:5, requestId:10 })).toBe(false)
  expect(whatsappLoadIsCurrent(started, { ownerId:'clinic', scopeGeneration:4, requestId:11 })).toBe(false)
  expect(whatsappLoadIsCurrent(started, { ownerId:'other-clinic', scopeGeneration:4, requestId:10 })).toBe(false)
})
