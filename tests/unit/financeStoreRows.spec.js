import { expect, test } from '@playwright/test'
import { mapExtraRevenuesRows, mapSurgeriesRows, surgeryFromRow } from '../../src/lib/financeStoreRows.js'

test('receita pendente não envia string vazia para coluna date do Supabase', () => {
  const [row] = mapExtraRevenuesRows('user-1', {
    extraRevenues:[{
      id:'revenue-1',
      description:'Mentoria',
      category:'outras_receitas',
      value:100,
      date:'',
      competenceDate:'2026-10-12',
      dueDate:'2026-11-12',
      receivedDate:null,
      originLabel:'Instagram',
      status:'pendente',
    }],
  })

  expect(row.date).toBe('2026-10-12')
  expect(row.received_date).toBeNull()
  expect(row.competence_date).toBe('2026-10-12')
  expect(row.due_date).toBe('2026-11-12')
  expect(row.origin_label).toBe('Instagram')
})

test('lançamentos antigos sem descrição recebem fallback não nulo no payload', () => {
  const [revenue] = mapExtraRevenuesRows('user-1', {
    extraRevenues:[{ id:'revenue-legacy', value:10, date:'2026-11-27' }],
  })

  expect(revenue.description).toBe('Receita sem descrição')
})

test('sinal da cirurgia percorre o ciclo Supabase ida e volta', () => {
  const surgery = { id:'surgery-signal', patient:'Ana', totalValue:100000, signalAmount:5000, signalDate:'2026-11-20', signalPaymentMethod:'cartao', date:'2026-11-28' }
  const [row] = mapSurgeriesRows('user-1', { surgeries:[surgery] })
  expect(row).toMatchObject({ signal_amount:5000, signal_date:'2026-11-20', signal_payment_method:'cartao' })
  expect(surgeryFromRow(row)).toMatchObject({ signalAmount:5000, signalDate:'2026-11-20', signalPaymentMethod:'cartao' })
})
