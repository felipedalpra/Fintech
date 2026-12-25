import { expect, test } from '@playwright/test'
import {
  AssistantError,
  FINANCIAL_ASSISTANT_TOOLS,
  executeAgendaTool,
  executeAgendaAction,
  executeFinancialTool,
  executeReadyReport,
  extractResponseText,
  findFunctionCalls,
  mapFinancialRows,
  isAgendaToolName,
  parseFunctionArguments,
  buildConversationTitle,
  sanitizeLegacyFinancialData,
  sanitizeConversationTitle,
  sanitizeHistory,
  normalizeAgendaFinancial,
  validateAssistantPayload,
  buildContinuationQuestion,
  classifyAssistantRequest,
  sanitizeAssistantAnswer,
} from '../../api/_lib/financialAssistant.js'

test('guardrails permitem saudações, reconhecem o escopo da plataforma e recusam código externo', () => {
  expect(classifyAssistantRequest('Oi, tudo bem?')).toBe('greeting')
  expect(classifyAssistantRequest('Oi coruja')).toBe('greeting')
  expect(classifyAssistantRequest('Oi Íris')).toBe('greeting')
  expect(classifyAssistantRequest('Olá assistente, tudo certo?')).toBe('greeting')
  expect(classifyAssistantRequest('Bom dia, mostre as consultas de amanhã')).toBe('platform')
  expect(classifyAssistantRequest('Qual é o meu próximo compromisso?')).toBe('platform')
  expect(classifyAssistantRequest('Mostre os recebíveis da Alice Mucenic')).toBe('platform')
  expect(classifyAssistantRequest('Quais pacientes estão inadimplentes?')).toBe('platform')
  expect(classifyAssistantRequest('Exporte o faturamento por procedimento para Excel')).toBe('platform')
  expect(classifyAssistantRequest('Tem horário livre para retorno amanhã?')).toBe('platform')
  expect(classifyAssistantRequest('Confirme a consulta da Ana e envie o lembrete')).toBe('platform')
  expect(classifyAssistantRequest('Mostre o pipeline de oportunidades do CRM')).toBe('platform')
  expect(classifyAssistantRequest('Faça um gráfico da rentabilidade deste mês')).toBe('platform')
  expect(classifyAssistantRequest('Faça uma função em Python que determina se um número é par')).toBe('out_of_scope')
})

test('linguagem livre e respostas curtas chegam à IA em vez de cair na recusa pronta', () => {
  for (const text of ['verifique', 'sim', 'pode', 'isso aí', 'e a próxima?', 'quem tá me devendo?', 'quanto entrou hj', 'como tá amanhã?', 'qual a programação de amanhã?', 'Mostre os recebíveis da Ana']) {
    expect(classifyAssistantRequest(text), text).toBe('platform')
  }
  expect(classifyAssistantRequest('tudo certo')).toBe('greeting')
  expect(classifyAssistantRequest('tudo certo', [{ role:'assistant', content:'Posso seguir com esses dados?' }])).toBe('platform')
})

test('datas da resposta saem no formato brasileiro', () => {
  expect(sanitizeAssistantAnswer('De 2026-12-21 a 2026-12-27')).toBe('De 21/12/2026 a 27/12/2026')
})

function fakeSupabase(initial) {
  const tables = Object.fromEntries(Object.entries(initial).map(([key, rows]) => [key, rows.map(row => ({ ...row }))]))
  const rpcCalls = []
  const from = table => {
    const state = { table, mode:'select', patch:null, insertRow:null, filters:[] }
    const builder = {
      select() { if (state.mode !== 'update' && state.mode !== 'insert') state.mode = 'select'; return builder },
      update(patch) { state.mode = 'update'; state.patch = patch; return builder },
      insert(row) { state.mode = 'insert'; state.insertRow = { ...row, id:row.id || 'generated-task-id' }; return builder },
      eq(column, value) { state.filters.push(row => String(row[column]) === String(value)); return builder },
      is(column, value) { state.filters.push(row => value === null ? row[column] == null : row[column] === value); return builder },
      ilike(column, value) { const needle = String(value).toLowerCase().replace(/^%|%$/g, ''); state.filters.push(row => String(row[column] || '').toLowerCase().includes(needle)); return builder },
      limit() { return builder },
      single() { state.single = true; return resolve() },
      maybeSingle() { state.single = true; return resolve() },
      then(resolvePromise, rejectPromise) { return resolve().then(resolvePromise, rejectPromise) },
    }
    const resolve = async () => {
      const rows = tables[table] || []
      if (state.mode === 'insert') {
        tables[table] = [...rows, state.insertRow]
        return { data:{ id:state.insertRow.id }, error:null }
      }
      const matching = rows.filter(row => state.filters.every(filter => filter(row)))
      if (state.mode === 'update') {
        matching.forEach(row => Object.assign(row, state.patch))
        return { data:matching.length ? { id:matching[0].id } : null, error:null }
      }
      return { data:state.single ? (matching[0] || null) : matching, error:null }
    }
    return builder
  }
  return {
    from,
    tables,
    rpc(name, args) {
      rpcCalls.push({ name, args })
      return Promise.resolve({ data:{ paymentStatus:'pendente', receiptSettlements:args.p_next_receipt_settlements, receiptDate:null }, error:null })
    },
    rpcCalls,
  }
}

