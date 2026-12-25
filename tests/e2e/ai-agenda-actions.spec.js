import { expect, test } from '@playwright/test'

const PATIENT_ID = '22222222-2222-4222-8222-222222222222'
const CONSULTATION_ID = '44444444-4444-4444-8444-444444444444'

function todayIso() {
  const now = new Date()
  const pad = value => String(value).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

async function mockCopilotAgenda(page, options = {}) {
  const date = todayIso()
  const receiptScenario = options.scenario === 'receipt'
  const reversalScenario = options.scenario === 'receipt-reversal'
  const expenseScenario = options.scenario === 'expense'
  const expenseUpdateScenario = options.scenario === 'expense-update'
  const expenseCancelScenario = options.scenario === 'expense-cancel'
  const hasExpenseScenario = expenseScenario || expenseUpdateScenario || expenseCancelScenario
  let payload = {
    procedures:[], products:[], productSales:[], productPurchases:[], extraRevenues:[], expenses:hasExpenseScenario ? [{ id:'66666666-6666-4666-8666-666666666666', description:'Material cirúrgico', category:'materiais', value:expenseScenario ? 0 : 1200, dueDate:date, competenceDate:date, paymentDate:'', paymentMethod:'pix', status:'aberto' }] : [], assets:[], liabilities:[], goals:[], chartAccounts:[], surgeries:[],
    consultations:[{ id:CONSULTATION_ID, patient:'Ana Costa', patientId:PATIENT_ID, date, competenceDate:date, dueDate:date, startTime:'09:00', durationMinutes:60, consultationType:'avaliacao', value:(receiptScenario || reversalScenario) ? 1000 : 0, paymentStatus:reversalScenario ? 'pago' : 'pendente', paymentMethod:'pix', paymentType:'particular', paymentDate:reversalScenario ? date : '', receiptSettlements:reversalScenario ? { '1':{ receivedDate:date, amount:1000, method:'pix', status:'received' } } : {} }],
  }
  let executeCalls = 0
  let executeRequest = null

  await page.addInitScript(() => window.localStorage.setItem('surgimetrics_onboarded', 'true'))
  await page.route('**/rest/v1/**', async route => {
    const request = route.request()
    const url = new URL(request.url())
    const table = url.pathname.split('/').pop()
    if (table === 'procedures' && url.searchParams.get('select') === 'id') return route.fulfill({ status:404, json:{ code:'42P01', message:'legacy mode for e2e' } })
    if (table === 'user_finance_data') return route.fulfill({ json:[{ payload }] })
    if (table === 'patients') return route.fulfill({ json:[{ id:PATIENT_ID, full_name:'Ana Costa', active:true }] })
    return route.fulfill({ json:[] })
  })
  await page.route('**/api/google/calendar?action=status', route => route.fulfill({ json:{ configured:false, connected:false, links:{} } }))
  await page.route('**/api/financial-assistant**', async route => {
    const request = route.request()
    const body = request.method() === 'POST' ? request.postDataJSON() || {} : {}
    if (body.action === 'create-conversation') return route.fulfill({ status:201, json:{ conversation:{ id:'99999999-9999-4999-8999-999999999999', title:'Nova conversa', is_pinned:false } } })
    if (body.action === 'execute-agenda-action') {
      executeCalls += 1
      executeRequest = body
      if (body.confirmed !== true) return route.fulfill({ status:400, json:{ error:'Confirmação explícita obrigatória.', code:'CONFIRMATION_REQUIRED' } })
      if (receiptScenario) {
        payload = { ...payload, consultations:payload.consultations.map(item => item.id === CONSULTATION_ID ? { ...item, paymentStatus:'pago', paymentDate:body.details.received_date, receiptSettlements:{ '1':{ receivedDate:body.details.received_date, amount:body.details.amount, method:body.details.payment_method, status:'received' } } } : item) }
        return route.fulfill({ json:{ executed:true, action:body.agendaAction, recordId:CONSULTATION_ID, amount:body.details.amount } })
      }
      if (reversalScenario) {
        payload = { ...payload, consultations:payload.consultations.map(item => item.id === CONSULTATION_ID ? { ...item, paymentStatus:'pendente', paymentDate:'', receiptSettlements:{ '1':{ receivedDate:date, amount:1000, method:'pix', status:'reversed' } } } : item) }
        return route.fulfill({ json:{ executed:true, action:body.agendaAction, recordId:CONSULTATION_ID, installmentNumber:1, paymentStatus:'pendente' } })
      }
      if (expenseUpdateScenario) {
        payload = { ...payload, expenses:payload.expenses.map(item => item.id === '66666666-6666-4666-8666-666666666666' ? { ...item, description:body.details.description, value:body.details.amount, status:body.details.status } : item) }
        return route.fulfill({ json:{ executed:true, action:body.agendaAction, recordId:'66666666-6666-4666-8666-666666666666', amount:body.details.amount } })
      }
      if (expenseCancelScenario) {
        payload = { ...payload, expenses:payload.expenses.map(item => item.id === '66666666-6666-4666-8666-666666666666' ? { ...item, status:'cancelado' } : item) }
        return route.fulfill({ json:{ executed:true, action:body.agendaAction, recordId:'66666666-6666-4666-8666-666666666666' } })
      }
      if (expenseScenario) {
        payload = { ...payload, expenses:[...payload.expenses, { id:'77777777-7777-4777-8777-777777777777', description:body.details.description, category:body.details.category, value:body.details.amount, dueDate:body.details.due_date, competenceDate:body.details.competence_date, paymentDate:body.details.payment_date || '', paymentMethod:body.details.payment_method || '', status:body.details.status }] }
        return route.fulfill({ json:{ executed:true, action:body.agendaAction, recordId:'77777777-7777-4777-8777-777777777777', amount:body.details.amount } })
      }
      payload = { ...payload, consultations:[...payload.consultations, { id:'55555555-5555-4555-8555-555555555555', patient:'Bruno Souza', patientId:PATIENT_ID, date, competenceDate:date, dueDate:date, startTime:'15:00', durationMinutes:60, consultationType:'avaliacao', value:0, paymentStatus:'pendente', paymentMethod:'pix', paymentType:'particular' }] }
      return route.fulfill({ json:{ executed:true, action:body.agendaAction, recordId:'55555555-5555-4555-8555-555555555555' } })
    }
    if (body.question) return route.fulfill({ json:{
      answer:(receiptScenario || reversalScenario) ? 'Encontrei a conta da Ana Costa. Confira a ação e confirme.' : hasExpenseScenario ? 'Preparei a despesa. Confira os dados e confirme.' : 'Encontrei o horário das 15:00. Confirme para criar a consulta.', source:'openai', mode:'tool_assisted', evidence:[], conversationId:'99999999-9999-4999-8999-999999999999', assistantMessageId:'77777777-7777-4777-8777-777777777777',
      pendingAction:receiptScenario ? {
        action:'register_receipt', available:true, confirmationRequired:true, status:'pending_confirmation',
        details:{ patient_name:'Ana Costa', source_type:'consultation', source_id:CONSULTATION_ID, installment_number:1, amount:1000, received_date:date, payment_method:'pix', fees_amount:0, interest_amount:0, discount_amount:0 },
      } : reversalScenario ? {
        action:'reverse_receipt', available:true, confirmationRequired:true, status:'pending_confirmation',
        details:{ patient_name:'Ana Costa', source_type:'consultation', source_id:CONSULTATION_ID, installment_number:1, reason:'recebimento lançado em duplicidade' },
      } : expenseScenario ? {
        action:'create_expense', available:true, confirmationRequired:true, status:'pending_confirmation',
        details:{ description:'Material cirúrgico', category:'materiais', amount:1200, due_date:date, competence_date:date, payment_date:null, payment_method:'pix', status:'aberto', supplier_name:null, financial_account_id:null },
      } : expenseUpdateScenario ? {
        action:'update_expense', available:true, confirmationRequired:true, status:'pending_confirmation',
        details:{ expense_id:'66666666-6666-4666-8666-666666666666', description:'Material cirúrgico corrigido', category:null, amount:1350, due_date:null, competence_date:null, payment_date:null, payment_method:null, status:'aberto', supplier_name:null },
      } : expenseCancelScenario ? {
        action:'cancel_expense', available:true, confirmationRequired:true, status:'pending_confirmation',
        details:{ expense_id:'66666666-6666-4666-8666-666666666666', reason:'lançamento duplicado' },
      } : {
        action:'create_appointment', available:true, confirmationRequired:true, status:'pending_confirmation',
        action:'create_appointment', available:true, confirmationRequired:true, status:'pending_confirmation',
        details:{ appointment_type:'consultation', date, start_time:'15:00', duration_minutes:60, patient_name:'Bruno Souza', consultation_type:'avaliacao', procedure_id:null, notes:null,
          financial:{ value:450, total_value:null, due_date:date, payment_method:'cartao', payment_status:'pendente', payment_date:null, invoice_issuance_percent:5, payment_type:'particular', insurance:null, hospital_cost:null, anesthesia_cost:null, material_cost:null, instrumentation_cost:null, prosthesis_cost:null, other_costs:null, third_party_passthrough_value:null, signal_amount:null, signal_date:null, signal_payment_method:null, payment_mode:'unico', payment_schedule_mode:'unica', mix_method_a:null, mix_method_b:null, mix_amount_a:null, mix_amount_b:null, payments:[] },
        },
      },
    } })
    return route.fulfill({ json:{ conversations:[] } })
  })

  return { getPayload:() => payload, getExecuteCalls:() => executeCalls, getExecuteRequest:() => executeRequest }
}

test('não executa ação da agenda sem confirmação explícita', async ({ page }) => {
  const store = await mockCopilotAgenda(page)
  await page.goto('/app/calendar')
  await page.getByTitle('Falar com a Íris').click()
  await page.getByPlaceholder('Pergunte ou peça algo à Íris').fill('Cria uma consulta para Bruno Souza hoje às 15h')
  await page.getByRole('button', { name:'Enviar', exact:true }).click()

  await expect(page.getByRole('button', { name:'Confirmar ação' })).toBeVisible()
  expect(store.getExecuteCalls()).toBe(0)
  expect(store.getPayload().consultations).toHaveLength(1)
})

test('confirma ação, executa uma vez e atualiza a Agenda sem recarregar a página', async ({ page }) => {
  const store = await mockCopilotAgenda(page)
  await page.goto('/app/calendar')
  await page.getByTitle('Falar com a Íris').click()
  await page.getByPlaceholder('Pergunte ou peça algo à Íris').fill('Cria uma consulta para Bruno Souza hoje às 15h')
  await page.getByRole('button', { name:'Enviar', exact:true }).click()
  await page.getByRole('button', { name:'Confirmar ação' }).click()

  await expect(page.getByText('Ação executada com sucesso.', { exact:false })).toBeVisible()
  await expect.poll(() => store.getExecuteCalls()).toBe(1)
  await expect.poll(() => store.getPayload().consultations.length).toBe(2)
  await expect(page.getByText('Bruno Souza', { exact:true })).toBeVisible()
})

test('registra recebimento somente após confirmação e atualiza a conta', async ({ page }) => {
  const store = await mockCopilotAgenda(page, { scenario:'receipt' })
  const date = todayIso()
  await page.goto('/app/calendar')
  await page.getByTitle('Falar com a Íris').click()
  await page.getByPlaceholder('Pergunte ou peça algo à Íris').fill('Registra R$ 1.000 da consulta da Ana Costa hoje via Pix')
  await page.getByRole('button', { name:'Enviar', exact:true }).click()

  await expect(page.getByRole('button', { name:'Confirmar ação' })).toBeVisible()
  await expect(page.getByText('R$ 1.000,00', { exact:false })).toBeVisible()
  expect(store.getExecuteCalls()).toBe(0)
  expect(store.getPayload().consultations[0].paymentStatus).toBe('pendente')

  await page.getByRole('button', { name:'Confirmar ação' }).click()
  await expect(page.getByText('Ação executada com sucesso.', { exact:false })).toBeVisible()
  await expect.poll(() => store.getExecuteCalls()).toBe(1)
  expect(store.getExecuteRequest()).toMatchObject({ confirmed:true, agendaAction:'register_receipt', details:{ amount:1000, payment_method:'pix', source_id:CONSULTATION_ID } })
  expect(store.getPayload().consultations[0]).toMatchObject({ paymentStatus:'pago', paymentDate:date })
})

test('estorna recebimento somente após confirmação e reabre a parcela', async ({ page }) => {
  const store = await mockCopilotAgenda(page, { scenario:'receipt-reversal' })
  await page.goto('/app/calendar')
  await page.getByTitle('Falar com a Íris').click()
  await page.getByPlaceholder('Pergunte ou peça algo à Íris').fill('Estorna o recebimento da parcela da Ana Costa lançado em duplicidade')
  await page.getByRole('button', { name:'Enviar', exact:true }).click()

  await expect(page.getByRole('button', { name:'Confirmar ação' })).toBeVisible()
  expect(store.getExecuteCalls()).toBe(0)
  expect(store.getPayload().consultations[0].paymentStatus).toBe('pago')

  await page.getByRole('button', { name:'Confirmar ação' }).click()
  await expect(page.getByText('Ação executada com sucesso.', { exact:false })).toBeVisible()
  await expect.poll(() => store.getExecuteCalls()).toBe(1)
  expect(store.getExecuteRequest()).toMatchObject({ confirmed:true, agendaAction:'reverse_receipt', details:{ installment_number:1, source_id:CONSULTATION_ID } })
  expect(store.getPayload().consultations[0]).toMatchObject({ paymentStatus:'pendente', receiptSettlements:{ '1':{ status:'reversed' } } })
})

test('cria despesa somente após confirmação explícita', async ({ page }) => {
  const store = await mockCopilotAgenda(page, { scenario:'expense' })
  await page.goto('/app/calendar')
  await page.getByTitle('Falar com a Íris').click()
  await page.getByPlaceholder('Pergunte ou peça algo à Íris').fill('Lança uma despesa de R$ 1.200 de material cirúrgico para hoje')
  await page.getByRole('button', { name:'Enviar', exact:true }).click()

  await expect(page.getByRole('button', { name:'Confirmar ação' })).toBeVisible()
  expect(store.getExecuteCalls()).toBe(0)
  expect(store.getPayload().expenses).toHaveLength(1)

  await page.getByRole('button', { name:'Confirmar ação' }).click()
  await expect(page.getByText('Ação executada com sucesso.', { exact:false })).toBeVisible()
  await expect.poll(() => store.getExecuteCalls()).toBe(1)
  expect(store.getExecuteRequest()).toMatchObject({ confirmed:true, agendaAction:'create_expense', details:{ amount:1200, category:'materiais' } })
  expect(store.getPayload().expenses).toHaveLength(2)
})

test('corrige uma despesa somente após confirmação explícita', async ({ page }) => {
  const store = await mockCopilotAgenda(page, { scenario:'expense-update' })
  await page.goto('/app/calendar')
  await page.getByTitle('Falar com a Íris').click()
  await page.getByPlaceholder('Pergunte ou peça algo à Íris').fill('Corrige a despesa de material cirúrgico para R$ 1.350')
  await page.getByRole('button', { name:'Enviar', exact:true }).click()
  await expect(page.getByRole('button', { name:'Confirmar ação' })).toBeVisible()
  expect(store.getExecuteCalls()).toBe(0)
  await page.getByRole('button', { name:'Confirmar ação' }).click()
  await expect(page.getByText('Ação executada com sucesso.', { exact:false })).toBeVisible()
  expect(store.getExecuteRequest()).toMatchObject({ confirmed:true, agendaAction:'update_expense', details:{ amount:1350 } })
  expect(store.getPayload().expenses[0]).toMatchObject({ value:1350, description:'Material cirúrgico corrigido' })
})

test('cancela uma despesa somente após confirmação explícita', async ({ page }) => {
  const store = await mockCopilotAgenda(page, { scenario:'expense-cancel' })
  await page.goto('/app/calendar')
  await page.getByTitle('Falar com a Íris').click()
  await page.getByPlaceholder('Pergunte ou peça algo à Íris').fill('Cancela a despesa duplicada de material cirúrgico')
  await page.getByRole('button', { name:'Enviar', exact:true }).click()
  await expect(page.getByRole('button', { name:'Confirmar ação' })).toBeVisible()
  expect(store.getExecuteCalls()).toBe(0)
  await page.getByRole('button', { name:'Confirmar ação' }).click()
  await expect(page.getByText('Ação executada com sucesso.', { exact:false })).toBeVisible()
  expect(store.getExecuteRequest()).toMatchObject({ confirmed:true, agendaAction:'cancel_expense', details:{ expense_id:'66666666-6666-4666-8666-666666666666' } })
  expect(store.getPayload().expenses[0].status).toBe('cancelado')
})
