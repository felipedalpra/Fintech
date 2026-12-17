import { expect, test } from '@playwright/test'
import {
  addDays, formatBR, renderTemplate, planReminders, planFollowups, reminderTarget, isReminderDue, normalizeReminderOffsets,
  formatBRL, receivableDueDate, planPayments, planAnamnese, automationRetryAction, automationRetryNumber,
} from '../../api/_lib/whatsappAutomations.js'

test('addDays: soma/subtrai sem drift de fuso, cruza mês e ano', () => {
  expect(addDays('2026-10-11', 1)).toBe('2026-10-12')
  expect(addDays('2026-10-11', 2)).toBe('2026-10-13')
  expect(addDays('2026-10-11', -2)).toBe('2026-10-09')
  expect(addDays('2026-10-31', 1)).toBe('2026-11-01')   // vira o mês
  expect(addDays('2026-12-31', 1)).toBe('2027-01-01')   // vira o ano
  expect(addDays('2026-01-01', -1)).toBe('2025-12-31')
  expect(addDays('2026-03-01', -1)).toBe('2026-02-28')  // fev não-bissexto
})

test('formatBR: ISO -> DD/MM/YYYY', () => {
  expect(formatBR('2026-10-12')).toBe('12/10/2026')
})

test('lembrete respeita antecedência em horas e tolerância do processamento a cada 5 minutos', () => {
  const now = new Date('2026-12-18T11:00:00.000Z') // 08:00 no horário da clínica
  expect(reminderTarget(now, 60)).toEqual({ date:'2026-12-18', time:'09:00' })
  expect(isReminderDue({ date:'2026-12-18', start_time:'09:08:00' }, now, 60)).toBe(true)
  expect(isReminderDue({ date:'2026-12-18', start_time:'09:11:00' }, now, 60)).toBe(false)
})

test('normalizeReminderOffsets aceita várias frequências e remove duplicadas', () => {
  expect(normalizeReminderOffsets([1440, 60, 1440])).toEqual([60, 1440])
  expect(normalizeReminderOffsets(1440)).toEqual([1440])
  expect(normalizeReminderOffsets([999])).toEqual([1440])
  expect(normalizeReminderOffsets([], 43200)).toEqual([1440])
})

test('renderTemplate: substitui variáveis; faltantes/desconhecidas viram vazio', () => {
  expect(renderTemplate('Olá {patient_name}, dia {date}', { patient_name: 'Ana', date: '12/10/2026' }))
    .toBe('Olá Ana, dia 12/10/2026')
  // {time} ausente não deixa literal nem "undefined"
  expect(renderTemplate('às {time}h', {})).toBe('às h')
  expect(renderTemplate('{foo}', {})).toBe('')
})

test('planReminders: pula quem não tem telefone; usa primeiro nome e hora HH:MM', () => {
  const events = [
    { id: 'c1', ref_type: 'consultation', patient_id: 'p1', start_time: '14:30:00', patients: { full_name: 'Ana Maria Souza', phone: '5511999999999' } },
    { id: 's1', ref_type: 'surgery', patient_id: 'p2', start_time: null, patients: { full_name: 'João', phone: null } }, // sem telefone -> pula
    { id: 'c2', ref_type: 'consultation', patient_id: null, start_time: null, patients: { full_name: 'Bia', phone: '5511888888888' } },
  ]
  const plan = planReminders({
    events,
    template: 'Oi {patient_name}, dia {date} {time}',
    targetDate: '2026-10-12',
  })
  expect(plan).toHaveLength(2) // João foi pulado (sem telefone)
  expect(plan[0]).toMatchObject({ ref_type: 'consultation', ref_id: 'c1', patient_id: 'p1', phone: '5511999999999' })
  expect(plan[0].message).toBe('Oi Ana, dia 12/10/2026 14:30')
  // sem start_time, {time} fica vazio (sem "undefined" nem trailing estranho além do espaço do template)
  expect(plan[1].message).toBe('Oi Bia, dia 12/10/2026 ')
})

test('planFollowups: sem eventos -> lista vazia; evento sem nome usa fallback', () => {
  expect(planFollowups({ events: [], template: 'x', targetDate: '2026-10-09' })).toEqual([])
  const plan = planFollowups({
    events: [{ id: 'c9', ref_type: 'consultation', patient_id: 'p9', start_time: null, patients: { full_name: '', phone: '551130000000' } }],
    template: 'Olá {patient_name}!',
    targetDate: '2026-10-09',
  })
  expect(plan[0].message).toBe('Olá tudo bem!')
})

test('formatBRL: moeda determinística pt-BR', () => {
  expect(formatBRL(1234.5)).toBe('R$ 1.234,50')
  expect(formatBRL(0)).toBe('R$ 0,00')
  expect(formatBRL(999)).toBe('R$ 999,00')
  expect(formatBRL('2500')).toBe('R$ 2.500,00')
})