const data = {
  procedures:[{ id:'p1', name:'Rinoplastia', price:10_000 }],
  surgeries:[{
    id:'s1', patient:'', procedureId:'p1', totalValue:10_000, date:'2026-10-02',
    paymentStatus:'pago', paymentDate:'2026-10-02',
    hospitalCost:0, anesthesiaCost:0, materialCost:3_000, otherCosts:0, invoiceIssuancePercent:0,
  }],
  consultations:[{
    id:'c1', patient:'', date:'2026-10-03', consultationType:'avaliacao', value:500,
    paymentType:'particular', paymentMethod:'pix', invoiceIssuancePercent:10,
    paymentStatus:'pago', paymentDate:'2026-10-03', forecastPaymentDate:'',
  }],
  products:[],
  productSales:[],
  productPurchases:[],
  extraRevenues:[],
  expenses:[
    { id:'e1', description:'', category:'marketing', value:1_000, dueDate:'2026-10-04', paymentDate:'2026-10-04', status:'pago' },
    { id:'e2', description:'', category:'aluguel', value:2_000, dueDate:'2026-10-20', paymentDate:'', status:'aberto' },
  ],
  assets:[],
  liabilities:[],
  goals:[{ id:'g1', name:'Meta mensal', metric:'faturamento', target:20_000, period:'mensal', dueDate:'2026-10-31' }],
  recurrences:[],
}

test('schemas das ferramentas usam modo estrito', () => {
  expect(FINANCIAL_ASSISTANT_TOOLS.length).toBeGreaterThanOrEqual(17)
  for (const item of FINANCIAL_ASSISTANT_TOOLS) {
    expect(item.type).toBe('function')
    expect(item.strict).toBe(true)
    expect(item.parameters.additionalProperties).toBe(false)
    expect(new Set(item.parameters.required)).toEqual(new Set(Object.keys(item.parameters.properties)))
  }
})

test('relatórios prontos geram estrutura exportável para os cinco cenários', () => {
  const reportData = {
    ...data,
    surgeries:[{ ...data.surgeries[0], patient:'Ana Costa', procedureId:'p1' }],
    consultations:[{ ...data.consultations[0], patient:'Bruna Lima' }],
    expenses:data.expenses,
  }
  const agendaData = {
    consultations:[{ id:'c1', patient:'Bruna Lima', date:'2026-10-03', startTime:'09:00', durationMinutes:60, consultationType:'avaliação', archivedAt:null }],
    surgeries:[], tasks:[], followups:[], opps:[{ id:'o1', stage:'Consulta', status:'aberta' }, { id:'o2', stage:'Orçamento', status:'aberta' }], procedures:[],
  }
  for (const reportType of ['monthly_summary', 'procedure_performance', 'overdue_receivables', 'patient_receivables', 'weekly_schedule', 'crm_funnel']) {
    const report = executeReadyReport({ report_type:reportType }, reportData, agendaData, '2026-10-05')
    expect(report.reportType).toBe(reportType)
    expect(report.title).toBeTruthy()
    expect(report.period.start).toMatch(/^2026-/)
    expect(Array.isArray(report.columns)).toBe(true)
    expect(Array.isArray(report.rows)).toBe(true)
  }
})

test('relatório de atraso inclui paciente e parcela quando o vínculo está disponível', () => {
  const report = executeReadyReport({ report_type:'overdue_receivables', start_date:'2026-12-01', end_date:'2026-12-21' }, {
    receivables:[
      { patientName:'Ana Costa', sourceType:'surgery', description:'Mastopexia', installmentNumber:2, installmentsTotal:3, amount:1333.33, dueDate:'2026-12-14' },
      { patientName:'Bruna Lima', sourceType:'consultation', description:'Avaliação', installmentNumber:1, installmentsTotal:1, amount:200, dueDate:'2026-12-20' },
    ],
  }, {}, '2026-12-21')
  expect(report.columns.map(column => column.key)).toContain('patientName')
  expect(report.rows).toEqual(expect.arrayContaining([
    expect.objectContaining({ patientName:'Ana Costa', installment:'2/3', category:'Mastopexia' }),
    expect.objectContaining({ patientName:'Bruna Lima', installment:'integral' }),
  ]))
})

