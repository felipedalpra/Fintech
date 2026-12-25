import { expect, test } from '@playwright/test'
import { continuesPrevious, initials, messageParts, previewText } from '../../src/lib/whatsappInboxFormat.js'

test('links viram link sem perder nem duplicar texto', () => {
  const text = 'Segue: https://exemplo.com/a?b=1&c=2. Até (http://x.com)!'
  const parts = messageParts(text)
  expect(parts.map(part => part.text).join('')).toBe(text)
  expect(parts.filter(part => part.href).map(part => part.href)).toEqual(['https://exemplo.com/a?b=1&c=2', 'http://x.com'])
  expect(messageParts('javascript:alert(1) www.x.com').some(part => part.href)).toBe(false)
})

test('reação é descrita na lista', () => {
  expect(previewText({ direction:'inbound', body:'Reação: 👍', reaction_emoji:'👍' })).toBe('Reagiu com 👍')
  expect(previewText({ direction:'inbound', msg_type:'image', body:'antes' })).toBe('Foto: antes')
})

test('só agrupa mensagens próximas da mesma pessoa', () => {
  const at = (minute, extra = {}) => ({ direction:'inbound', sender_phone:'1', created_at:`2026-12-20T15:${minute}:00Z`, ...extra })
  expect(continuesPrevious(at('00'), at('03'))).toBe(true)
  expect(continuesPrevious(at('00'), at('10'))).toBe(false)
  expect(continuesPrevious(at('00'), at('01', { sender_phone:'2' }))).toBe(false)
  expect(continuesPrevious(at('00'), at('01', { direction:'outbound' }))).toBe(false)
})

test('telefone e emoji não viram iniciais', () => {
  expect(initials('+55 (61) 97777-6666')).toBe('')
  expect(initials('Ana 🌸 Silva')).toBe('AS')
  expect(initials('João')).toBe('J')
})