test('receivableDueDate: usa due_date (vencimento) com fallback igual à migração', () => {
  // cirurgia: due_date || date
  expect(receivableDueDate({ due_date: '2026-10-20', date: '2026-10-01' }, 'surgery')).toBe('2026-10-20')
  expect(receivableDueDate({ due_date: null, date: '2026-10-01' }, 'surgery')).toBe('2026-10-01')
  // consulta: due_date || forecast_payment_date || date
  expect(receivableDueDate({ due_date: null, forecast_payment_date: '2026-10-15', date: '2026-10-02' }, 'consultation')).toBe('2026-10-15')
  expect(receivableDueDate({ due_date: null, forecast_payment_date: null, date: '2026-10-02' }, 'consultation')).toBe('2026-10-02')
})

test('planPayments: só vencimento = alvo, com telefone; usa valor e data do vencimento', () => {
  const items = [
    { id: 'c1', source: 'billing_charge', billing_type:'PIX', patient_id: 'p1', due_date: '2026-10-20', value: 300, payment_link:'https://pay.test/c1', pix_payload:'000201', patients: { full_name: 'Ana Souza', phone: '5511999' } },
    // vence no alvo mas sem telefone -> pula
    { id: 's1', source: 'billing_charge', billing_type:'BOLETO', patient_id: 'p2', due_date: '2026-10-20', value: 5000, payment_link:'https://pay.test/s1', patients: { full_name: 'João', phone: null } },
    // vence em outro dia -> fora
    { id: 'c2', source: 'billing_charge', patient_id: 'p3', due_date: '2026-10-25', value: 400, patients: { full_name: 'Bia', phone: '5511888' } },
  ]
  const plan = planPayments({ items, template: '{patient_name}: {value} vence {date} {payment_type} {payment_link} {pix_code}', targetDueDate: '2026-10-20' })
  expect(plan).toHaveLength(1)
  expect(plan[0]).toMatchObject({ ref_type: 'billing_charge', ref_id: 'c1', patient_id: 'p1', phone: '5511999' })
  expect(plan[0].message).toBe('Ana: R$ 300,00 vence 20/10/2026 Pix https://pay.test/c1 000201')
})

test('planAnamnese: injeta {link} junto de nome e data; pula sem telefone', () => {
  const events = [
    { id: 'c1', ref_type: 'consultation', patient_id: 'p1', start_time: null, patients: { full_name: 'Ana Souza', phone: '5511999' } },
    { id: 'c2', ref_type: 'consultation', patient_id: 'p2', start_time: null, patients: { full_name: 'Bia', phone: null } }, // sem telefone -> pula
  ]
  const plan = planAnamnese({
    events,
    template: 'Oi {patient_name}, consulta {date}, ficha: {link}',
    targetDate: '2026-10-13',
    link: 'https://clinica.com/anamnese',
  })
  expect(plan).toHaveLength(1)
  expect(plan[0].message).toBe('Oi Ana, consulta 13/10/2026, ficha: https://clinica.com/anamnese')
})

test('retry de automação nunca reenvia quando o provider já aceitou', () => {
  const now = Date.parse('2026-10-16T12:00:00Z')
  expect(automationRetryAction({ status:'accepted', provider_message_id:'MSG-1', attempts:1 }, now)).toBe('persist')
  expect(automationRetryAction({ status:'failed', provider_message_id:'MSG-1', attempts:2 }, now)).toBe('persist')
  expect(automationRetryAction({ status:'sent', provider_message_id:'MSG-1' }, now)).toBe('skip')
})

test('retry de automação usa backoff e não abandona falha transitória', () => {
  const now = Date.parse('2026-10-16T12:00:00Z')
  expect(automationRetryAction({ status:'failed', attempts:1, last_attempt_at:'2026-10-16T11:57:00Z' }, now)).toBe('skip')
  expect(automationRetryAction({ status:'failed', attempts:1, last_attempt_at:'2026-10-16T11:54:00Z' }, now)).toBe('send')
  expect(automationRetryAction({ status:'pending', attempts:1, last_attempt_at:'2026-10-15T00:00:00Z' }, now)).toBe('skip')
})

test('retry preserva o número original e nunca migra silenciosamente para a configuração atual', () => {
  const original = { id:'number-a', active:true, provider:'evolution', provider_instance_name:'instance-a', connection_state:'open' }
  const configuredNow = { id:'number-b', active:true, provider:'evolution', provider_instance_name:'instance-b', connection_state:'open' }
  expect(automationRetryNumber({ whatsapp_number_id:'number-a' }, [configuredNow, original])).toBe(original)
  expect(automationRetryNumber({ whatsapp_number_id:'number-a' }, [configuredNow])).toBeNull()
  expect(automationRetryNumber({ whatsapp_number_id:'number-a' }, [{ ...original, connection_state:'close' }])).toBeNull()
  expect(automationRetryNumber({ whatsapp_number_id:'number-a', provider_message_id:'accepted-1' }, [{ ...original, connection_state:'close' }])?.id).toBe('number-a')
})