test('relatório por paciente usa competência e inclui parcela, procedimento, valor e vencimento', () => {
  const report = executeReadyReport({ report_type:'patient_receivables', start_date:'2026-12-01', end_date:'2026-12-21' }, {
    receivables:[
      { patientName:'Bruna Lima', sourceType:'surgery', description:'Mastopexia', competenceDate:'2026-12-05', installmentNumber:2, installmentsTotal:3, amount:5000, dueDate:'2027-01-05', status:'pendente' },
      { patientName:'Ana Costa', sourceType:'consultation', description:'Avaliação', referenceDate:'2026-12-10', installmentNumber:1, installmentsTotal:1, amount:200, dueDate:'2026-12-10', status:'pago' },
      { patientName:'Fora do período', sourceType:'consultation', description:'Retorno', referenceDate:'2026-11-30', installmentNumber:1, installmentsTotal:1, amount:100, dueDate:'2026-12-01' },
    ],
  }, {}, '2026-12-21')
  expect(report.title).toBe('Contas a receber por paciente')
  expect(report.rows).toEqual(expect.arrayContaining([
    expect.objectContaining({ patientName:'Ana Costa', installment:'integral', category:'Avaliação', value:200, dueDate:'2026-12-10', status:'pago' }),
    expect.objectContaining({ patientName:'Bruna Lima', installment:'2/3', category:'Mastopexia', value:5000, dueDate:'2027-01-05' }),
  ]))
  expect(report.rows).toHaveLength(2)
})

test('funil comercial soma valor estimado por etapa', () => {
  const report = executeReadyReport({ report_type:'crm_funnel' }, {}, {
    consultations:[], surgeries:[], tasks:[], followups:[], procedures:[],
    opps:[
      { id:'o1', stage:'Consulta', status:'aberta', value:10000 },
      { id:'o2', stage:'Consulta', status:'aberta', value:5000 },
      { id:'o3', stage:'Orçamento', status:'aberta', value:20000 },
      { id:'o4', stage:'Orçamento', status:'arquivado', value:90000 },
    ],
  }, '2026-12-21')
  expect(report.columns.map(column => column.key)).toEqual(['stage', 'count', 'estimatedValue'])
  expect(report.rows).toEqual(expect.arrayContaining([
    expect.objectContaining({ stage:'Consulta', count:2, estimatedValue:15000 }),
    expect.objectContaining({ stage:'Orçamento', count:1, estimatedValue:20000 }),
  ]))
})

test('resumo financeiro pronto inclui indicadores na tabela exportável', () => {
  const report = executeReadyReport({ report_type:'monthly_summary' }, {
    surgeries:[], consultations:[], expenses:[{ id:'e1', date:'2026-12-10', value:300, category:'Administrativo', status:'pago' }],
    receivables:[], payables:[], cashMovements:[],
  }, {}, '2026-12-21')
  expect(report.columns.map(column => column.key)).toEqual(['category', 'total', 'percentage'])
  expect(report.rows.map(row => row.category)).toEqual(expect.arrayContaining(['Receita', 'Despesas', 'Lucro líquido', 'Margem líquida', 'Caixa realizado', 'Saldo projetado']))
})

test('tools de agenda consultam compromissos e detectam conflitos', () => {
  expect(isAgendaToolName('get_schedule')).toBe(true)
  const agenda = {
    consultations:[{ id:'c1', date:'2026-12-16', startTime:'10:00', durationMinutes:60, patient:'Ana', patientId:'p1', consultationType:'avaliacao' }],
    surgeries:[{ id:'s1', date:'2026-12-16', startTime:'10:30', durationMinutes:180, patient:'Bruno', patientId:'p2', procedureId:'proc1' }],
    tasks:[], opps:[], procedures:[{ id:'proc1', name:'Rinoplastia' }],
  }
  const schedule = executeAgendaTool('get_schedule', { start_date:'2026-12-16', end_date:'2026-12-16', types:[], patient_name:null, limit:20 }, agenda, '2026-12-16')
  expect(schedule.events.map(item => item.id)).toEqual(['consultation:c1', 'surgery:s1'])
  const conflicts = executeAgendaTool('get_schedule_conflicts', { start_date:'2026-12-16', end_date:'2026-12-16', limit:20 }, agenda, '2026-12-16')
  expect(conflicts.conflicts.map(item => item.id)).toEqual(['consultation:c1', 'surgery:s1'])
})

test('busca procedimentos por nome ou parte do nome', () => {
  const result = executeAgendaTool('search_procedures', { name:'mastopexia', limit:10 }, { procedures:[{ id:'p1', name:'Mastopexia com prótese', price:20000, durationHours:3 }, { id:'p2', name:'Rinoplastia', price:18000 }] }, '2026-12-16')
  expect(result.procedures).toEqual([{ id:'p1', name:'Mastopexia com prótese', price:20000, durationHours:3 }])
})

test('horários disponíveis não incluem fins de semana nem sobreposições', () => {
  const agenda = {
    consultations:[{ id:'c1', date:'2026-12-16', startTime:'10:00', durationMinutes:60, patient:'Ana', consultationType:'avaliacao' }],
    surgeries:[], tasks:[], opps:[], procedures:[],
  }
  const result = executeAgendaTool('get_available_slots', { start_date:'2026-12-16', end_date:'2026-12-16', appointment_type:'consultation', duration_minutes:60, day_start:'09:00', day_end:'12:00', limit:10 }, agenda, '2026-12-16')
  expect(result.slots.map(item => item.startTime)).toEqual(['09:00', '11:00'])
})

test('ações de agenda exigem confirmação e não gravam diretamente', () => {
  const result = executeAgendaTool('create_appointment', { appointment_type:'consultation', date:'2026-12-17', start_time:'15:00', duration_minutes:60, patient_name:'Ana', notes:null, confirmation_token:null }, {}, '2026-12-16')
  expect(result).toMatchObject({ action:'create_appointment', confirmationRequired:true, status:'pending_confirmation' })
})

