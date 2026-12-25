import { expect, test } from '@playwright/test'
import { chunkWhatsAppMessageIds, mergeWhatsAppMessageRows, reconcileWhatsAppMessageRows, removeWhatsAppMessageRow, whatsappNumberScopeChanged, WHATSAPP_REALTIME_FALLBACK_POLL_MS } from '../../src/lib/whatsappInboxSync.js'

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

