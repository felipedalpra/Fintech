import { expect, test } from '@playwright/test'
import { describeAction, formatPeriod } from '../../src/lib/irisActionSummary.js'

const rows = (action, data) => Object.fromEntries(describeAction(action, data).rows.map(row => [row.label, row.value]))
const data = {
  consultations:[{ id:'1', patient:'Ana Costa', date:'2026-12-28', startTime:'09:00' }, { id:'11', patient:'Bruno Souza', date:'2026-12-29' }],
  surgeries:[{ id:'1', patient:'Carla Dias', date:'2027-01-05' }],
  expenses:[{ id:'e1', description:'Aluguel', value:1200, dueDate:'2026-12-10' }],
}

test('duração, porcentagem e parcela não aparecem como dinheiro', () => {
  const result = rows({ action:'create_appointment', details:{ appointment_type:'consultation', date:'2026-12-28', duration_minutes:60, installment_number:2, financial:{ value:450, invoice_issuance_percent:5, payment_method:'cartao' } } })
  expect(result).toMatchObject({ Tipo:'Consulta', Data:'28/12/2026', 'Duração':'60 min', Parcela:'2', 'Valor da consulta':'R$ 450,00', 'Nota fiscal':'5%', 'Forma de pagamento':'Cartão' })
})

test('mostra o compromisso certo, sem confundir IDs parecidos nem expor códigos', () => {
  expect(rows({ action:'cancel_appointment', details:{ appointment_id:'consultation:11' } }, data)).toEqual({ Consulta:'Bruno Souza, 29/12/2026' })
  expect(rows({ action:'cancel_appointment', details:{ appointment_id:'surgery:1' } }, data)).toEqual({ Cirurgia:'Carla Dias, 05/01/2027' })
  expect(rows({ action:'cancel_expense', details:{ expense_id:'e1', reason:'duplicada' } }, data)).toEqual({ 'Despesa atual':'Aluguel, R$ 1.200,00, vence em 10/12/2026', Motivo:'duplicada' })
})

test('avisa quando não acha o registro em vez de mostrar outro', () => {
  const result = describeAction({ action:'confirm_appointment', details:{ appointment_id:'consultation:999' } }, data)
  expect(result).toMatchObject({ title:'Confirmar compromisso', rows:[], unidentified:true })
})

test('texto escrito pela pessoa não é traduzido e taxa zero some', () => {
  expect(rows({ action:'create_expense', details:{ description:'pago', amount:0, fees_amount:0 } })).toEqual({ 'Descrição':'pago', Valor:'R$ 0,00' })
})

test('período em datas brasileiras', () => { expect(formatPeriod('2026-12-01/2026-12-25')).toBe('01/12/2026 a 25/12/2026') })