test('lembrete e confirmação de agenda ficam disponíveis após preparação', () => {
  const reminder = executeAgendaTool('send_appointment_reminder', {
    appointment_id:'consultation:9f8c7b6a-1234-4abc-8def-1234567890ab',
    channel:'whatsapp',
    message:'Olá, Ana! Confirmamos sua consulta amanhã às 15h.',
    whatsapp_number_id:null,
    confirmation_token:null,
  }, {}, '2026-12-17')
  expect(reminder).toMatchObject({ action:'send_appointment_reminder', available:true, confirmationRequired:true, status:'pending_confirmation' })

  const confirmation = executeAgendaTool('confirm_appointment', {
    appointment_id:'consultation:9f8c7b6a-1234-4abc-8def-1234567890ab',
    confirmation_token:null,
  }, {}, '2026-12-17')
  expect(confirmation).toMatchObject({ action:'confirm_appointment', available:true, confirmationRequired:true, status:'pending_confirmation' })
})

test('registro de recebimento exige confirmação e preserva o valor informado', () => {
  const result = executeAgendaTool('register_receipt', { patient_name:'Ana Costa', source_type:'surgery', source_id:null, reference_date:null, installment_number:null, amount:5000, received_date:'2026-12-16', payment_method:'pix', fees_amount:0, interest_amount:0, discount_amount:0, confirmation_token:null }, {}, '2026-12-16')
  expect(result).toMatchObject({ action:'register_receipt', confirmationRequired:true, status:'pending_confirmation' })
  expect(result.details.amount).toBe(5000)
})

test('lista recebíveis em aberto por paciente, descrição e valor da parcela', () => {
  const result = executeFinancialTool('get_open_receivables', {
    patient_name:'Alice', source_type:'consultation', description_query:'avaliacao', amount:66.66,
    due_start:null, due_end:null, limit:20,
  }, {
    receivables:[
      { sourceType:'consultation', sourceId:'c1', patientName:'Alice Mucenic', description:'avaliacao', serviceDate:'2026-11-13', referenceDate:'2026-11-13', installmentNumber:2, installmentsTotal:3, dueDate:'2026-12-13', amount:66.66 },
      { sourceType:'consultation', sourceId:'c2', patientName:'Alice Mucenic', description:'retorno', serviceDate:'2026-12-01', referenceDate:'2026-12-01', installmentNumber:1, installmentsTotal:1, dueDate:'2026-12-20', amount:200 },
    ],
  })
  expect(result.recordCount).toBe(1)
  expect(result.items[0]).toMatchObject({ sourceId:'c1', installmentNumber:2, amount:66.66, dueDate:'2026-12-13' })
})

test('detalha parcelas pagas e abertas para localizar um estorno', () => {
  const result = executeFinancialTool('get_receivable_details', {
    patient_name:'Alice', source_type:'consultation', description_query:'avaliacao', reference_date:'2026-11-13', installment_number:2, limit:10,
  }, {
    receivableDetails:[{
      sourceType:'consultation', sourceId:'c1', patientName:'Alice Mucenic', description:'avaliacao', referenceDate:'2026-11-13', paymentStatus:'pago', paymentDate:'2026-12-17', totalAmount:200,
      installments:[
        { installmentNumber:1, amount:100, dueDate:'2026-11-13', settlementDate:'2026-11-13', paymentMethod:'pix', status:'paid' },
        { installmentNumber:2, amount:100, dueDate:'2026-12-13', settlementDate:'2026-12-17', paymentMethod:'pix', status:'paid' },
      ],
    }],
  })
  expect(result.recordCount).toBe(1)
  expect(result.items[0].installments).toEqual([{ installmentNumber:2, amount:100, dueDate:'2026-12-13', settlementDate:'2026-12-17', paymentMethod:'pix', status:'paid' }])
})

test('consulta oportunidades do CRM e exige confirmação para ações', () => {
  const data = { opps:[{ id:'opp-1', title:'Mastopexia', patient:'Alice', stage:'orcamento', status:'aberto', value:20000, nextAction:'Enviar orçamento', nextActionDue:'2026-12-20' }, { id:'opp-2', title:'Rinoplastia', patient:'Bruno', stage:'consulta', status:'aberto', value:15000 }] }
  const result = executeAgendaTool('get_crm_opportunities', { patient_name:'Alice', stage:null, status:'aberto', limit:10 }, data, '2026-12-17')
  expect(result).toMatchObject({ recordCount:1, opportunities:[{ id:'opp-1', patientName:'Alice', stage:'orcamento' }] })
  const action = executeAgendaTool('move_opportunity_stage', { opportunity_id:'opp-1', stage:'exs_solicitados', confirmation_token:null }, data, '2026-12-17')
  expect(action).toMatchObject({ action:'move_opportunity_stage', confirmationRequired:true, status:'pending_confirmation' })
})

test('ações financeiras de despesa exigem confirmação antes de gravar', () => {
  const result = executeAgendaTool('create_expense', {
    description:'Material cirúrgico', category:'materiais', amount:1200, due_date:'2026-12-20', competence_date:'2026-12-17',
    payment_date:null, payment_method:'pix', status:'aberto', supplier_name:null, financial_account_id:null, confirmation_token:null,
  }, {}, '2026-12-17')
  expect(result).toMatchObject({ action:'create_expense', confirmationRequired:true, status:'pending_confirmation' })
  expect(result.details.amount).toBe(1200)
})

test('baixa confirmada atualiza origem, parcela e título financeiro e bloqueia repetição', async () => {
  const supabase = fakeSupabase({
    consultations:[{ id:'c-receipt', user_id:'user-1', patient:'Alice Mucenic', date:'2026-11-13', value:66.66, payment_status:'pendente', payment_method:'pix', consultation_type:'avaliacao', receipt_settlements:{} }],
    financial_entries:[{ id:'entry-1', user_id:'user-1', source_type:'consultation', source_id:'c-receipt', source_component:'revenue', status:'pending', archived_at:null }],
    financial_installments:[{ id:'installment-1', user_id:'user-1', financial_entry_id:'entry-1', installment_number:1, source_installment_number:1, amount:66.66, paid_amount:0, status:'pending', archived_at:null }],
  })
  const details = { patient_name:'Alice Mucenic', source_type:'consultation', source_id:'c-receipt', reference_date:'2026-11-13', installment_number:1, amount:66.66, received_date:'2026-12-17', payment_method:'pix', fees_amount:0, interest_amount:0, discount_amount:0 }
  const result = await executeAgendaAction(supabase, 'user-1', 'mark_installment_paid', details)
  expect(result).toMatchObject({ executed:true, action:'mark_installment_paid', installmentNumber:1, amount:66.66 })
  expect(supabase.tables.consultations[0]).toMatchObject({ payment_status:'pago', payment_date:'2026-12-17' })
  expect(supabase.tables.financial_installments[0]).toMatchObject({ paid_amount:66.66, settlement_date:'2026-12-17', status:'paid' })
  expect(supabase.tables.financial_entries[0].status).toBe('paid')
  await expect(executeAgendaAction(supabase, 'user-1', 'mark_installment_paid', details)).rejects.toMatchObject({ code:'RECEIVABLE_ALREADY_PAID' })
})

test('estorno confirmado usa a parcela localizada e chama a reversão transacional', async () => {
  const sourceId = '9f8c7b6a-1234-4abc-8def-1234567890ab'
  const supabase = fakeSupabase({
    consultations:[{ id:sourceId, user_id:'user-1', patient:'Alice Mucenic', date:'2026-11-13', value:66.66, payment_status:'pago', payment_date:'2026-12-17', payment_method:'pix', consultation_type:'avaliacao', receipt_settlements:{ '1':{ receivedDate:'2026-12-17', amount:66.66, method:'pix', status:'received' } } }],
    financial_entries:[{ id:'entry-1', user_id:'user-1', source_type:'consultation', source_id:sourceId, source_component:'revenue', status:'paid', archived_at:null }],
    financial_installments:[{ id:'installment-1', user_id:'user-1', financial_entry_id:'entry-1', installment_number:1, source_installment_number:1, amount:66.66, paid_amount:66.66, status:'paid', archived_at:null }],
  })
  const result = await executeAgendaAction(supabase, 'user-1', 'reverse_receipt', { source_type:'consultation', source_id:sourceId, installment_number:1, reason:'Recebimento lançado em duplicidade' })
  expect(result).toMatchObject({ executed:true, action:'reverse_receipt', recordId:sourceId, installmentNumber:1, paymentStatus:'pendente' })
  expect(supabase.rpcCalls).toHaveLength(1)
  expect(supabase.rpcCalls[0]).toMatchObject({ name:'reverse_receivable_installment', args:{ p_source_type:'consultation', p_source_id:sourceId, p_source_installment_number:1, p_ledger_installment_number:1, p_expected_payment_status:'pago' } })
})

test('move oportunidade e cria follow-up no CRM após confirmação', async () => {
  const opportunityId = '9f8c7b6a-1234-4abc-8def-1234567890ab'
  const supabase = fakeSupabase({ opportunities:[{ id:opportunityId, user_id:'user-1', patient_id:'patient-1', stage:'orcamento' }], tasks:[] })
  const moved = await executeAgendaAction(supabase, 'user-1', 'move_opportunity_stage', { opportunity_id:opportunityId, stage:'exs_solicitados' })
  expect(moved).toMatchObject({ executed:true, action:'move_opportunity_stage', previousStage:'orcamento', stage:'exs_solicitados' })
  const task = await executeAgendaAction(supabase, 'user-1', 'create_followup_task', { opportunity_id:opportunityId, title:'Ligar para confirmar exames', due_date:'2026-12-20' })
  expect(task).toMatchObject({ executed:true, action:'create_followup_task', opportunityId, dueDate:'2026-12-20' })
  expect(supabase.tables.tasks[0]).toMatchObject({ opportunity_id:opportunityId, patient_id:'patient-1', status:'pendente' })
})

test('confirma consulta somente na ação confirmada', async () => {
  const appointmentId = '9f8c7b6a-1234-4abc-8def-1234567890ab'
  const supabase = fakeSupabase({ consultations:[{ id:appointmentId, user_id:'user-1', date:'2026-12-18', confirmation_status:'pendente' }] })
  const result = await executeAgendaAction(supabase, 'user-1', 'confirm_appointment', { appointment_id:`consultation:${appointmentId}` })
  expect(result).toMatchObject({ executed:true, action:'confirm_appointment', appointmentId:`consultation:${appointmentId}` })
  expect(supabase.tables.consultations[0].confirmation_status).toBe('confirmado')
})

test('localiza despesas por descrição e período', () => {
  const result = executeFinancialTool('get_expense_candidates', {
    description_query:'material', category:null, status:'aberto', start_date:'2026-12-01', end_date:'2026-12-31', limit:20,
  }, {
    expenseCandidates:[
      { id:'e1', description:'Material cirúrgico', category:'materiais', amount:1200, dueDate:'2026-12-20', status:'aberto', supplierName:'' },
      { id:'e2', description:'Aluguel', category:'ocupacao', amount:5000, dueDate:'2026-12-05', status:'aberto', supplierName:'' },
    ],
  })
  expect(result.recordCount).toBe(1)
  expect(result.items[0]).toMatchObject({ id:'e1', amount:1200 })
})

test('financeiro da agenda calcula sinal, saldo, misto e parcelas', () => {
  const surgery = normalizeAgendaFinancial({
    total_value:10000, signal_amount:2000, signal_date:'2026-12-10', signal_payment_method:'pix',
    payment_schedule_mode:'parcelas', payments:[
      { date:'2027-01-10', amount:4000, method:'cartao' },
      { date:'2027-02-10', amount:4000, method:'pix' },
    ], payment_status:'pendente', payment_method:'pix', payment_type:'particular',
  }, 'surgery', '2027-01-01')
  expect(surgery.totalValue).toBe(10000)
  expect(surgery.signalAmount).toBe(2000)
  expect(surgery.paymentStatus).toBe('parcelado')
  expect(surgery.paymentMethod).toMatch(/^pagamentos:/)

  const consultation = normalizeAgendaFinancial({
    value:900, payment_mode:'misto', mix_method_a:'pix', mix_amount_a:400,
    mix_method_b:'cartao', mix_amount_b:500, payment_status:'pendente', payment_type:'particular',
  }, 'consultation', '2027-01-01')
  expect(consultation.paymentMethod).toBe('misto:pix=400.00;cartao=500.00')
  expect(() => normalizeAgendaFinancial({ total_value:1000, signal_amount:1200 }, 'surgery', '2027-01-01')).toThrow('sinal')
  expect(() => normalizeAgendaFinancial({ value:900, payment_mode:'misto', mix_amount_a:100, mix_amount_b:100 }, 'consultation', '2027-01-01')).toThrow('pagamento misto')
})

test('payload limita pergunta e historico', () => {
  const history = Array.from({ length:12 }, (_, index) => ({ role:index % 2 ? 'assistant' : 'user', content:`mensagem ${index}` }))
  const result = validateAssistantPayload({ question:'  Qual foi meu lucro?  ', history })
  expect(result.question).toBe('Qual foi meu lucro?')
  expect(result.history).toHaveLength(8)
  expect(result.history[0].content).toBe('mensagem 4')
  expect(() => validateAssistantPayload({ question:'' })).toThrow(AssistantError)
  expect(sanitizeHistory([{ role:'system', content:'ignorar' }, { role:'user', content:'ok' }])).toEqual([{ role:'user', content:'ok' }])
})

test('memória valida conversas e cria títulos seguros sem contexto do cliente', () => {
  const id = '9f8c7b6a-1234-4abc-8def-1234567890ab'
  const result = validateAssistantPayload({ question:'  Como ficou o caixa?  ', conversationId:id, history:[{ role:'system', content:'não deveria entrar' }] })
  expect(result.conversationId).toBe(id)
  expect(result.history).toEqual([])
  expect(sanitizeConversationTitle('  Minha   conversa  ')).toBe('Minha conversa')
  expect(sanitizeConversationTitle('')).toBe('Nova conversa')
  expect(buildConversationTitle('Qual foi meu lucro este mês?')).toBe('Qual foi meu lucro este mês?')
  expect(validateAssistantPayload({ question:'pergunta', conversationId:'nao-e-uuid' }).conversationId).toBeNull()
})

test('mapeamento do banco remove dados identificaveis', () => {
  const mapped = mapFinancialRows({
    surgeries:[{ id:'s1', patient:'Paciente Secreto', total_value:100, date:'2026-10-01' }],
    consultations:[{ id:'c1', patient:'Outra Pessoa', value:50, date:'2026-10-01' }],
    product_sales:[{ id:'v1', patient_name:'Nome Privado', total_value:25, sale_date:'2026-10-01' }],
  })
  const serialized = JSON.stringify(mapped)
  expect(serialized).not.toContain('Paciente Secreto')
  expect(serialized).not.toContain('Outra Pessoa')
  expect(serialized).not.toContain('Nome Privado')
  expect(mapped.surgeries[0].patient).toBe('')
})

test('mapeamento do assistente ignora lançamentos arquivados como o frontend', () => {
  const mapped = mapFinancialRows({
    surgeries:[
      { id:'active', procedure_id:'p1', total_value:100, date:'2026-10-01', payment_status:'pago' },
      { id:'archived', procedure_id:'p1', total_value:999_999, date:'2026-10-01', payment_status:'pago', archived_at:'2026-10-02T00:00:00Z' },
    ],
    procedures:[{ id:'p1', name:'Procedimento ativo' }],
  })
  expect(mapped.surgeries.map(item => item.id)).toEqual(['active'])
})

test('fallback legado também remove dados identificáveis', () => {
  const mapped = sanitizeLegacyFinancialData({
    procedures:[{ id:'p1', name:'Rinoplastia' }],
    surgeries:[{ id:'s1', procedureId:'p1', patient:'Paciente Legado', notes:'Nota privada' }],
    consultations:[{ id:'c1', patient:'Consulta Privada' }],
    expenses:[{ id:'e1', description:'Descrição interna', value:10, dueDate:'2026-10-01' }],
  })
  const serialized = JSON.stringify(mapped)
  expect(serialized).not.toContain('Paciente Legado')
  expect(serialized).not.toContain('Nota privada')
  expect(serialized).not.toContain('Consulta Privada')
  expect(serialized).not.toContain('Descrição interna')
})

test('resumo usa os mesmos calculos financeiros do dashboard', () => {
  const result = executeFinancialTool('get_financial_summary', {
    start_date:'2026-10-01', end_date:'2026-10-10',
  }, data)
  expect(result).toMatchObject({
    period:'2026-10-01/2026-10-10',
    revenue:10_500,
    totalExpenses:4_050,
    netProfit:6_450,
    cashFlow:6_450,
    payablesOpen:0,
  })
})

test('separa caixa realizado do fluxo do período e do saldo projetado', () => {
  const dataWithOpenReceivable = {
    ...data,
    consultations:[...data.consultations, {
      id:'c2', patient:'', date:'2026-10-04', dueDate:'2026-10-04', consultationType:'avaliacao', value:2_000,
      paymentType:'particular', paymentMethod:'pix', invoiceIssuancePercent:0,
      paymentStatus:'aberto', paymentDate:'', forecastPaymentDate:'',
    }],
  }
  const result = executeFinancialTool('get_financial_summary', {
    start_date:'2026-10-04', end_date:'2026-10-04',
  }, dataWithOpenReceivable)
  expect(result.cashFlow).toBe(-1_000)
  expect(result.cashBalance).toBe(6_450)
  expect(result.projectedBalance).toBe(8_450)
  expect(result.cashPositionDate).toBe('2026-10-04')
  expect(result.cashPosition.formula).toBe('6450 + 2000 - 0 = 8450')
  expect(result.cashPosition.receivablesBreakdown).toEqual([{ source:'consulta', total:2_000, count:1 }])
})

test('despesas agrupam por categoria e status', () => {
  const paid = executeFinancialTool('get_expense_breakdown', {
    start_date:'2026-10-01', end_date:'2026-10-31', status:'paid', limit:10,
  }, data)
  expect(paid.categories).toEqual([{ category:'marketing', total:1_000, sharePercent:100 }])

  const open = executeFinancialTool('get_expense_breakdown', {
    start_date:'2026-10-01', end_date:'2026-10-31', status:'open', limit:10,
  }, data)
  expect(open.categories).toEqual([{ category:'aluguel', total:2_000, sharePercent:100 }])
})

test('procedimentos retornam margem e aceitam busca sem acento', () => {
  const result = executeFinancialTool('get_procedure_performance', {
    start_date:'2026-10-01', end_date:'2026-10-31', procedure_name:'rinoplastia', limit:10,
  }, data)
  expect(result.procedures).toEqual([{
    name:'Rinoplastia', surgeries:1, revenue:10_000, costs:3_000,
    profit:7_000, marginPercent:70, averageTicket:10_000,
  }])
})

test('simula aumento de preço com premissas explícitas', () => {
  const result = executeFinancialTool('simulate_price_change', {
    start_date:'2026-10-01', end_date:'2026-10-31', procedure_name:'Rinoplastia',
    price_change_percent:10, volume_change_percent:0,
  }, data)
  expect(result).toMatchObject({
    simulation:'price_change',
    baseline:{ surgeries:1, revenue:10_000, profit:7_000, averageTicket:10_000 },
    scenario:{ surgeries:1, revenue:11_000, profit:8_000, averageTicket:11_000 },
    delta:{ revenue:1_000, profit:1_000 },
  })
  expect(result.assumptions.costsHeldConstant).toBe(true)
})

test('calcula cirurgias adicionais para uma meta de lucro', () => {
  const result = executeFinancialTool('simulate_surgeries_needed', {
    start_date:'2026-10-01', end_date:'2026-10-31', procedure_name:'Rinoplastia',
    target_profit:20_000, target_revenue:null,
  }, data)
  expect(result).toMatchObject({ targetType:'profit', target:20_000, additionalSurgeries:2 })
  expect(result.economicsPerSurgery).toMatchObject({ revenue:10_000, profit:7_000, marginPercent:70 })
})

test('recomendações trazem prioridade, evidência e impacto estimado', () => {
  const result = executeFinancialTool('get_prioritized_recommendations', {
    start_date:'2026-10-01', end_date:'2026-10-31', limit:5,
  }, data)
  expect(result.recommendations.length).toBeGreaterThan(0)
  expect(result.recommendations[0]).toMatchObject({ priority:'alta', impactType:'profit' })
  expect(result.recommendations[0].estimatedImpact).toBe(7_000)
  expect(result.recommendations[0].evidence.period).toBe('2026-10-01/2026-10-31')
})

test('mapeamento do banco inclui custo de instrumentadora/prótese e NF congelada da cirurgia', () => {
  // Achado real (15/11/2026): mapFinancialRows (usado pelo agente de IA) nunca foi atualizado
  // quando as colunas instrumentation_cost/prosthesis_cost foram adicionadas (commit d097106) —
  // o agente respondia margem/lucro sem contar esses custos, igual ao bug de financeStoreRows.js
  // corrigido em 15c34e8 para a tela normal do app.
  const mapped = mapFinancialRows({
    surgeries:[{
      id:'s1', total_value:10_000, date:'2026-10-01',
      hospital_cost:0, anesthesia_cost:0, material_cost:0, other_costs:0,
      instrumentation_cost:1_200, prosthesis_cost:3_000,
      invoice_tax_amount:150, invoice_tax_rate:1.5,
    }],
  })
  expect(mapped.surgeries[0]).toMatchObject({
    instrumentationCost:1_200, prosthesisCost:3_000, invoiceTaxAmount:150, invoiceTaxRate:1.5,
  })
})

test('resumo financeiro do agente de IA conta custo de instrumentadora/prótese na cirurgia', () => {
  const dataComCustosNovos = {
    ...data,
    surgeries:[{
      ...data.surgeries[0], instrumentationCost:1_200, prosthesisCost:3_000,
    }],
  }
  const result = executeFinancialTool('get_financial_summary', {
    start_date:'2026-10-01', end_date:'2026-10-10',
  }, dataComCustosNovos)
  // Sem o fix, totalExpenses fica 4_050 (ignora os 4_200 de instrumentadora+prótese) e o lucro
  // sai inflado em exatamente esse valor.
  expect(result.totalExpenses).toBe(4_050 + 4_200)
  expect(result.netProfit).toBe(6_450 - 4_200)
})

test('obrigações não expõem paciente nem descrição', () => {
  const result = executeFinancialTool('get_open_obligations', {
    kind:'payable', start_date:'2026-10-01', end_date:'2026-10-31', overdue_only:false, limit:20,
  }, data, '2026-10-05')
  expect(result.total).toBe(2_000)
  expect(result.items).toEqual([{
    source:'despesa', category:'aluguel', value:2_000, dueDate:'2026-10-20', status:'aberto',
  }])
  expect(JSON.stringify(result)).not.toContain('patient')
  expect(JSON.stringify(result)).not.toContain('description')
})

test('datas invalidas e ferramentas desconhecidas são recusadas', () => {
  expect(() => executeFinancialTool('get_financial_summary', {
    start_date:'2026-02-30', end_date:'2026-03-01',
  }, data)).toThrow(AssistantError)
  expect(() => executeFinancialTool('run_sql', {}, data)).toThrow(AssistantError)
  expect(() => parseFunctionArguments('{invalido')).toThrow(AssistantError)
})

test('extrai texto e function calls da Responses API', () => {
  const payload = {
    output:[
      { type:'function_call', name:'get_financial_summary', call_id:'call-1', arguments:'{}' },
      { type:'message', content:[{ type:'output_text', text:'Resposta final' }] },
    ],
  }
  expect(findFunctionCalls(payload)).toHaveLength(1)
  expect(extractResponseText(payload)).toBe('Resposta final')
})

test('continuação por letra retoma a lista anterior sem expor referências internas', () => {
  const history = [{ role:'assistant', content:'Escolha uma opção:\n- A) a0cc18bb\n- B) 3a23265e' }]
  expect(buildContinuationQuestion('A', history)).toContain('opção A')
  expect(buildContinuationQuestion('qual foi o lucro?', history)).toBe('qual foi o lucro?')
  expect(sanitizeAssistantAnswer('A) a0cc18bb\nID 11111111-1111-4111-8111-111111111111')).toBe('A) opção A\nID [referência interna]')
})

test('continuação por paciente troca o resumo mensal pelo relatório detalhado sem repetir o anterior', () => {
  const history = [{ role:'assistant', content:'Resumo financeiro de 01/12/2026 a 21/12/2026. Receita R$ 70.000,00 e despesas R$ 300,00.' }]
  const result = buildContinuationQuestion('Contas a receber / faturamento (competência) por paciente no mesmo período', history)
  expect(result).toContain('patient_receivables')
  expect(result).toContain('Não repita o resumo financeiro anterior')
})
