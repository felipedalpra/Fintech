import { createClient } from '@supabase/supabase-js'
import { normalizeData } from '../../src/dataModel.js'
import { buildMetrics } from '../../src/financialMetrics.js'
import { encodePaymentMethod } from '../../src/lib/paymentMethodCodec.js'
import { paymentScheduleFlow } from '../../src/lib/paymentScheduleFlow.js'
import { reverseReceivableInstallment } from '../../src/lib/receivablePaymentReversal.js'
import { surgeryFromRow, consultationFromRow } from '../../src/lib/financeStoreRows.js'
import { calendarEventConflicts } from '../../src/lib/clinicalCalendar.js'
import { buildAgendaEvents } from '../../src/lib/crmAgenda.js'
import { groupAds, objectiveLabel, adStatusLabel, totalAds } from '../../src/lib/adsResults.js'
import { compareMetric, previousPeriod } from '../../src/lib/metaComparison.js'
import { fetchAllRows } from '../../src/lib/fetchAllRows.js'
import { providerAvailable, whatsappProvider } from './whatsappProvider.js'
import { sendManualWhatsAppReminder } from './whatsappAutomations.js'

const MAX_QUESTION_LENGTH = 2_000
const MAX_HISTORY_ITEMS = 8
const MAX_HISTORY_CONTENT_LENGTH = 4_000
const MAX_CONVERSATION_TITLE_LENGTH = 120
const MAX_SAVED_MESSAGES = 100
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/
const AGENDA_TOOL_NAMES = new Set([
  'get_schedule', 'get_available_slots', 'get_upcoming_appointments', 'get_schedule_conflicts', 'get_patient_schedule', 'search_procedures', 'get_crm_opportunities',
  'get_ready_report',
  'create_appointment', 'reschedule_appointment', 'cancel_appointment', 'register_receipt', 'mark_installment_paid', 'reverse_receipt', 'create_expense', 'update_expense', 'cancel_expense', 'move_opportunity_stage', 'create_followup_task', 'block_schedule_time', 'confirm_appointment', 'send_appointment_reminder',
])
const AGENDA_WRITABLE_ACTIONS = new Set([
  'create_appointment', 'reschedule_appointment', 'cancel_appointment',
  'block_schedule_time', 'confirm_appointment', 'send_appointment_reminder',
  'register_receipt', 'mark_installment_paid', 'reverse_receipt',
  'create_expense', 'update_expense', 'cancel_expense',
  'register_payment',
  'move_opportunity_stage', 'create_followup_task',
])

export const FINANCIAL_ASSISTANT_TOOLS = [
  ...agendaTools(),
  tool(
    'get_ready_report',
    'Gera um relatório pronto, visual e exportável com dados reais da clínica. Use obrigatoriamente para pedidos de relatório, resumo, agrupamento por paciente, contas a receber em atraso, faturamento por paciente, desempenho por procedimento, agenda da semana ou funil comercial. Para faturamento/contas a receber por paciente, use patient_receivables e inclua paciente, parcela, procedimento, valor, vencimento e status quando disponíveis. No relatório de contas em atraso, inclua paciente, parcela, procedimento, valor e vencimento quando esses vínculos estiverem disponíveis. Resolva períodos relativos com base na data atual e informe as datas explicitamente.',
    {
      report_type:{ type:'string', enum:['monthly_summary', 'procedure_performance', 'overdue_receivables', 'patient_receivables', 'weekly_schedule', 'crm_funnel'] },
      start_date:{ type:['string', 'null'], description:'Data inicial YYYY-MM-DD; use null para o período padrão do relatório.' },
      end_date:{ type:['string', 'null'], description:'Data final YYYY-MM-DD; use null para o período padrão do relatório.' },
      limit:{ type:'integer', minimum:1, maximum:50, description:'Máximo de linhas ou itens.' },
    },
    ['report_type', 'start_date', 'end_date', 'limit'],
  ),
  tool(
    'get_ads_performance',
    'Consulta os anúncios do Meta (Facebook e Instagram) da clínica: investimento, contatos (conversas iniciadas + cadastros em formulário), custo por contato, cliques e taxas, com o período anterior de mesma duração para comparar. Use para qualquer pergunta sobre anúncios, campanhas, criativos, tráfego pago, Instagram/Facebook Ads ou verba de divulgação.',
    {
      ...dateRangeProperties(),
      level:{ type:'string', enum:['campaign', 'adset', 'ad'], description:'campaign = campanhas, adset = conjuntos de anúncios, ad = anúncios individuais.' },
    },
    ['start_date', 'end_date', 'level'],
  ),
  tool(
    'get_financial_summary',
    'Obtém receita, custos, despesas, lucro, margem, caixa e obrigações de um período.',
    dateRangeProperties(),
    ['start_date', 'end_date'],
  ),
  tool(
    'compare_financial_periods',
    'Compara os principais indicadores financeiros entre dois períodos explícitos.',
    {
      current_start:dateProperty('Início do período atual.'),
      current_end:dateProperty('Fim do período atual.'),
      comparison_start:dateProperty('Início do período de comparação.'),
      comparison_end:dateProperty('Fim do período de comparação.'),
    },
    ['current_start', 'current_end', 'comparison_start', 'comparison_end'],
  ),
  tool(
    'get_expense_breakdown',
    'Lista despesas agrupadas por categoria em um período e status.',
    {
      ...dateRangeProperties(),
      status:{ type:'string', enum:['all', 'open', 'paid'], description:'Status das despesas.' },
      limit:{ type:'integer', minimum:1, maximum:20, description:'Máximo de categorias.' },
    },
    ['start_date', 'end_date', 'status', 'limit'],
  ),
  tool(
    'get_procedure_performance',
    'Obtém ranking de procedimentos por receita, custo, lucro, margem e volume.',
    {
      ...dateRangeProperties(),
      procedure_name:{ type:['string', 'null'], description:'Nome do procedimento ou null para ranking completo.' },
      limit:{ type:'integer', minimum:1, maximum:20, description:'Máximo de procedimentos.' },
    },
    ['start_date', 'end_date', 'procedure_name', 'limit'],
  ),
  tool(
    'get_product_performance',
    'Obtém ranking financeiro de produtos, incluindo receita, custo, lucro, vendas e estoque.',
    {
      ...dateRangeProperties(),
      product_name:{ type:['string', 'null'], description:'Nome do produto ou null para ranking completo.' },
      limit:{ type:'integer', minimum:1, maximum:20, description:'Máximo de produtos.' },
    },
    ['start_date', 'end_date', 'product_name', 'limit'],
  ),
  tool(
    'get_open_obligations',
    'Obtém contas a pagar ou receber sem revelar nomes de pacientes.',
    {
      kind:{ type:'string', enum:['payable', 'receivable'], description:'Tipo de obrigação.' },
      ...dateRangeProperties(),
      overdue_only:{ type:'boolean', description:'Se true, retorna apenas itens vencidos.' },
      limit:{ type:'integer', minimum:1, maximum:50, description:'Máximo de itens.' },
    },
    ['kind', 'start_date', 'end_date', 'overdue_only', 'limit'],
  ),
  tool(
    'get_open_receivables',
    'Lista contas a receber em aberto para identificar exatamente o paciente, a origem, a parcela, o vencimento e o valor antes de preparar um recebimento.',
    {
      patient_name:{ type:['string', 'null'], description:'Nome ou parte do nome do paciente.' },
      source_type:{ type:'string', enum:['all', 'surgery', 'consultation'], description:'Origem do recebível.' },
      description_query:{ type:['string', 'null'], description:'Procedimento, tipo de consulta ou descrição mencionada pelo usuário.' },
      amount:{ type:['number', 'null'], minimum:0, description:'Valor da parcela mencionada, se houver.' },
      due_start:{ type:['string', 'null'], description:'Vencimento inicial YYYY-MM-DD, se houver.' },
      due_end:{ type:['string', 'null'], description:'Vencimento final YYYY-MM-DD, se houver.' },
      limit:{ type:'integer', minimum:1, maximum:50, description:'Máximo de recebíveis.' },
    },
    ['patient_name', 'source_type', 'description_query', 'amount', 'due_start', 'due_end', 'limit'],
  ),
  tool(
    'get_receivable_details',
    'Mostra um recebível e suas parcelas pagas ou abertas para confirmar uma correção ou estorno.',
    {
      patient_name:{ type:['string', 'null'], description:'Nome ou parte do nome do paciente.' },
      source_type:{ type:'string', enum:['all', 'surgery', 'consultation'] },
      description_query:{ type:['string', 'null'], description:'Procedimento ou tipo de consulta.' },
      reference_date:{ type:['string', 'null'], description:'Data da cirurgia ou consulta YYYY-MM-DD.' },
      installment_number:{ type:['integer', 'null'], minimum:1 },
      limit:{ type:'integer', minimum:1, maximum:20 },
    },
    ['patient_name', 'source_type', 'description_query', 'reference_date', 'installment_number', 'limit'],
  ),
  tool(
    'get_expense_candidates',
    'Lista despesas para localizar um lançamento antes de corrigir ou cancelar.',
    {
      description_query:{ type:['string', 'null'], description:'Descrição ou fornecedor mencionado.' },
      category:{ type:['string', 'null'], description:'Categoria da despesa.' },
      status:{ type:'string', enum:['all', 'aberto', 'pago', 'cancelado'], description:'Status do lançamento.' },
      start_date:{ type:['string', 'null'], description:'Vencimento inicial YYYY-MM-DD.' },
      end_date:{ type:['string', 'null'], description:'Vencimento final YYYY-MM-DD.' },
      limit:{ type:'integer', minimum:1, maximum:50, description:'Máximo de despesas.' },
    },
    ['description_query', 'category', 'status', 'start_date', 'end_date', 'limit'],
  ),
  tool(
    'get_goal_progress',
    'Obtém o progresso das metas financeiras para um período.',
    {
      ...dateRangeProperties(),
      goal_name:{ type:['string', 'null'], description:'Nome da meta ou null para todas.' },
      limit:{ type:'integer', minimum:1, maximum:20, description:'Máximo de metas.' },
    },
    ['start_date', 'end_date', 'goal_name', 'limit'],
  ),
  tool(
    'get_forecast',
    'Obtém as projeções determinísticas atuais da clínica e a saúde financeira.',
    {},
    [],
  ),
  tool(
    'simulate_price_change',
    'Simula o efeito de alterar o preço e, opcionalmente, o volume de cirurgias em um período.',
    {
      ...dateRangeProperties(),
      procedure_name:{ type:['string', 'null'], description:'Procedimento específico ou null para todas as cirurgias.' },
      price_change_percent:{ type:'number', minimum:-90, maximum:500, description:'Variação de preço em percentual.' },
      volume_change_percent:{ type:'number', minimum:-90, maximum:500, description:'Variação de volume em percentual. Use zero se não foi informada.' },
    },
    ['start_date', 'end_date', 'procedure_name', 'price_change_percent', 'volume_change_percent'],
  ),
  tool(
    'simulate_surgeries_needed',
    'Calcula quantas cirurgias adicionais são necessárias para alcançar uma meta de receita ou lucro.',
    {
      ...dateRangeProperties(),
      procedure_name:{ type:['string', 'null'], description:'Procedimento específico ou null para a média da clínica.' },
      target_profit:{ type:['number', 'null'], minimum:0, description:'Meta de lucro no período ou null.' },
      target_revenue:{ type:['number', 'null'], minimum:0, description:'Meta de receita no período ou null.' },
    },
    ['start_date', 'end_date', 'procedure_name', 'target_profit', 'target_revenue'],
  ),
  tool(
    'get_prioritized_recommendations',
    'Gera recomendações financeiras priorizadas, com evidência e impacto estimado explicitamente assumido.',
    {
      ...dateRangeProperties(),
      limit:{ type:'integer', minimum:1, maximum:5, description:'Máximo de recomendações.' },
    },
    ['start_date', 'end_date', 'limit'],
  ),
]

function agendaTools() {
  const range = {
    start_date:dateProperty('Data inicial no fuso da clínica (YYYY-MM-DD).'),
    end_date:dateProperty('Data final no fuso da clínica (YYYY-MM-DD).'),
  }
  const types = { type:'array', items:{ type:'string', enum:['consultation', 'surgery', 'task', 'followup', 'budget'] }, description:'Tipos de evento.' }
  return [
    tool('get_schedule', 'Consulta compromissos, tarefas e follow-ups da agenda da clínica em um período.', {
      ...range, types, patient_name:{ type:['string', 'null'], description:'Nome parcial do paciente ou null.' }, limit:{ type:'integer', minimum:1, maximum:100, description:'Máximo de eventos.' },
    }, ['start_date', 'end_date', 'types', 'patient_name', 'limit']),
    tool('get_available_slots', 'Encontra horários livres na agenda local para um tipo de atendimento.', {
      start_date:dateProperty('Primeiro dia para procurar.'), end_date:dateProperty('Último dia para procurar.'), appointment_type:{ type:'string', enum:['consultation', 'surgery'] }, duration_minutes:{ type:'integer', minimum:15, maximum:720 }, day_start:{ type:'string', description:'Horário inicial HH:MM.' }, day_end:{ type:'string', description:'Horário final HH:MM.' }, limit:{ type:'integer', minimum:1, maximum:30 },
    }, ['start_date', 'end_date', 'appointment_type', 'duration_minutes', 'day_start', 'day_end', 'limit']),
    tool('get_upcoming_appointments', 'Lista os próximos compromissos e tarefas com prazo, destacando o que precisa de confirmação.', {
      days:{ type:'integer', minimum:1, maximum:60 }, include_tasks:{ type:'boolean' }, limit:{ type:'integer', minimum:1, maximum:100 },
    }, ['days', 'include_tasks', 'limit']),
    tool('get_schedule_conflicts', 'Detecta sobreposições de horários entre compromissos da agenda.', { ...range, limit:{ type:'integer', minimum:1, maximum:50 } }, ['start_date', 'end_date', 'limit']),
    tool('get_patient_schedule', 'Lista o histórico e os próximos compromissos de um paciente autorizado.', { patient_name:{ type:'string', description:'Nome parcial do paciente.' }, limit:{ type:'integer', minimum:1, maximum:50 } }, ['patient_name', 'limit']),
    tool('search_procedures', 'Busca procedimentos do catálogo por nome para uma cirurgia. Mostre os resultados antes de criar ou peça confirmação para cadastrar um novo.', { name:{ type:'string', description:'Nome informado ou parte do nome do procedimento.' }, limit:{ type:'integer', minimum:1, maximum:10 } }, ['name', 'limit']),
    tool('get_crm_opportunities', 'Consulta oportunidades abertas do CRM por paciente, etapa ou status para planejar o próximo contato.', { patient_name:{ type:['string', 'null'] }, stage:{ type:['string', 'null'] }, status:{ type:'string', enum:['all', 'aberto', 'ganho', 'perdido', 'arquivado'] }, limit:{ type:'integer', minimum:1, maximum:50 } }, ['patient_name', 'stage', 'status', 'limit']),
    ...agendaActionTools(),
  ]
}

function agendaActionTools() {
  const confirmation = { confirmation_token:{ type:['string', 'null'], description:'Token de confirmação emitido pela interface; null apenas prepara a ação.' } }
  return [
    tool('create_appointment', 'Prepara ou confirma a criação de um compromisso e seus dados financeiros. Para cirurgia, informe procedure_name; o servidor localiza o ID no catálogo. Se não existir, só use create_procedure_if_missing depois de perguntar e obter confirmação do usuário. Nunca grava sem confirmation_token.', { appointment_type:{ type:'string', enum:['consultation', 'surgery'] }, date:dateProperty('Data.'), start_time:{ type:'string', description:'Horário HH:MM.' }, duration_minutes:{ type:'integer', minimum:15, maximum:720 }, patient_name:{ type:'string' }, consultation_type:{ type:['string', 'null'] }, procedure_id:{ type:['string', 'null'], description:'ID do procedimento quando já conhecido.' }, procedure_name:{ type:['string', 'null'], description:'Nome do procedimento do catálogo, por exemplo Mastopexia.' }, create_procedure_if_missing:{ type:'boolean', description:'Cria o procedimento com confirmação explícita quando não há correspondência no catálogo.' }, notes:{ type:['string', 'null'] }, financial:agendaFinancialSchema(), ...confirmation }, ['appointment_type', 'date', 'start_time', 'duration_minutes', 'patient_name', 'consultation_type', 'procedure_id', 'procedure_name', 'create_procedure_if_missing', 'notes', 'financial', 'confirmation_token']),
    tool('register_receipt', 'Prepara o registro de um recebimento total ou parcial em uma conta a receber. Primeiro use get_open_receivables para localizar o título; depois informe source_id, a parcela e o valor. Nunca grava sem confirmação explícita.', { patient_name:{ type:['string', 'null'] }, source_type:{ type:['string', 'null'], enum:['surgery', 'consultation', 'product_sale', 'extra_revenue', null] }, source_id:{ type:['string', 'null'] }, reference_date:{ type:['string', 'null'], description:'Data da cirurgia ou consulta usada como filtro adicional.' }, installment_number:{ type:['integer', 'null'], minimum:1 }, amount:{ type:'number', minimum:0 }, received_date:dateProperty('Data real do recebimento.'), payment_method:{ type:'string', enum:['pix', 'cartao', 'dinheiro', 'boleto', 'transferencia'] }, fees_amount:{ type:'number', minimum:0 }, interest_amount:{ type:'number', minimum:0 }, discount_amount:{ type:'number', minimum:0 }, ...confirmation }, ['patient_name', 'source_type', 'source_id', 'reference_date', 'installment_number', 'amount', 'received_date', 'payment_method', 'fees_amount', 'interest_amount', 'discount_amount', 'confirmation_token']),
    tool('mark_installment_paid', 'Prepara ou confirma a marcação de uma parcela específica como paga. Use get_open_receivables antes para identificar source_id e installment_number. Nunca grava sem confirmação explícita.', { patient_name:{ type:['string', 'null'] }, source_type:{ type:['string', 'null'], enum:['surgery', 'consultation', 'product_sale', 'extra_revenue', null] }, source_id:{ type:['string', 'null'] }, reference_date:{ type:['string', 'null'], description:'Data da cirurgia ou consulta usada como filtro adicional.' }, installment_number:{ type:['integer', 'null'], minimum:1 }, amount:{ type:'number', minimum:0 }, received_date:dateProperty('Data real do recebimento.'), payment_method:{ type:'string', enum:['pix', 'cartao', 'dinheiro', 'boleto', 'transferencia'] }, fees_amount:{ type:'number', minimum:0 }, interest_amount:{ type:'number', minimum:0 }, discount_amount:{ type:'number', minimum:0 }, ...confirmation }, ['patient_name', 'source_type', 'source_id', 'reference_date', 'installment_number', 'amount', 'received_date', 'payment_method', 'fees_amount', 'interest_amount', 'discount_amount', 'confirmation_token']),
    tool('reverse_receipt', 'Prepara ou confirma o estorno de um recebimento existente. Use get_receivable_details para confirmar a parcela e nunca estorne cobrança bancária por este fluxo.', { patient_name:{ type:['string', 'null'] }, source_type:{ type:'string', enum:['surgery', 'consultation'] }, source_id:{ type:'string' }, installment_number:{ type:'integer', minimum:1 }, reason:{ type:'string', description:'Motivo do estorno.' }, confirmation_token:confirmation.confirmation_token }, ['patient_name', 'source_type', 'source_id', 'installment_number', 'reason', 'confirmation_token']),
    tool('create_expense', 'Prepara ou confirma a criação de uma despesa. Nunca grava sem confirmação explícita.', { description:{ type:'string' }, category:{ type:'string' }, amount:{ type:'number', minimum:0.01 }, due_date:dateProperty('Vencimento.'), competence_date:dateProperty('Competência.'), payment_date:{ type:['string', 'null'], description:'Data do pagamento YYYY-MM-DD.' }, payment_method:{ type:['string', 'null'], enum:['pix', 'cartao', 'dinheiro', 'boleto', 'transferencia', null] }, status:{ type:'string', enum:['aberto', 'pago'] }, supplier_name:{ type:['string', 'null'] }, financial_account_id:{ type:['string', 'null'] }, confirmation_token:confirmation.confirmation_token }, ['description', 'category', 'amount', 'due_date', 'competence_date', 'payment_date', 'payment_method', 'status', 'supplier_name', 'financial_account_id', 'confirmation_token']),
    tool('register_payment', 'Prepara ou confirma um pagamento de despesa já realizado. É equivalente a criar uma despesa com status pago e exige confirmação explícita.', { description:{ type:'string' }, category:{ type:'string' }, amount:{ type:'number', minimum:0.01 }, due_date:dateProperty('Vencimento.'), competence_date:dateProperty('Competência.'), payment_date:dateProperty('Data real do pagamento.'), payment_method:{ type:'string', enum:['pix', 'cartao', 'dinheiro', 'boleto', 'transferencia'] }, supplier_name:{ type:['string', 'null'] }, financial_account_id:{ type:['string', 'null'] }, confirmation_token:confirmation.confirmation_token }, ['description', 'category', 'amount', 'due_date', 'competence_date', 'payment_date', 'payment_method', 'supplier_name', 'financial_account_id', 'confirmation_token']),
    tool('update_expense', 'Prepara ou confirma a correção de uma despesa existente. Primeiro use get_expense_candidates quando o ID não estiver claro. Nunca grava sem confirmação explícita.', { expense_id:{ type:'string' }, description:{ type:['string', 'null'] }, category:{ type:['string', 'null'] }, amount:{ type:['number', 'null'], minimum:0.01 }, due_date:{ type:['string', 'null'] }, competence_date:{ type:['string', 'null'] }, payment_date:{ type:['string', 'null'] }, payment_method:{ type:['string', 'null'], enum:['pix', 'cartao', 'dinheiro', 'boleto', 'transferencia', null] }, status:{ type:['string', 'null'], enum:['aberto', 'pago', 'cancelado', null] }, supplier_name:{ type:['string', 'null'] }, confirmation_token:confirmation.confirmation_token }, ['expense_id', 'description', 'category', 'amount', 'due_date', 'competence_date', 'payment_date', 'payment_method', 'status', 'supplier_name', 'confirmation_token']),
    tool('cancel_expense', 'Prepara ou confirma o cancelamento reversível de uma despesa. Nunca apaga fisicamente nem grava sem confirmação explícita.', { expense_id:{ type:'string' }, reason:{ type:['string', 'null'] }, confirmation_token:confirmation.confirmation_token }, ['expense_id', 'reason', 'confirmation_token']),
    tool('move_opportunity_stage', 'Prepara ou confirma a movimentação de uma oportunidade no kanban do CRM. Use get_crm_opportunities quando o ID não estiver claro e nunca mova sem confirmação explícita.', { opportunity_id:{ type:'string' }, stage:{ type:'string', description:'Nova etapa do kanban.' }, confirmation_token:confirmation.confirmation_token }, ['opportunity_id', 'stage', 'confirmation_token']),
    tool('create_followup_task', 'Prepara ou confirma a criação de um follow-up no CRM vinculado a uma oportunidade. Nunca cria sem confirmação explícita.', { opportunity_id:{ type:'string' }, title:{ type:'string' }, due_date:{ type:['string', 'null'] }, confirmation_token:confirmation.confirmation_token }, ['opportunity_id', 'title', 'due_date', 'confirmation_token']),
    tool('reschedule_appointment', 'Prepara ou confirma o reagendamento de um compromisso. Nunca grava sem confirmation_token.', { appointment_id:{ type:'string' }, date:dateProperty('Nova data.'), start_time:{ type:'string' }, duration_minutes:{ type:['integer', 'null'], minimum:15, maximum:720 }, ...confirmation }, ['appointment_id', 'date', 'start_time', 'duration_minutes', 'confirmation_token']),
    tool('cancel_appointment', 'Prepara ou confirma o cancelamento de um compromisso. Nunca grava sem confirmation_token.', { appointment_id:{ type:'string' }, reason:{ type:['string', 'null'] }, ...confirmation }, ['appointment_id', 'reason', 'confirmation_token']),
    tool('block_schedule_time', 'Prepara ou confirma o bloqueio de um horário. Nunca grava sem confirmation_token.', { date:dateProperty('Data.'), start_time:{ type:'string' }, duration_minutes:{ type:'integer', minimum:15, maximum:720 }, reason:{ type:'string' }, ...confirmation }, ['date', 'start_time', 'duration_minutes', 'reason', 'confirmation_token']),
    tool('confirm_appointment', 'Prepara ou confirma a confirmação de um compromisso. Nunca grava sem confirmation_token.', { appointment_id:{ type:'string' }, ...confirmation }, ['appointment_id', 'confirmation_token']),
    tool('send_appointment_reminder', 'Prepara ou confirma o envio de um lembrete pelo WhatsApp ou email. Informe a mensagem final para o usuário revisar; nunca envia sem confirmation_token.', { appointment_id:{ type:'string' }, channel:{ type:'string', enum:['whatsapp', 'email'] }, message:{ type:'string', description:'Mensagem final que será enviada ao paciente.' }, whatsapp_number_id:{ type:['string', 'null'], description:'Número de WhatsApp da clínica, quando houver mais de um.' }, ...confirmation }, ['appointment_id', 'channel', 'message', 'whatsapp_number_id', 'confirmation_token']),
  ]
}

function agendaFinancialSchema() {
  return {
    type:'object',
    properties:{
      value:{ type:['number', 'null'], minimum:0, description:'Valor da consulta.' },
      total_value:{ type:['number', 'null'], minimum:0, description:'Valor recebido pela clínica na cirurgia.' },
      due_date:{ type:['string', 'null'], description:'Vencimento previsto YYYY-MM-DD.' },
      payment_method:{ type:['string', 'null'], enum:['pix', 'cartao', 'dinheiro', 'boleto', 'transferencia', null] },
      payment_status:{ type:['string', 'null'], enum:['pendente', 'pago', 'glosado', 'cancelado', 'parcelado', null] },
      payment_date:{ type:['string', 'null'], description:'Data do recebimento YYYY-MM-DD.' },
      invoice_issuance_percent:{ type:['number', 'null'], minimum:0, maximum:100 },
      payment_type:{ type:['string', 'null'], enum:['particular', 'unimed', 'ipe', 'outros_convenios', null] },
      insurance:{ type:['string', 'null'] },
      hospital_cost:{ type:['number', 'null'], minimum:0 },
      anesthesia_cost:{ type:['number', 'null'], minimum:0 },
      material_cost:{ type:['number', 'null'], minimum:0 },
      instrumentation_cost:{ type:['number', 'null'], minimum:0 },
      prosthesis_cost:{ type:['number', 'null'], minimum:0 },
      other_costs:{ type:['number', 'null'], minimum:0 },
      third_party_passthrough_value:{ type:['number', 'null'], minimum:0 },
      signal_amount:{ type:['number', 'null'], minimum:0, description:'Sinal recebido antecipadamente na cirurgia.' },
      signal_date:{ type:['string', 'null'], description:'Data do recebimento do sinal YYYY-MM-DD.' },
      signal_payment_method:{ type:['string', 'null'], enum:['pix', 'cartao', 'dinheiro', 'boleto', 'transferencia', null] },
      payment_mode:{ type:['string', 'null'], enum:['unico', 'misto', null] },
      payment_schedule_mode:{ type:['string', 'null'], enum:['unica', 'duas_datas', 'parcelas', null] },
      mix_method_a:{ type:['string', 'null'] }, mix_method_b:{ type:['string', 'null'] },
      mix_amount_a:{ type:['number', 'null'], minimum:0 }, mix_amount_b:{ type:['number', 'null'], minimum:0 },
      payments:{ type:'array', items:{ type:'object', properties:{ date:{ type:'string' }, amount:{ type:'number', minimum:0 }, method:{ type:'string' } }, required:['date', 'amount', 'method'], additionalProperties:false } },
    },
    required:['value', 'total_value', 'due_date', 'payment_method', 'payment_status', 'payment_date', 'invoice_issuance_percent', 'payment_type', 'insurance', 'hospital_cost', 'anesthesia_cost', 'instrumentation_cost', 'prosthesis_cost', 'material_cost', 'other_costs', 'third_party_passthrough_value', 'signal_amount', 'signal_date', 'signal_payment_method', 'payment_mode', 'payment_schedule_mode', 'mix_method_a', 'mix_method_b', 'mix_amount_a', 'mix_amount_b', 'payments'],
    additionalProperties:false,
  }
}

export class AssistantError extends Error {
  constructor(status, code, message) {
    super(message)
    this.name = 'AssistantError'
    this.status = status
    this.code = code
  }
}

export function validateAssistantPayload(body) {
  const question = typeof body?.question === 'string' ? body.question.trim() : ''
  if (!question) throw new AssistantError(400, 'INVALID_QUESTION', 'Pergunta obrigatória.')
  if (question.length > MAX_QUESTION_LENGTH) {
    throw new AssistantError(400, 'QUESTION_TOO_LONG', `A pergunta deve ter no máximo ${MAX_QUESTION_LENGTH} caracteres.`)
  }

  const history = sanitizeHistory(body?.history)
  const conversationId = typeof body?.conversationId === 'string' && UUID_PATTERN.test(body.conversationId)
    ? body.conversationId
    : null
  return { question, history, conversationId }
}

const CODE_REQUEST_PATTERN = /\b(?:python|javascript|typescript|sql|html|css|c[oó]digo[- ]?fonte)\b/i
const GREETING_ONLY_PATTERN = /^(?:(?:oi|olá|ola)(?:\s+(?:[ií]ris|coruja|assistente|copiloto|cfo))?|bom dia|boa tarde|boa noite|tudo bem|tudo certo|como você está|como voce esta|obrigad[oa]|valeu|até logo|ate logo|tchau|agradeço|agradeco)(?:\s*,?\s*(?:tudo bem|tudo certo|como você está|como voce esta))?[\s,!.?]*$/i

/**
 * Triagem antes do modelo. Só barra o que é claramente programação: exigir
 * palavras da plataforma recusava "verifique", "sim" e "quem me deve?". O resto
 * do escopo é decidido pelo modelo, que lê o histórico (ver buildSystemPrompt).
 */
export function classifyAssistantRequest(question = '', history = []) {
  const text = String(question || '').replace(/\s+/g, ' ').trim()
  if (!text) return 'out_of_scope'
  // No meio da conversa, "tudo certo" responde ao que a Íris perguntou.
  const isReply = history.some(item => item?.role === 'assistant') && /^tudo (?:bem|certo)[\s,!.]*$/i.test(text)
  if (GREETING_ONLY_PATTERN.test(text) && !isReply) return 'greeting'
  if (CODE_REQUEST_PATTERN.test(text)) return 'out_of_scope'
  return 'platform'
}

export function sanitizeConversationTitle(value) {
  const title = String(value || '').replace(/\s+/g, ' ').trim().slice(0, MAX_CONVERSATION_TITLE_LENGTH)
  return title || 'Nova conversa'
}

export function buildConversationTitle(question) {
  const title = sanitizeConversationTitle(question)
  return title.length < MAX_CONVERSATION_TITLE_LENGTH ? title : `${title.slice(0, MAX_CONVERSATION_TITLE_LENGTH - 1).trim()}…`
}

export async function createAssistantConversation(supabase, userId, title = 'Nova conversa') {
  const { data, error } = await supabase
    .from('ai_assistant_conversations')
    .insert({ user_id:userId, title:sanitizeConversationTitle(title) })
    .select('id,title,is_pinned,created_at,updated_at,last_message_at')
    .single()
  if (error) throw new AssistantError(503, 'MEMORY_UNAVAILABLE', 'Memória do assistente ainda não está ativada no banco.')
  return data
}

export async function getAssistantConversations(supabase, userId) {
  const { data, error } = await supabase
    .from('ai_assistant_conversations')
    .select('id,title,is_pinned,created_at,updated_at,last_message_at')
    .eq('user_id', userId)
    .order('updated_at', { ascending:false })
    .limit(50)
  if (error) throw new AssistantError(503, 'MEMORY_UNAVAILABLE', 'Memória do assistente ainda não está ativada no banco.')
  return data || []
}

export async function getAssistantConversation(supabase, userId, conversationId) {
  if (!UUID_PATTERN.test(String(conversationId || ''))) throw new AssistantError(400, 'INVALID_CONVERSATION', 'Conversa inválida.')
  const { data, error } = await supabase
    .from('ai_assistant_conversations')
    .select('id,title,is_pinned,created_at,updated_at,last_message_at')
    .eq('id', conversationId)
    .eq('user_id', userId)
    .maybeSingle()
  if (error) throw new AssistantError(503, 'MEMORY_UNAVAILABLE', 'Memória do assistente ainda não está ativada no banco.')
  if (!data) throw new AssistantError(404, 'CONVERSATION_NOT_FOUND', 'Conversa não encontrada.')
  return data
}

export async function getAssistantMessages(supabase, userId, conversationId) {
  await getAssistantConversation(supabase, userId, conversationId)
  const { data, error } = await supabase
    .from('ai_assistant_messages')
    .select('id,role,content,source,mode,reason,evidence,request_id,feedback,created_at')
    .eq('conversation_id', conversationId)
    .eq('user_id', userId)
    .order('created_at', { ascending:true })
    .limit(MAX_SAVED_MESSAGES)
  if (error) throw new AssistantError(503, 'MEMORY_UNAVAILABLE', 'Memória do assistente ainda não está ativada no banco.')
  return data || []
}

export async function getAssistantHistory(supabase, userId, conversationId) {
  await getAssistantConversation(supabase, userId, conversationId)
  const { data, error } = await supabase
    .from('ai_assistant_messages')
    .select('role,content')
    .eq('conversation_id', conversationId)
    .eq('user_id', userId)
    .order('created_at', { ascending:false })
    .limit(MAX_HISTORY_ITEMS)
  if (error) throw new AssistantError(503, 'MEMORY_UNAVAILABLE', 'Memória do assistente ainda não está ativada no banco.')
  return sanitizeHistory((data || []).reverse())
}

export async function saveAssistantExchange(supabase, userId, conversationId, question, answer, meta = {}) {
  const { error } = await supabase.rpc('save_ai_assistant_exchange', {
    p_conversation_id:conversationId,
    p_question:question,
    p_answer:String(answer || '').slice(0, MAX_HISTORY_CONTENT_LENGTH),
    p_source:meta.source || 'openai',
    p_mode:meta.mode || 'conversational',
    p_reason:meta.reason || '',
    p_evidence:Array.isArray(meta.evidence) ? meta.evidence : [],
    p_request_id:meta.requestId || null,
  })
  if (error) throw new AssistantError(503, 'MEMORY_UNAVAILABLE', 'Não foi possível salvar a conversa.')
  const { data:message, error:messageError } = await supabase
    .from('ai_assistant_messages')
    .select('id')
    .eq('conversation_id', conversationId)
    .eq('user_id', userId)
    .eq('role', 'assistant')
    .order('created_at', { ascending:false })
    .limit(1)
    .maybeSingle()
  if (messageError) throw new AssistantError(503, 'MEMORY_UNAVAILABLE', 'Não foi possível confirmar a resposta salva.')
  return message?.id || ''
}

export async function renameAssistantConversation(supabase, userId, conversationId, title) {
  await getAssistantConversation(supabase, userId, conversationId)
  const { data, error } = await supabase
    .from('ai_assistant_conversations')
    .update({ title:sanitizeConversationTitle(title), updated_at:new Date().toISOString() })
    .eq('id', conversationId)
    .eq('user_id', userId)
    .select('id,title,is_pinned,created_at,updated_at,last_message_at')
    .maybeSingle()
  if (error || !data) throw new AssistantError(error ? 503 : 404, error ? 'MEMORY_UNAVAILABLE' : 'CONVERSATION_NOT_FOUND', error ? 'Não foi possível renomear a conversa.' : 'Conversa não encontrada.')
  return data
}

export async function pinAssistantConversation(supabase, userId, conversationId, isPinned) {
  await getAssistantConversation(supabase, userId, conversationId)
  const { data, error } = await supabase
    .from('ai_assistant_conversations')
    .update({ is_pinned:Boolean(isPinned), updated_at:new Date().toISOString() })
    .eq('id', conversationId)
    .eq('user_id', userId)
    .select('id,title,is_pinned,created_at,updated_at,last_message_at')
    .maybeSingle()
  if (error || !data) throw new AssistantError(error ? 503 : 404, error ? 'MEMORY_UNAVAILABLE' : 'CONVERSATION_NOT_FOUND', error ? 'Não foi possível fixar a conversa.' : 'Conversa não encontrada.')
  return data
}

export async function deleteAssistantConversation(supabase, userId, conversationId) {
  await getAssistantConversation(supabase, userId, conversationId)
  const { error } = await supabase
    .from('ai_assistant_conversations')
    .delete()
    .eq('id', conversationId)
    .eq('user_id', userId)
  if (error) throw new AssistantError(503, 'MEMORY_UNAVAILABLE', 'Não foi possível excluir a conversa.')
}

export async function setAssistantMessageFeedback(supabase, userId, messageId, feedback) {
  if (!UUID_PATTERN.test(String(messageId || ''))) throw new AssistantError(400, 'INVALID_MESSAGE', 'Resposta inválida.')
  if (feedback !== null && feedback !== 1 && feedback !== -1) throw new AssistantError(400, 'INVALID_FEEDBACK', 'Feedback inválido.')
  const { error } = await supabase.rpc('set_ai_assistant_message_feedback', { p_message_id:messageId, p_feedback:feedback })
  if (error) throw new AssistantError(503, 'FEEDBACK_UNAVAILABLE', 'Não foi possível salvar o feedback.')
}

export function sanitizeHistory(rawHistory) {
  if (!Array.isArray(rawHistory)) return []
  return rawHistory
    .filter(item => item && (item.role === 'user' || item.role === 'assistant') && typeof item.content === 'string')
    .map(item => ({ role:item.role, content:item.content.trim().slice(0, MAX_HISTORY_CONTENT_LENGTH) }))
    .filter(item => item.content)
    .slice(-MAX_HISTORY_ITEMS)
}

// Respostas podem conter referências opacas que a IA recebeu para conseguir
// executar uma ação. Elas nunca devem chegar à pessoa, especialmente quando
// a IA decide listar opções de compromissos duplicados.
export function sanitizeAssistantAnswer(value) {
  return String(value || '')
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\b/gi, '[referência interna]')
    .replace(/(^|\n)(\s*(?:[-*•]\s*)?)([A-F])\)\s*[0-9a-f]{6,}(?=\s*$)/gim, '$1$2$3) opção $3')
    .replace(/\b(\d{4})-(\d{2})-(\d{2})\b/g, '$3/$2/$1')
}

// Uma resposta curta como "A" é uma escolha da lista imediatamente anterior,
// não uma nova pergunta financeira. O contexto explícito reduz a dependência
// de o modelo inferir essa continuidade sozinho.
export function buildContinuationQuestion(question, history = []) {
  const rawQuestion = String(question || '').trim()
  const normalizedQuestion = foldAgendaText(rawQuestion)
  const previousAssistant = [...history].reverse().find(item => item?.role === 'assistant' && typeof item.content === 'string')
  if (previousAssistant
    && /(?:por paciente|faturamento.*paciente|contas? a receber.*paciente)/.test(normalizedQuestion)
    && /(?:resumo financeiro|receita|despesas|saldo projetado)/i.test(previousAssistant.content)) {
    return 'O usuário está continuando o relatório financeiro anterior e pediu a quebra por paciente. Gere somente o relatório patient_receivables, reutilizando exatamente o período já informado no histórico. Inclua paciente, parcela, procedimento, valor, vencimento e status. Não repita o resumo financeiro anterior, não peça novamente o período e não peça filtros adicionais se os recebíveis do período puderem ser listados.'
  }
  const normalized = String(question || '').trim().toUpperCase()
  if (!/^[A-F]$/.test(normalized)) return question
  const previous = previousAssistant
  if (!previous || !new RegExp(`(?:^|\\n)\\s*(?:[-*•]\\s*)?${normalized}\\)`, 'i').test(previous.content)) return question
  return `O usuário escolheu a opção ${normalized} da lista de compromissos da sua resposta imediatamente anterior. Reconsulte a agenda e continue aquela tarefa usando a opção escolhida. Não trate isso como uma nova pergunta financeira, não peça o código novamente e não mostre IDs ou códigos internos.`
}

export async function authenticateFinancialRequest(req) {
  const supabaseUrl = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL
  const supabaseAnonKey = process.env.VITE_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY
  if (!supabaseUrl || !supabaseAnonKey) {
    throw new AssistantError(503, 'SUPABASE_NOT_CONFIGURED', 'Serviço de dados indisponível.')
  }

  const authHeader = req.headers?.authorization || req.headers?.Authorization || ''
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : ''
  if (!token) throw new AssistantError(401, 'SESSION_REQUIRED', 'Sessão obrigatória.')

  const supabase = createClient(supabaseUrl, supabaseAnonKey, {
    auth:{ persistSession:false, autoRefreshToken:false },
    global:{ headers:{ Authorization:`Bearer ${token}` } },
  })
  const { data, error } = await supabase.auth.getUser(token)
  if (error || !data?.user) throw new AssistantError(401, 'SESSION_INVALID', 'Sessão inválida.')
  return { user:data.user, supabase }
}

export async function consumeAssistantQuota(supabase, limit = 60) {
  const { data, error } = await supabase.rpc('consume_ai_assistant_quota', { p_limit:limit })
  if (error) {
    throw new AssistantError(503, 'RATE_LIMIT_UNAVAILABLE', 'Controle de uso indisponível. Aplique a migração do assistente.')
  }
  const result = data && typeof data === 'object' ? data : {}
  if (result.allowed === false) {
    throw new AssistantError(429, 'RATE_LIMITED', `Limite diário de ${limit} perguntas atingido.`)
  }
  return result
}

export async function logAssistantEvent(supabase, event) {
  try {
    await supabase.rpc('log_ai_assistant_event', {
      p_request_id:event.requestId,
      p_status:event.status,
      p_mode:event.mode,
      p_model:event.model || null,
      p_tools:event.tools || [],
      p_record_count:Number(event.recordCount || 0),
      p_latency_ms:Number(event.latencyMs || 0),
      p_error_code:event.errorCode || null,
    })
  } catch {
    // Telemetria nunca deve bloquear a resposta ao usuário.
  }
}

export async function fetchFinancialData(supabase, userId) {
  const queries = [
    ['procedures', 'id,name,price,duration_hours,archived_at'],
    ['products', 'id,name,category,purchase_price,sale_price,opening_stock,active,archived_at'],
    ['surgeries', 'id,patient,patient_id,procedure_id,total_value,date,competence_date,due_date,payment_method,payment_status,payment_date,signal_amount,signal_date,signal_payment_method,receipt_settlements,hospital_cost,anesthesia_cost,material_cost,instrumentation_cost,prosthesis_cost,other_costs,invoice_issuance_percent,invoice_tax_rate,invoice_tax_amount,cost_settlements,archived_at'],
    ['consultations', 'id,patient,patient_id,date,competence_date,due_date,consultation_type,value,payment_type,payment_method,invoice_issuance_percent,invoice_tax_rate,invoice_tax_amount,insurance,payment_status,forecast_payment_date,payment_date,receipt_settlements,cost_settlements,archived_at'],
    ['product_sales', 'id,product_id,quantity,unit_value,total_value,sale_date,competence_date,due_date,received_date,payment_method,status,archived_at'],
    ['product_purchases', 'id,product_id,quantity,total_value,purchase_date,archived_at'],
    ['extra_revenues', 'id,category,value,date,received_date,status,receipt_match,archived_at'],
    ['expenses', 'id,description,category,value,due_date,competence_date,payment_date,payment_method,supplier_id,status,archived_at'],
    ['assets', 'id,category,value,archived_at'],
    ['liabilities', 'id,category,value,archived_at'],
    ['goals', 'id,name,metric,target,period,due_date,archived_at'],
  ]

  const [results, recurrencesResult, chartAccountsResult, procedureLinksResult, revenueLinksResult, expenseLinksResult, recurrenceLinksResult] = await Promise.all([
    Promise.all(queries.map(([tableName, columns]) => (
      supabase.from(tableName).select(columns).eq('user_id', userId)
    ))),
    supabase
      .from('recorrencias')
      .select('id,tipo,valor,categoria,frequencia,dia_execucao,data_inicio,data_fim,auto_mark_as_paid,ativo')
      .eq('user_id', userId),
    supabase.from('chart_accounts').select('*').eq('user_id', userId),
    supabase.from('procedures').select('id,chart_account_id').eq('user_id', userId),
    supabase.from('extra_revenues').select('id,chart_account_id').eq('user_id', userId),
    supabase.from('expenses').select('id,chart_account_id').eq('user_id', userId),
    supabase.from('recorrencias').select('id,chart_account_id').eq('user_id', userId),
  ])
  const failedIndex = results.findIndex(result => result.error)
  if (failedIndex >= 0) {
    const legacy = await supabase.from('user_finance_data').select('payload').eq('user_id', userId).maybeSingle()
    if (!legacy.error && legacy.data?.payload) return sanitizeLegacyFinancialData(legacy.data.payload)
    const tableName = queries[failedIndex][0]
    throw new AssistantError(503, 'FINANCIAL_DATA_UNAVAILABLE', `Não foi possível consultar ${tableName}.`)
  }

  const rows = Object.fromEntries(queries.map(([tableName], index) => [tableName, (results[index].data || []).filter(item => !item.archived_at)]))
  const procedureLinks = new Map((procedureLinksResult.data || []).map(item => [item.id, item.chart_account_id]))
  rows.procedures = rows.procedures.map(item => ({ ...item, chart_account_id:procedureLinks.get(item.id) || null }))
  const recurrenceLinks = new Map((recurrenceLinksResult.data || []).map(item => [item.id, item.chart_account_id]))
  rows.recorrencias = recurrencesResult.error ? [] : (recurrencesResult.data || []).map(item => ({ ...item, chart_account_id:recurrenceLinks.get(item.id) || null }))
  rows.chart_accounts = chartAccountsResult.error ? [] : (chartAccountsResult.data || [])
  const revenueLinks = new Map((revenueLinksResult.data || []).map(item => [item.id, item.chart_account_id]))
  const expenseLinks = new Map((expenseLinksResult.data || []).map(item => [item.id, item.chart_account_id]))
  rows.extra_revenues = rows.extra_revenues.map(item => ({ ...item, chart_account_id:revenueLinks.get(item.id) || null }))
  rows.expenses = rows.expenses.map(item => ({ ...item, chart_account_id:expenseLinks.get(item.id) || null }))
  return { ...mapFinancialRows(rows), receivables:buildOpenReceivables(rows), receivableDetails:buildReceivableDetails(rows) }
}

function buildOpenReceivables(rows = {}) {
  const procedures = new Map((rows.procedures || []).map(item => [item.id, item.name || '']))
  const sources = [
    { table:'surgeries', sourceType:'surgery', totalField:'total_value', normalize:surgeryFromRow },
    { table:'consultations', sourceType:'consultation', totalField:'value', normalize:consultationFromRow },
  ]
  return sources.flatMap(source => (rows[source.table] || []).flatMap(row => {
    const record = source.normalize(row)
    const total = Number(record[source.totalField === 'total_value' ? 'totalValue' : 'value'] || 0)
    const flow = paymentScheduleFlow(total, record)
    const paidCount = (flow.paidInstallments || []).length
    const openCount = (flow.openInstallments || []).length
    const installmentsTotal = paidCount + openCount
    const description = source.sourceType === 'surgery'
      ? (procedures.get(record.procedureId) || record.customProcedureName || 'Cirurgia')
      : (record.consultationType || 'Consulta')
    return (flow.openInstallments || []).map(item => ({
      sourceType:source.sourceType,
      sourceId:row.id,
      patientName:record.patient || '',
      description,
      serviceDate:record.date || null,
      referenceDate:record.date || null,
      competenceDate:record.competenceDate || record.date || null,
      installmentNumber:item.index + 1,
      installmentsTotal,
      dueDate:item.dueDate || item.date || null,
      amount:Number(item.amount || 0),
    }))
  }))
}

function buildReceivableDetails(rows = {}) {
  const procedures = new Map((rows.procedures || []).map(item => [item.id, item.name || '']))
  const sources = [
    { table:'surgeries', sourceType:'surgery', normalize:surgeryFromRow },
    { table:'consultations', sourceType:'consultation', normalize:consultationFromRow },
  ]
  return sources.flatMap(source => (rows[source.table] || []).map(row => {
    const record = source.normalize(row)
    const total = source.sourceType === 'surgery' ? record.totalValue : record.value
    const flow = paymentScheduleFlow(total, record)
    const description = source.sourceType === 'surgery' ? (procedures.get(record.procedureId) || record.customProcedureName || 'Cirurgia') : (record.consultationType || 'Consulta')
    const paid = (flow.paidInstallments || []).map(item => ({ installmentNumber:item.index + 1, amount:Number(item.amount || 0), dueDate:item.dueDate || item.date || null, settlementDate:item.settlementDate || null, paymentMethod:item.method || '', status:'paid' }))
    const open = (flow.openInstallments || []).map(item => ({ installmentNumber:item.index + 1, amount:Number(item.amount || 0), dueDate:item.dueDate || item.date || null, settlementDate:null, paymentMethod:item.method || '', status:'pending' }))
    return { sourceType:source.sourceType, sourceId:row.id, patientName:record.patient || '', description, referenceDate:record.date || null, paymentStatus:record.paymentStatus || 'pendente', paymentDate:record.paymentDate || null, totalAmount:Number(total || 0), installments:[...paid, ...open].sort((a, b) => a.installmentNumber - b.installmentNumber) }
  }))
}

export async function fetchAgendaData(supabase, userId) {
  const queries = [
    supabase.from('consultations').select('id,date,start_time,duration_minutes,patient_id,consultation_type,payment_status,confirmation_status,confirmed_at,patients(full_name)').eq('user_id', userId),
    supabase.from('surgeries').select('id,date,start_time,duration_minutes,patient_id,procedure_id,payment_status,confirmation_status,confirmed_at,patients(full_name)').eq('user_id', userId),
    supabase.from('tasks').select('id,title,due_date,due_time,task_type,status,assigned_user_id,patient_id,opportunity_id,patients(full_name),opportunities(title,patient_id)').eq('user_id', userId),
    supabase.from('opportunities').select('id,title,value,next_action,next_action_due,status,stage,patient_id,responsible_user_id,patients(full_name)').eq('user_id', userId),
    supabase.from('procedures').select('id,name').eq('user_id', userId),
  ]
  let results = await Promise.all(queries)
  if (results.slice(0, 2).some(result => ['42703', 'PGRST204', 'PGRST205'].includes(String(result.error?.code || '')))) {
    results = await Promise.all([
      supabase.from('consultations').select('id,date,start_time,duration_minutes,patient_id,consultation_type,payment_status,patients(full_name)').eq('user_id', userId),
      supabase.from('surgeries').select('id,date,start_time,duration_minutes,patient_id,procedure_id,payment_status,patients(full_name)').eq('user_id', userId),
      ...queries.slice(2),
    ])
  }
  const failed = results.find(result => result.error)
  if (failed) throw new AssistantError(503, 'AGENDA_DATA_UNAVAILABLE', 'Não foi possível consultar a agenda da clínica.')
  const [consultations, surgeries, tasks, opportunities, procedures] = results.map(result => result.data || [])
  const person = row => row?.patients?.full_name || ''
  return {
    consultations:consultations.map(row => ({ ...row, patient:person(row), patientId:row.patient_id, startTime:String(row.start_time || '').slice(0, 5), durationMinutes:Number(row.duration_minutes) || 60, confirmationStatus:row.confirmation_status || 'pendente', confirmedAt:row.confirmed_at || null })),
    surgeries:surgeries.map(row => ({ ...row, patient:person(row), patientId:row.patient_id, startTime:String(row.start_time || '').slice(0, 5), durationMinutes:Number(row.duration_minutes) || 180, confirmationStatus:row.confirmation_status || 'pendente', confirmedAt:row.confirmed_at || null })),
    tasks:tasks.map(row => ({ ...row, patients:undefined, patient:person(row), patientId:row.patient_id, due_time:String(row.due_time || '').slice(0, 5) })),
    opps:opportunities.map(row => ({ ...row, patient:person(row), patientId:row.patient_id })),
    procedures,
  }
}

export function executeAgendaTool(name, rawArgs, data, currentDate = saoPauloDate()) {
  const args = rawArgs && typeof rawArgs === 'object' ? rawArgs : {}
  if (!AGENDA_TOOL_NAMES.has(name)) throw new AssistantError(400, 'UNKNOWN_TOOL', 'Ferramenta de agenda não permitida.')
  if (name === 'get_schedule') {
    const range = validateRange(args.start_date, args.end_date)
    const events = agendaEvents(data, currentDate).filter(event => event.date >= range.startDate && event.date <= range.endDate)
    const types = new Set(Array.isArray(args.types) ? args.types : [])
    const patient = foldAgendaText(args.patient_name)
    const filtered = events.filter(event => (!types.size || types.has(event.type)) && (!patient || foldAgendaText(`${event.title} ${event.patientName}`).includes(patient)))
    return { period:`${range.startDate}/${range.endDate}`, events:filtered.slice(0, boundedInteger(args.limit, 50, 1, 100)).map(publicAgendaEvent), recordCount:filtered.length }
  }
  if (name === 'get_upcoming_appointments') {
    const days = boundedInteger(args.days, 7, 1, 60)
    const end = addAgendaDays(currentDate, days - 1)
    const events = agendaEvents(data, currentDate).filter(event => event.date >= currentDate && event.date <= end && (args.include_tasks || ['consultation', 'surgery'].includes(event.type)))
    return { period:`${currentDate}/${end}`, events:events.slice(0, boundedInteger(args.limit, 50, 1, 100)).map(publicAgendaEvent), recordCount:events.length }
  }
  if (name === 'get_schedule_conflicts') {
    const range = validateRange(args.start_date, args.end_date)
    const events = agendaEvents(data, currentDate).filter(event => event.date >= range.startDate && event.date <= range.endDate)
    const ids = calendarEventConflicts(events)
    const conflicts = events.filter(event => ids.has(event.id)).map(publicAgendaEvent)
    return { period:`${range.startDate}/${range.endDate}`, conflicts:conflicts.slice(0, boundedInteger(args.limit, 50, 1, 50)), recordCount:conflicts.length }
  }
  if (name === 'get_patient_schedule') {
    const patient = foldAgendaText(args.patient_name)
    if (!patient) throw new AssistantError(400, 'INVALID_PATIENT_NAME', 'Informe o nome do paciente para consultar a agenda.')
    const events = agendaEvents(data, currentDate).filter(event => foldAgendaText(`${event.title} ${event.patientName}`).includes(patient))
    return { patientQuery:args.patient_name, events:events.slice(0, boundedInteger(args.limit, 50, 1, 50)).map(publicAgendaEvent), recordCount:events.length }
  }
  if (name === 'search_procedures') {
    const query = foldAgendaText(args.name)
    if (!query) throw new AssistantError(400, 'INVALID_PROCEDURE_NAME', 'Informe o nome do procedimento para buscar no catálogo.')
    const procedures = (data.procedures || [])
      .filter(item => foldAgendaText(item.name).includes(query))
      .slice(0, boundedInteger(args.limit, 10, 1, 10))
      .map(item => ({ id:item.id, name:item.name, price:Number(item.price) || 0, durationHours:Number(item.durationHours) || 0 }))
    return { query:args.name, procedures, recordCount:procedures.length }
  }
  if (name === 'get_crm_opportunities') return getCrmOpportunities(data, args)
  if (name === 'get_available_slots') return findAvailableAgendaSlots(data, args, currentDate)
  return prepareAgendaAction(name, args)
}

// Relatórios prontos combinam as duas fontes do copiloto, mas continuam sendo
// determinísticos: a IA escolhe o relatório e a aplicação monta os dados.
export function executeReadyReport(rawArgs, financialData, agendaData, currentDate = saoPauloDate()) {
  const args = rawArgs && typeof rawArgs === 'object' ? rawArgs : {}
  const type = String(args.report_type || '')
  const limit = boundedInteger(args.limit, 20, 1, 50)
  const defaults = {
    monthly_summary:[`${currentDate.slice(0, 7)}-01`, currentDate],
    procedure_performance:[`${currentDate.slice(0, 7)}-01`, currentDate],
    overdue_receivables:[`${currentDate.slice(0, 7)}-01`, currentDate],
    patient_receivables:[`${currentDate.slice(0, 7)}-01`, currentDate],
    weekly_schedule:[currentDate, addAgendaDays(currentDate, 6)],
    crm_funnel:[`${currentDate.slice(0, 7)}-01`, currentDate],
  }[type]
  if (!defaults) throw new AssistantError(400, 'INVALID_REPORT_TYPE', 'Tipo de relatório inválido.')
  const range = validateRange(args.start_date || defaults[0], args.end_date || defaults[1])
  const period = { start:range.startDate, end:range.endDate, label:`${range.startDate} a ${range.endDate}` }
  const base = { reportType:type, period, generatedAt:new Date().toISOString(), recordCount:0, warnings:[] }

  if (type === 'monthly_summary') {
    const summary = getFinancialSummary(financialData, range)
    const expenses = getExpenseBreakdown(financialData, { start_date:range.startDate, end_date:range.endDate, status:'all', limit })
    const rows = [
      { category:'Receita', total:summary.revenue, percentage:null },
      { category:'Despesas', total:summary.totalExpenses, percentage:null },
      { category:'Lucro líquido', total:summary.netProfit, percentage:null },
      { category:'Margem líquida', total:null, percentage:summary.netMarginPercent },
      { category:'Caixa realizado', total:summary.cashBalance, percentage:null },
      { category:'Saldo projetado', total:summary.projectedBalance, percentage:null },
      ...(expenses.categories || []).map(item => ({ category:item.category, total:item.total, percentage:item.sharePercent })),
    ]
    return { ...base, title:'Resumo financeiro do período', description:'Receitas, despesas, lucro e posição de caixa.', summary:[
      ['Receita', summary.revenue, 'currency'], ['Despesas', summary.totalExpenses, 'currency'], ['Lucro líquido', summary.netProfit, 'currency'], ['Margem líquida', summary.netMarginPercent, 'percent'], ['Caixa realizado', summary.cashBalance, 'currency'], ['Saldo projetado', summary.projectedBalance, 'currency'],
    ], columns:[{ key:'category', label:'Indicador / categoria' }, { key:'total', label:'Valor', unit:'currency' }, { key:'percentage', label:'Percentual', unit:'percent' }], rows, recordCount:summary.recordCount || expenses.recordCount, methodology:'Consolidação determinística do período informado, com indicadores principais e despesas por categoria; caixa realizado permanece separado do saldo projetado.' }
  }
  if (type === 'procedure_performance') {
    const result = getProcedurePerformance(financialData, { start_date:range.startDate, end_date:range.endDate, procedure_name:null, limit })
    return { ...base, title:'Desempenho por procedimento', description:'Ranking de volume, receita, lucro e margem.', columns:[{ key:'name', label:'Procedimento' }, { key:'surgeries', label:'Volume' }, { key:'revenue', label:'Receita', unit:'currency' }, { key:'profit', label:'Lucro', unit:'currency' }, { key:'marginPercent', label:'Margem', unit:'percent' }], rows:result.procedures, recordCount:result.recordCount, methodology:'Procedimentos agrupados no período, com custos e receitas já normalizados pelo modelo financeiro.' }
  }
  if (type === 'overdue_receivables') {
    const receivables = (financialData.receivables || [])
      .filter(item => item.dueDate >= range.startDate && item.dueDate <= range.endDate && item.dueDate < currentDate)
      .sort((a, b) => String(a.dueDate || '').localeCompare(String(b.dueDate || '')))
    const rows = receivables.slice(0, limit).map(item => ({
      patientName:item.patientName || 'Paciente não identificado',
      source:item.sourceType === 'surgery' ? 'cirurgia' : 'consulta',
      category:item.description || 'outros',
      installment:item.installmentsTotal > 1 ? `${item.installmentNumber}/${item.installmentsTotal}` : 'integral',
      value:money(item.amount),
      dueDate:item.dueDate,
      status:'pendente',
    }))
    return { ...base, title:'Contas a receber em atraso', description:'Títulos vencidos ainda não recebidos, agrupáveis por paciente.', summary:[['Total em atraso', money(receivables.reduce((sum, item) => sum + Number(item.amount || 0), 0)), 'currency'], ['Quantidade', receivables.length, 'number']], columns:[{ key:'patientName', label:'Paciente' }, { key:'source', label:'Origem' }, { key:'category', label:'Categoria' }, { key:'installment', label:'Parcela' }, { key:'value', label:'Valor', unit:'currency' }, { key:'dueDate', label:'Vencimento' }, { key:'status', label:'Status' }], rows, recordCount:receivables.length, methodology:'Recebíveis com vencimento anterior à data atual e status ainda aberto; nomes aparecem somente porque o relatório foi solicitado agrupado por paciente e respeitam o vínculo autorizado da conta.' }
  }
  if (type === 'patient_receivables') {
    const receivables = (financialData.receivables || [])
      .filter(item => {
        const competenceDate = item.competenceDate || item.referenceDate || item.serviceDate || item.dueDate
        return competenceDate >= range.startDate && competenceDate <= range.endDate
      })
      .sort((a, b) => String(a.patientName || '').localeCompare(String(b.patientName || ''), 'pt-BR')
        || String(a.dueDate || '').localeCompare(String(b.dueDate || ''))
        || Number(a.installmentNumber || 0) - Number(b.installmentNumber || 0))
    const rows = receivables.slice(0, limit).map(item => ({
      patientName:item.patientName || 'Paciente não identificado',
      source:item.sourceType === 'surgery' ? 'cirurgia' : 'consulta',
      category:item.description || 'outros',
      installment:item.installmentsTotal > 1 ? `${item.installmentNumber}/${item.installmentsTotal}` : 'integral',
      value:money(item.amount),
      dueDate:item.dueDate || 'não informado',
      status:item.status || 'pendente',
    }))
    const total = receivables.reduce((sum, item) => sum + Number(item.amount || 0), 0)
    return {
      ...base,
      title:'Contas a receber por paciente',
      description:'Faturamento por competência agrupado por paciente, com parcelas e vencimentos.',
      summary:[['Total do faturamento', money(total), 'currency'], ['Quantidade de parcelas', receivables.length, 'number']],
      columns:[
        { key:'patientName', label:'Paciente' },
        { key:'source', label:'Origem' },
        { key:'category', label:'Procedimento/descrição' },
        { key:'installment', label:'Parcela' },
        { key:'value', label:'Valor', unit:'currency' },
        { key:'dueDate', label:'Vencimento' },
        { key:'status', label:'Status' },
      ],
      rows,
      recordCount:receivables.length,
      methodology:'Recebíveis agrupados por paciente pela data de competência; quando a competência não existe, foi usada a data de referência do atendimento. A lista inclui os recebíveis disponíveis no vínculo autorizado.',
    }
  }
  if (type === 'weekly_schedule') {
    const result = executeAgendaTool('get_schedule', { start_date:range.startDate, end_date:range.endDate, types:['consultation', 'surgery', 'task', 'followup', 'budget'], patient_name:null, limit }, agendaData, currentDate)
    return { ...base, title:'Agenda da semana', description:'Compromissos, tarefas e follow-ups do período.', columns:[{ key:'date', label:'Data' }, { key:'startTime', label:'Horário' }, { key:'type', label:'Tipo' }, { key:'title', label:'Descrição' }, { key:'status', label:'Status' }], rows:result.events, recordCount:result.recordCount, methodology:'Eventos da agenda local filtrados pelo intervalo informado.' }
  }
  const opportunities = (agendaData.opps || []).filter(item => item.status !== 'arquivado')
  const grouped = new Map()
  opportunities.forEach(item => {
    const stage = item.stage || 'Sem etapa'
    const current = grouped.get(stage) || { stage, count:0, estimatedValue:0 }
    current.count += 1
    current.estimatedValue += Number(item.value ?? item.estimated_value ?? 0) || 0
    grouped.set(stage, current)
  })
  const rows = [...grouped.values()]
    .map(item => ({ ...item, estimatedValue:money(item.estimatedValue) }))
    .sort((a, b) => b.count - a.count)
    .slice(0, limit)
  return { ...base, title:'Funil comercial', description:'Oportunidades abertas agrupadas por etapa do CRM, com quantidade e valor estimado.', columns:[{ key:'stage', label:'Etapa' }, { key:'count', label:'Oportunidades' }, { key:'estimatedValue', label:'Valor estimado', unit:'currency' }], rows, recordCount:opportunities.length, methodology:'Oportunidades não arquivadas agrupadas pela etapa atual do CRM; o valor estimado é a soma do campo value de cada oportunidade.' }
}

const ADS_LEVELS = { campaign:['meta_campaigns', 'campaign_id', 'campaign_id,name,status,objective'], adset:['meta_adsets', 'adset_id', 'adset_id,name,status'], ad:['meta_ads', 'ad_id', 'ad_id,name,status'] }
const ADS_ROW_LIMIT = 25

// As linhas chegam só com o que a RLS da clínica libera, e as contas são as mesmas da tela.
export async function executeAdsTool(supabase, rawArgs) {
  const range = validateRange(rawArgs?.start_date, rawArgs?.end_date)
  const level = ADS_LEVELS[rawArgs?.level] ? rawArgs.level : 'campaign'
  const [table, idColumn, columns] = ADS_LEVELS[level]
  const before = previousPeriod(range.startDate, range.endDate)
  const insights = (from, to) => fetchAllRows(() => supabase.from('meta_insights')
    .select('ref_id,campaign_id,date,spend,impressions,clicks,leads,actions').eq('level', level).gte('date', from).lte('date', to).order('date').order('ref_id'))
  const [current, previous, names, connection] = await Promise.all([
    insights(range.startDate, range.endDate), insights(before.start, before.end), supabase.from(table).select(columns),
    supabase.from('meta_connections').select('status').maybeSingle(),
  ])
  if (current.error || previous.error || names.error || connection.error) throw new AssistantError(503, 'ADS_DATA_UNAVAILABLE', 'Não foi possível consultar os anúncios da clínica.')
  return summarizeAds({ current:current.data || [], previous:previous.data || [], names:names.data || [], idColumn, level, range, before, connected:Boolean(connection.data) })
}

export function summarizeAds({ current, previous, names, idColumn, level, range, before, connected }) {
  const byId = new Map(names.map(row => [row[idColumn], row]))
  const oldById = new Map(groupAds(previous).map(row => [row.ref_id, row]))
  const shape = row => ({
    spend:money(row.spend), contacts:row.contacts, conversations:row.conversations, formLeads:row.leads,
    costPerContact:row.costPerContact == null ? null : money(row.costPerContact),
    impressions:row.impressions, clicks:row.clicks, clickRatePercent:row.ctr == null ? null : money(row.ctr), costPerClick:row.cpc == null ? null : money(row.cpc),
  })
  const change = (now, old) => Object.fromEntries(['spend', 'contacts', 'costPerContact', 'clicks'].map(key => {
    const { pct } = compareMetric(key, now[key], old?.[key])
    return [key, pct == null ? null : money(pct)]
  }))
  const rows = groupAds(current).sort((a, b) => b.spend - a.spend)
  const totals = totalAds(current)
  const oldTotals = totalAds(previous)
  const missing = totals.missingDetail
  return {
    period:{ start:range.startDate, end:range.endDate, label:periodLabel(range) }, previousPeriod:before, level, metaConnected:connected,
    totals:shape(totals), previousTotals:previous.length ? shape(oldTotals) : null, changePercent:previous.length ? change(totals, oldTotals) : null,
    items:rows.slice(0, ADS_ROW_LIMIT).map(row => {
      const info = byId.get(row.ref_id)
      return { name:info?.name || 'Sem nome', status:adStatusLabel(info?.status), objective:objectiveLabel(info?.objective), ...shape(row), changePercent:oldById.has(row.ref_id) ? change(row, oldById.get(row.ref_id)) : null }
    }),
    omittedItems:Math.max(0, rows.length - ADS_ROW_LIMIT),
    warnings:[
      ...(!connected ? ['A clínica não tem conta do Meta conectada. Um administrador conecta em Configurações, Meta Ads.'] : []),
      ...(missing ? [`Em ${missing} registro(s) do período a Meta não detalhou as conversas; os contatos podem ser maiores.`] : []),
    ],
    recordCount:rows.length,
    calculation:'Contatos = conversas iniciadas + cadastros em formulário. Custo por contato = investimento ÷ contatos.',
  }
}

export function isAgendaToolName(name) { return AGENDA_TOOL_NAMES.has(name) }

export async function executeAgendaAction(supabase, userId, action, details = {}) {
  const name = String(action || '')
  if (!AGENDA_TOOL_NAMES.has(name) || !name.includes('_') || name.startsWith('get_')) {
    throw new AssistantError(400, 'INVALID_AGENDA_ACTION', 'Ação de agenda inválida.')
  }
  if (name === 'block_schedule_time') {
    throw new AssistantError(409, 'AGENDA_ACTION_UNAVAILABLE', 'Essa ação ainda depende da tabela ou integração correspondente da agenda.')
  }
  if (!userId) throw new AssistantError(401, 'SESSION_REQUIRED', 'Sessão obrigatória.')
  if (name === 'create_appointment') return createAgendaAppointment(supabase, userId, details)
  if (name === 'register_receipt' || name === 'mark_installment_paid') return registerReceipt(supabase, userId, details, name)
  if (name === 'reverse_receipt') return reverseReceipt(supabase, userId, details)
  if (name === 'create_expense' || name === 'register_payment') return createExpense(supabase, userId, name === 'register_payment' ? { ...details, status:'pago' } : details)
  if (name === 'update_expense') return updateExpense(supabase, userId, details)
  if (name === 'cancel_expense') return cancelExpense(supabase, userId, details)
  if (name === 'move_opportunity_stage') return moveOpportunityStage(supabase, userId, details)
  if (name === 'create_followup_task') return createFollowupTask(supabase, userId, details)
  if (name === 'confirm_appointment') return confirmAppointment(supabase, userId, details)
  if (name === 'send_appointment_reminder') return sendAppointmentReminder(supabase, userId, details)

  const parsed = parseAppointmentId(details.appointment_id)
  if (!parsed) throw new AssistantError(400, 'INVALID_APPOINTMENT', 'Compromisso inválido.')
  const table = parsed.type === 'surgery' ? 'surgeries' : 'consultations'
  if (name === 'reschedule_appointment') {
    const patch = { date:details.date, start_time:details.start_time, ...(details.duration_minutes ? { duration_minutes:Number(details.duration_minutes) } : {}) }
    const { data, error } = await supabase.from(table).update(patch).eq('id', parsed.id).eq('user_id', userId).select('id').maybeSingle()
    if (error || !data) throw new AssistantError(error ? 503 : 404, error ? 'AGENDA_WRITE_FAILED' : 'APPOINTMENT_NOT_FOUND', error ? 'Não foi possível reagendar o compromisso.' : 'Compromisso não encontrado.')
    return { executed:true, action:name, appointmentId:details.appointment_id, recordId:data.id }
  }
  if (name === 'cancel_appointment') {
    const { data, error } = await supabase.from(table).update({ archived_at:new Date().toISOString() }).eq('id', parsed.id).eq('user_id', userId).select('id').maybeSingle()
    if (error || !data) throw new AssistantError(error ? 503 : 404, error ? 'AGENDA_WRITE_FAILED' : 'APPOINTMENT_NOT_FOUND', error ? 'Não foi possível cancelar o compromisso.' : 'Compromisso não encontrado.')
    return { executed:true, action:name, appointmentId:details.appointment_id, recordId:data.id }
  }
  throw new AssistantError(400, 'INVALID_AGENDA_ACTION', 'Ação de agenda inválida.')
}

async function registerReceipt(supabase, userId, details, actionName = 'register_receipt') {
  const sourceType = ['surgery', 'consultation'].includes(details.source_type) ? details.source_type : null
  const tables = sourceType ? [sourceType === 'surgery' ? 'surgeries' : 'consultations'] : ['surgeries', 'consultations']
  const sourceId = String(details.source_id || '').trim()
  const patientName = String(details.patient_name || '').trim()
  const referenceDate = String(details.reference_date || '').trim()
  if (referenceDate && !DATE_PATTERN.test(referenceDate)) throw new AssistantError(400, 'INVALID_REFERENCE_DATE', 'A data da consulta/cirurgia precisa estar no formato YYYY-MM-DD.')
  let candidates = []
  for (const table of tables) {
    let query = supabase.from(table).select('*').eq('user_id', userId)
    if (sourceId) query = query.eq('id', sourceId)
    else if (patientName) query = query.ilike('patient', patientName)
    else throw new AssistantError(400, 'RECEIVABLE_REFERENCE_REQUIRED', 'Informe o paciente ou a conta a receber.')
    if (referenceDate) query = query.eq('date', referenceDate)
    const { data, error } = await query.limit(10)
    if (error) throw new AssistantError(503, 'RECEIVABLE_LOOKUP_FAILED', 'Não foi possível localizar a conta a receber.')
    candidates.push(...(data || []).map(row => ({ table, row })))
  }
  if (!candidates.length) throw new AssistantError(404, 'RECEIVABLE_NOT_FOUND', 'Não encontrei uma conta a receber correspondente.')
  const requestedNumber = Number(details.installment_number || 0)
  const requestedAmount = Number(details.amount)
  const candidatesWithOpen = candidates.map(candidate => {
    const record = candidate.table === 'surgeries' ? surgeryFromRow(candidate.row) : consultationFromRow(candidate.row)
    const total = candidate.table === 'surgeries' ? record.totalValue : record.value
    return { ...candidate, open:paymentScheduleFlow(total, record).openInstallments || [] }
  })
  const matchingCandidates = candidatesWithOpen.filter(candidate => {
    const byInstallment = requestedNumber > 0 ? candidate.open.some(item => item.index + 1 === requestedNumber) : true
    const byAmount = Number.isFinite(requestedAmount) && requestedAmount > 0
      ? candidate.open.some(item => Math.abs(Number(item.amount || 0) - requestedAmount) <= 0.01)
      : true
    return byInstallment && byAmount
  })
  const partialCandidates = matchingCandidates.length ? matchingCandidates : candidatesWithOpen.filter(candidate => {
    const byInstallment = requestedNumber > 0 ? candidate.open.some(item => item.index + 1 === requestedNumber) : true
    return Number.isFinite(requestedAmount) && requestedAmount > 0 && candidate.open.some(item => requestedAmount < Number(item.amount || 0) + 0.01) && byInstallment
  })
  const resolvedCandidates = matchingCandidates.length ? matchingCandidates : (partialCandidates.length ? partialCandidates : candidatesWithOpen)
  if (resolvedCandidates.length > 1) throw new AssistantError(409, 'RECEIVABLE_AMBIGUOUS', 'Encontrei mais de uma conta a receber. Informe o paciente, a parcela, o valor ou a descrição da conta.')
  const { table, row } = resolvedCandidates[0]
  const record = table === 'surgeries' ? surgeryFromRow(row) : consultationFromRow(row)
  const total = table === 'surgeries' ? record.totalValue : record.value
  const flow = paymentScheduleFlow(total, record)
  const open = (flow.openInstallments || []).filter(item => item.amount > 0)
  if (!open.length) throw new AssistantError(409, 'RECEIVABLE_ALREADY_PAID', 'Essa conta a receber já está quitada.')
  const installment = requestedNumber
    ? open.find(item => item.index + 1 === requestedNumber)
    : open[0]
  if (!installment) throw new AssistantError(404, 'INSTALLMENT_NOT_FOUND', 'Não encontrei a parcela aberta informada.')
  const amount = Number(details.amount)
  if (!Number.isFinite(amount) || amount <= 0 || amount > installment.amount + 0.01) throw new AssistantError(400, 'INVALID_RECEIPT_AMOUNT', 'O valor recebido precisa ser maior que zero e não pode exceder o saldo da parcela.')
  const receivedDate = String(details.received_date || '').trim()
  const method = ['pix', 'cartao', 'dinheiro', 'boleto', 'transferencia'].includes(details.payment_method) ? details.payment_method : null
  if (!DATE_PATTERN.test(receivedDate) || !method) throw new AssistantError(400, 'INVALID_RECEIPT_DETAILS', 'Informe data e forma de pagamento válidas.')
  const key = String(installment.index + 1)
  const receiptSettlements = { ...(record.receiptSettlements || {}), [key]: { ...(record.receiptSettlements?.[key] || {}), receivedDate, amount, method, feesAmount:Number(details.fees_amount || 0), interestAmount:Number(details.interest_amount || 0), discountAmount:Number(details.discount_amount || 0), status:'received' } }
  const nextRecord = { ...record, receiptSettlements }
  const nextFlow = paymentScheduleFlow(total, nextRecord)
  const paidDates = (nextFlow.paidInstallments || []).map(item => item.settlementDate).filter(Boolean).sort()
  const fullyPaid = Number(nextFlow.openAmount || 0) <= 0.005
  const patch = { receipt_settlements:receiptSettlements, payment_status:fullyPaid ? 'pago' : 'pendente', payment_date:paidDates.at(-1) || receivedDate }
  const { data:updated, error:updateError } = await supabase.from(table).update(patch).eq('id', row.id).eq('user_id', userId).select('id').single()
  if (updateError || !updated) throw new AssistantError(503, 'RECEIPT_WRITE_FAILED', 'Não foi possível registrar o recebimento.')
  await syncReceiptLedger(supabase, userId, table === 'surgeries' ? 'surgery' : 'consultation', row.id, installment, amount, receivedDate, method, Number(details.fees_amount || 0), Number(details.interest_amount || 0), Number(details.discount_amount || 0))
  return { executed:true, action:actionName, recordId:row.id, sourceType:table === 'surgeries' ? 'surgery' : 'consultation', installmentNumber:installment.index + 1, amount, receivedDate, paymentMethod:method, fullyPaid }
}

async function reverseReceipt(supabase, userId, details) {
  const sourceType = details.source_type === 'surgery' || details.source_type === 'consultation' ? details.source_type : null
  const sourceId = String(details.source_id || '').trim()
  const installmentNumber = Number(details.installment_number)
  const reason = String(details.reason || '').trim()
  if (!sourceType || !UUID_PATTERN.test(sourceId)) throw new AssistantError(400, 'INVALID_RECEIVABLE_REFERENCE', 'Informe uma conta a receber válida para o estorno.')
  if (!Number.isInteger(installmentNumber) || installmentNumber < 1) throw new AssistantError(400, 'INVALID_INSTALLMENT_NUMBER', 'Informe uma parcela válida para o estorno.')
  if (!reason) throw new AssistantError(400, 'REVERSAL_REASON_REQUIRED', 'Informe o motivo do estorno.')

  const table = sourceType === 'surgery' ? 'surgeries' : 'consultations'
  const { data:row, error:sourceError } = await supabase.from(table).select('*').eq('id', sourceId).eq('user_id', userId).maybeSingle()
  if (sourceError) throw new AssistantError(503, 'RECEIVABLE_LOOKUP_FAILED', 'Não foi possível consultar a conta a receber para estorno.')
  if (!row) throw new AssistantError(404, 'RECEIVABLE_NOT_FOUND', 'Não encontrei a conta a receber informada.')

  const record = sourceType === 'surgery' ? surgeryFromRow(row) : consultationFromRow(row)
  const totalValue = sourceType === 'surgery' ? Number(record.totalValue || 0) : Number(record.value || 0)
  let nextRecord
  try {
    nextRecord = reverseReceivableInstallment(record, {
      totalValue,
      installmentNumber,
      reason,
      reversedByRole:'financial_assistant',
      paidStatus:'pago',
      pendingStatus:'pendente',
    })
  } catch (error) {
    throw new AssistantError(409, 'RECEIPT_REVERSAL_NOT_ALLOWED', error.message || 'Este recebimento não pode ser estornado.')
  }

  const { data:entry, error:entryError } = await supabase.from('financial_entries')
    .select('id')
    .eq('user_id', userId)
    .eq('source_type', sourceType)
    .eq('source_id', sourceId)
    .eq('source_component', 'revenue')
    .is('archived_at', null)
    .maybeSingle()
  if (entryError) {
    if (isOptionalLedgerSchemaError(entryError)) throw new AssistantError(409, 'RECEIPT_REVERSAL_UNAVAILABLE', 'O estorno exige a estrutura financeira atualizada. Aplique a migração de parcelas financeiras antes de usar esta ação.')
    throw new AssistantError(503, 'RECEIPT_LEDGER_LOOKUP_FAILED', 'Não foi possível localizar o título financeiro para estorno.')
  }
  if (!entry) throw new AssistantError(409, 'RECEIPT_LEDGER_NOT_FOUND', 'A conta a receber não possui título financeiro sincronizado para estorno.')

  const { data:installments, error:installmentError } = await supabase.from('financial_installments')
    .select('id,installment_number,source_installment_number,status')
    .eq('user_id', userId)
    .eq('financial_entry_id', entry.id)
    .is('archived_at', null)
  if (installmentError) {
    if (isOptionalLedgerSchemaError(installmentError)) throw new AssistantError(409, 'RECEIPT_REVERSAL_UNAVAILABLE', 'O estorno exige a estrutura financeira atualizada. Aplique a migração de parcelas financeiras antes de usar esta ação.')
    throw new AssistantError(503, 'RECEIPT_LEDGER_LOOKUP_FAILED', 'Não foi possível consultar a parcela financeira para estorno.')
  }
  const ledgerInstallment = (installments || []).find(item => Number(item.source_installment_number || item.installment_number) === installmentNumber)
  if (!ledgerInstallment) throw new AssistantError(409, 'RECEIPT_LEDGER_INSTALLMENT_NOT_FOUND', 'A parcela informada não está sincronizada no título financeiro.')

  const { data:confirmed, error:rpcError } = await supabase.rpc('reverse_receivable_installment', {
    p_source_type:sourceType,
    p_source_id:sourceId,
    p_source_installment_number:installmentNumber,
    p_ledger_installment_number:Number(ledgerInstallment.installment_number),
    p_expected_receipt_settlements:record.receiptSettlements || {},
    p_expected_payment_status:record.paymentStatus || null,
    p_expected_receipt_date:record.paymentDate || null,
    p_next_receipt_settlements:nextRecord.receiptSettlements || {},
  })
  if (rpcError) {
    if (['42883', 'PGRST202'].includes(String(rpcError.code || ''))) throw new AssistantError(409, 'RECEIPT_REVERSAL_UNAVAILABLE', 'O estorno exige a migração financeira atualizada. Aplique a migration de reversão de recebimentos antes de usar esta ação.')
    throw new AssistantError(409, 'RECEIPT_REVERSAL_FAILED', rpcError.message || 'Não foi possível concluir o estorno com segurança.')
  }
  return {
    executed:true,
    action:'reverse_receipt',
    recordId:sourceId,
    sourceType,
    installmentNumber,
    reason,
    paymentStatus:confirmed?.paymentStatus || nextRecord.paymentStatus,
  }
}

async function syncReceiptLedger(supabase, userId, sourceType, sourceId, installment, amount, receivedDate, method, feesAmount, interestAmount, discountAmount) {
  const { data:entry, error:entryError } = await supabase.from('financial_entries')
    .select('id,total_amount,status')
    .eq('user_id', userId)
    .eq('source_type', sourceType)
    .eq('source_id', sourceId)
    .eq('source_component', 'revenue')
    .is('archived_at', null)
    .maybeSingle()
  if (entryError) {
    if (isOptionalLedgerSchemaError(entryError)) return
    throw new AssistantError(503, 'RECEIPT_LEDGER_LOOKUP_FAILED', 'O recebimento foi salvo, mas não foi possível atualizar o título financeiro.')
  }
  if (!entry) return
  const { data:installments, error:installmentError } = await supabase.from('financial_installments')
    .select('id,installment_number,source_installment_number,amount,paid_amount,status')
    .eq('user_id', userId)
    .eq('financial_entry_id', entry.id)
    .is('archived_at', null)
  if (installmentError) {
    if (isOptionalLedgerSchemaError(installmentError)) return
    throw new AssistantError(503, 'RECEIPT_LEDGER_LOOKUP_FAILED', 'O recebimento foi salvo, mas não foi possível consultar as parcelas financeiras.')
  }
  const sourceNumber = installment.index + 1
  const target = (installments || []).find(item => Number(item.source_installment_number || item.installment_number) === sourceNumber)
  if (!target) throw new AssistantError(409, 'RECEIPT_LEDGER_INSTALLMENT_NOT_FOUND', 'A conta foi encontrada, mas a parcela financeira ainda não foi sincronizada.')
  const originalAmount = Number(target.amount || 0)
  const paidAmount = Math.min(originalAmount, Number(amount || 0))
  const settledStatus = paidAmount + 0.01 >= originalAmount ? 'paid' : 'partially_paid'
  const { error:updateInstallmentError } = await supabase.from('financial_installments').update({
    paid_amount:paidAmount,
    settlement_date:receivedDate,
    payment_method:method,
    fees_amount:feesAmount,
    interest_amount:interestAmount,
    discount_amount:discountAmount,
    status:settledStatus,
    updated_at:new Date().toISOString(),
  }).eq('id', target.id).eq('user_id', userId)
  if (updateInstallmentError) throw new AssistantError(503, 'RECEIPT_LEDGER_WRITE_FAILED', 'O recebimento foi salvo, mas não foi possível atualizar a parcela financeira.')
  const nextInstallments = (installments || []).map(item => item.id === target.id ? { ...item, paid_amount:paidAmount, status:settledStatus } : item)
  const remainingOpen = nextInstallments.reduce((sum, item) => sum + (['paid', 'canceled', 'refunded'].includes(item.status) ? 0 : Math.max(0, Number(item.amount || 0) - Number(item.paid_amount || 0))), 0)
  const totalPaid = nextInstallments.reduce((sum, item) => sum + Number(item.paid_amount || 0), 0)
  const { error:updateEntryError } = await supabase.from('financial_entries').update({
    status:remainingOpen <= 0.01 ? 'paid' : (totalPaid > 0 ? 'partially_paid' : 'pending'),
    updated_at:new Date().toISOString(),
  }).eq('id', entry.id).eq('user_id', userId)
  if (updateEntryError) throw new AssistantError(503, 'RECEIPT_LEDGER_WRITE_FAILED', 'O recebimento foi salvo, mas não foi possível atualizar o status da conta financeira.')
}

function expenseFields(details) {
  const status = details.status === 'pago' ? 'pago' : 'aberto'
  const dueDate = String(details.due_date || '').trim()
  const competenceDate = String(details.competence_date || dueDate).trim()
  const paymentDate = String(details.payment_date || '').trim()
  const method = ['pix', 'cartao', 'dinheiro', 'boleto', 'transferencia'].includes(details.payment_method) ? details.payment_method : null
  const amount = Number(details.amount)
  if (!String(details.description || '').trim() || !String(details.category || '').trim()) throw new AssistantError(400, 'INVALID_EXPENSE_DETAILS', 'Informe descrição e categoria da despesa.')
  if (!Number.isFinite(amount) || amount <= 0) throw new AssistantError(400, 'INVALID_EXPENSE_AMOUNT', 'O valor da despesa precisa ser maior que zero.')
  if (!DATE_PATTERN.test(dueDate) || !DATE_PATTERN.test(competenceDate) || (paymentDate && !DATE_PATTERN.test(paymentDate))) throw new AssistantError(400, 'INVALID_EXPENSE_DATE', 'Informe datas válidas para a despesa.')
  if (status === 'pago' && !paymentDate) throw new AssistantError(400, 'PAYMENT_DATE_REQUIRED', 'Uma despesa paga precisa ter a data de pagamento.')
  return { description:String(details.description).trim(), category:String(details.category).trim(), amount, dueDate, competenceDate, paymentDate:status === 'pago' ? paymentDate : null, paymentMethod:method, status }
}

async function syncExpenseLedger(supabase, userId, row) {
  const status = row.status === 'cancelado' ? 'canceled' : row.status === 'pago' ? 'paid' : 'pending'
  const { data:entry, error:entryError } = await supabase.from('financial_entries').upsert({
    user_id:userId, direction:'payable', source_type:'expense', source_id:row.id, source_component:'revenue', description:row.description,
    party_type:'supplier', party_name_snapshot:row.description, category:row.category, competence_date:row.competence_date, issue_date:row.due_date,
    total_amount:row.value, status, archived_at:null, updated_at:new Date().toISOString(),
  }, { onConflict:'user_id,source_type,source_id,source_component' }).select('id').single()
  if (entryError) { if (isOptionalLedgerSchemaError(entryError)) return; throw new AssistantError(503, 'EXPENSE_LEDGER_WRITE_FAILED', 'A despesa foi salva, mas o título financeiro não pôde ser sincronizado.') }
  const { error:installmentError } = await supabase.from('financial_installments').upsert({
    user_id:userId, financial_entry_id:entry.id, installment_number:1, source_installment_number:1, amount:row.value,
    paid_amount:row.status === 'pago' ? row.value : 0, due_date:row.due_date, settlement_date:row.status === 'pago' ? row.payment_date : null,
    payment_method:row.payment_method, status, archived_at:null, updated_at:new Date().toISOString(),
  }, { onConflict:'financial_entry_id,installment_number' })
  if (installmentError && !isOptionalLedgerSchemaError(installmentError)) throw new AssistantError(503, 'EXPENSE_LEDGER_WRITE_FAILED', 'A despesa foi salva, mas a parcela financeira não pôde ser sincronizada.')
}

async function createExpense(supabase, userId, details) {
  const fields = expenseFields(details)
  const supplierId = await resolveSupplierId(supabase, userId, details.supplier_name)
  const { data, error } = await supabase.from('expenses').insert({
    user_id:userId, description:fields.description, category:fields.category, value:fields.amount, due_date:fields.dueDate,
    competence_date:fields.competenceDate, payment_date:fields.paymentDate, payment_method:fields.paymentMethod, status:fields.status,
    supplier_id:supplierId,
    financial_account_id:details.financial_account_id || null,
  }).select('id').single()
  if (error || !data) throw new AssistantError(503, 'EXPENSE_WRITE_FAILED', 'Não foi possível criar a despesa.')
  await syncExpenseLedger(supabase, userId, { id:data.id, description:fields.description, category:fields.category, value:fields.amount, due_date:fields.dueDate, competence_date:fields.competenceDate, payment_date:fields.paymentDate, payment_method:fields.paymentMethod, status:fields.status })
  return { executed:true, action:'create_expense', recordId:data.id, amount:fields.amount, status:fields.status }
}

async function updateExpense(supabase, userId, details) {
  if (!UUID_PATTERN.test(String(details.expense_id || ''))) throw new AssistantError(400, 'INVALID_EXPENSE_ID', 'Despesa inválida.')
  const patch = {}
  if (details.description != null) patch.description = String(details.description).trim()
  if (details.category != null) patch.category = String(details.category).trim()
  if (details.amount != null) { const amount = Number(details.amount); if (!Number.isFinite(amount) || amount <= 0) throw new AssistantError(400, 'INVALID_EXPENSE_AMOUNT', 'O valor da despesa precisa ser maior que zero.'); patch.value = amount }
  if (details.due_date != null) patch.due_date = String(details.due_date)
  if (details.competence_date != null) patch.competence_date = String(details.competence_date)
  if (details.payment_date != null) patch.payment_date = details.payment_date || null
  if (details.payment_method != null) patch.payment_method = details.payment_method || null
  if (details.status != null) patch.status = details.status
  if (details.supplier_name != null) patch.supplier_id = await resolveSupplierId(supabase, userId, details.supplier_name)
  if (!Object.keys(patch).length) throw new AssistantError(400, 'EMPTY_EXPENSE_UPDATE', 'Informe pelo menos um campo para corrigir.')
  const { data, error } = await supabase.from('expenses').update(patch).eq('id', details.expense_id).eq('user_id', userId).is('archived_at', null).select('id,description,category,value,due_date,competence_date,payment_date,payment_method,status').maybeSingle()
  if (error || !data) throw new AssistantError(error ? 503 : 404, error ? 'EXPENSE_WRITE_FAILED' : 'EXPENSE_NOT_FOUND', error ? 'Não foi possível corrigir a despesa.' : 'Despesa não encontrada.')
  await syncExpenseLedger(supabase, userId, data)
  return { executed:true, action:'update_expense', recordId:data.id, amount:Number(data.value || 0), status:data.status }
}

async function resolveSupplierId(supabase, userId, supplierName) {
  const name = String(supplierName || '').trim()
  if (!name) return null
  const { data, error } = await supabase.from('suppliers').select('id,name').eq('user_id', userId).ilike('name', name).is('archived_at', null).limit(5)
  if (error) {
    if (isOptionalLedgerSchemaError(error)) return null
    throw new AssistantError(503, 'SUPPLIER_LOOKUP_FAILED', 'Não foi possível localizar o fornecedor.')
  }
  if (!data?.length) throw new AssistantError(404, 'SUPPLIER_NOT_FOUND', `Não encontrei o fornecedor “${name}”.`)
  if (data.length > 1) throw new AssistantError(409, 'SUPPLIER_AMBIGUOUS', `Encontrei mais de um fornecedor com o nome “${name}”.`)
  return data[0].id
}

async function cancelExpense(supabase, userId, details) {
  if (!UUID_PATTERN.test(String(details.expense_id || ''))) throw new AssistantError(400, 'INVALID_EXPENSE_ID', 'Despesa inválida.')
  const { data, error } = await supabase.from('expenses').update({ status:'cancelado', archived_at:new Date().toISOString() }).eq('id', details.expense_id).eq('user_id', userId).is('archived_at', null).select('id,description,category,value,due_date,competence_date,payment_date,payment_method,status').maybeSingle()
  if (error || !data) throw new AssistantError(error ? 503 : 404, error ? 'EXPENSE_WRITE_FAILED' : 'EXPENSE_NOT_FOUND', error ? 'Não foi possível cancelar a despesa.' : 'Despesa não encontrada.')
  await supabase.from('financial_entries').update({ status:'canceled', archived_at:new Date().toISOString(), updated_at:new Date().toISOString() }).eq('user_id', userId).eq('source_type', 'expense').eq('source_id', data.id).eq('source_component', 'revenue')
  return { executed:true, action:'cancel_expense', recordId:data.id, status:'cancelado' }
}

async function moveOpportunityStage(supabase, userId, details) {
  const opportunityId = String(details.opportunity_id || '').trim()
  const stage = String(details.stage || '').trim()
  if (!UUID_PATTERN.test(opportunityId)) throw new AssistantError(400, 'INVALID_OPPORTUNITY_ID', 'Oportunidade inválida.')
  if (!/^[a-z0-9_]{2,80}$/.test(stage)) throw new AssistantError(400, 'INVALID_OPPORTUNITY_STAGE', 'Informe uma etapa válida do kanban.')
  const { data:opportunity, error:lookupError } = await supabase.from('opportunities').select('id,stage').eq('id', opportunityId).eq('user_id', userId).maybeSingle()
  if (lookupError) throw new AssistantError(503, 'CRM_LOOKUP_FAILED', 'Não foi possível localizar a oportunidade.')
  if (!opportunity) throw new AssistantError(404, 'OPPORTUNITY_NOT_FOUND', 'Oportunidade não encontrada.')
  if (opportunity.stage === stage) throw new AssistantError(409, 'OPPORTUNITY_ALREADY_IN_STAGE', 'A oportunidade já está nessa etapa.')
  const { data:moved, error:moveError } = await supabase.rpc('move_opportunity', { opp_id:opportunityId, new_stage:stage, move_source:'manual' })
  if (moveError || !moved) {
    if (String(moveError?.code || '') === '42883') throw new AssistantError(409, 'CRM_STAGE_MOVE_UNAVAILABLE', 'A movimentação do kanban exige a migration de histórico de oportunidades.')
    throw new AssistantError(503, 'CRM_STAGE_MOVE_FAILED', moveError?.message || 'Não foi possível mover a oportunidade.')
  }
  return { executed:true, action:'move_opportunity_stage', recordId:opportunityId, previousStage:opportunity.stage, stage:moved.stage || stage }
}

async function createFollowupTask(supabase, userId, details) {
  const opportunityId = String(details.opportunity_id || '').trim()
  const title = String(details.title || '').trim()
  const dueDate = details.due_date == null || details.due_date === '' ? null : String(details.due_date).trim()
  if (!UUID_PATTERN.test(opportunityId)) throw new AssistantError(400, 'INVALID_OPPORTUNITY_ID', 'Oportunidade inválida.')
  if (!title) throw new AssistantError(400, 'FOLLOWUP_TITLE_REQUIRED', 'Informe o que precisa ser feito no follow-up.')
  if (dueDate && !DATE_PATTERN.test(dueDate)) throw new AssistantError(400, 'INVALID_FOLLOWUP_DATE', 'O prazo do follow-up precisa estar no formato YYYY-MM-DD.')
  const { data:opportunity, error:lookupError } = await supabase.from('opportunities').select('id,patient_id').eq('id', opportunityId).eq('user_id', userId).maybeSingle()
  if (lookupError) throw new AssistantError(503, 'CRM_LOOKUP_FAILED', 'Não foi possível localizar a oportunidade.')
  if (!opportunity) throw new AssistantError(404, 'OPPORTUNITY_NOT_FOUND', 'Oportunidade não encontrada.')
  const { data:task, error } = await supabase.from('tasks').insert({ user_id:userId, opportunity_id:opportunityId, patient_id:opportunity.patient_id || null, title, due_date:dueDate, status:'pendente', created_by:userId }).select('id').single()
  if (error || !task) {
    if (isOptionalLedgerSchemaError(error)) throw new AssistantError(409, 'CRM_TASK_UNAVAILABLE', 'A criação de follow-up exige a migration de tarefas do CRM.')
    throw new AssistantError(503, 'CRM_TASK_WRITE_FAILED', 'Não foi possível criar o follow-up.')
  }
  return { executed:true, action:'create_followup_task', recordId:task.id, opportunityId, dueDate }
}

async function confirmAppointment(supabase, userId, details) {
  const parsed = parseAppointmentId(details.appointment_id)
  if (!parsed) throw new AssistantError(400, 'INVALID_APPOINTMENT', 'Compromisso inválido.')
  const table = parsed.type === 'surgery' ? 'surgeries' : 'consultations'
  const patch = { confirmation_status:'confirmado', confirmed_at:new Date().toISOString(), confirmed_by:userId }
  const { data, error } = await supabase.from(table).update(patch).eq('id', parsed.id).eq('user_id', userId).select('id,date,confirmation_status,confirmed_at').maybeSingle()
  if (error) {
    if (['42703', 'PGRST204', 'PGRST205'].includes(String(error.code || ''))) throw new AssistantError(409, 'APPOINTMENT_CONFIRMATION_UNAVAILABLE', 'A confirmação de consultas exige a migration de confirmação de agenda.')
    throw new AssistantError(503, 'APPOINTMENT_CONFIRMATION_FAILED', 'Não foi possível confirmar o compromisso.')
  }
  if (!data) throw new AssistantError(404, 'APPOINTMENT_NOT_FOUND', 'Compromisso não encontrado.')
  return { executed:true, action:'confirm_appointment', appointmentId:details.appointment_id, recordId:data.id, confirmationStatus:data.confirmation_status, confirmedAt:data.confirmed_at }
}

function serverAdminClient() {
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) throw new AssistantError(503, 'WHATSAPP_NOT_CONFIGURED', 'O envio pelo WhatsApp não está configurado no servidor.')
  return createClient(url, key, { auth:{ persistSession:false, autoRefreshToken:false } })
}

async function sendAppointmentReminder(supabase, userId, details) {
  const parsed = parseAppointmentId(details.appointment_id)
  if (!parsed) throw new AssistantError(400, 'INVALID_APPOINTMENT', 'Compromisso inválido.')
  if (details.channel !== 'whatsapp') throw new AssistantError(409, 'REMINDER_CHANNEL_UNAVAILABLE', 'Nesta etapa, os lembretes estão disponíveis somente pelo WhatsApp Evolution.')
  const message = String(details.message || '').trim()
  if (!message || message.length > 2000) throw new AssistantError(400, 'INVALID_REMINDER_MESSAGE', 'Informe uma mensagem de lembrete válida.')
  const table = parsed.type === 'surgery' ? 'surgeries' : 'consultations'
  const { data:appointment, error:appointmentError } = await supabase.from(table)
    .select('id,date,start_time,patient_id,patients(full_name,phone)')
    .eq('id', parsed.id)
    .eq('user_id', userId)
    .maybeSingle()
  if (appointmentError) throw new AssistantError(503, 'APPOINTMENT_LOOKUP_FAILED', 'Não foi possível localizar o compromisso.')
  if (!appointment) throw new AssistantError(404, 'APPOINTMENT_NOT_FOUND', 'Compromisso não encontrado.')
  const patient = Array.isArray(appointment.patients) ? appointment.patients[0] : appointment.patients
  const phone = String(patient?.phone || '').trim()
  if (!phone) throw new AssistantError(409, 'PATIENT_PHONE_REQUIRED', 'Esse paciente não possui telefone cadastrado para receber o lembrete.')

  const admin = serverAdminClient()
  let numberQuery = admin.from('whatsapp_numbers').select('id,active,archived_at,connection_state,provider,provider_instance_name,instance_url,api_token').eq('user_id', userId).eq('active', true).is('archived_at', null)
  if (details.whatsapp_number_id) numberQuery = numberQuery.eq('id', details.whatsapp_number_id)
  const { data:numbers, error:numberError } = await numberQuery.limit(10)
  if (numberError) throw new AssistantError(503, 'WHATSAPP_NUMBER_LOOKUP_FAILED', 'Não foi possível localizar o número de WhatsApp da clínica.')
  const number = (numbers || []).find(providerAvailable)
  if (!number) throw new AssistantError(409, 'WHATSAPP_DISCONNECTED', 'Nenhum número de WhatsApp Evolution conectado está disponível para envio.')
  const targetDate = String(appointment.date || '')
  const result = await sendManualWhatsAppReminder(admin, {
    userId,
    number,
    targetDate,
    item:{ ref_type:parsed.type, ref_id:parsed.id, patient_id:appointment.patient_id || null, phone, message, whatsapp_number_id:number.id, provider:whatsappProvider(number) },
  })
  if (result.failed) throw new AssistantError(502, 'WHATSAPP_SEND_FAILED', 'A Evolution não confirmou o envio do lembrete.')
  return { executed:true, action:'send_appointment_reminder', appointmentId:details.appointment_id, recordId:parsed.id, channel:'whatsapp', patientName:patient?.full_name || null, reused:result.skipped > 0, sent:result.sent > 0 }
}

async function createAgendaAppointment(supabase, userId, details) {
  const patientName = String(details.patient_name || '').trim()
  if (!patientName) throw new AssistantError(400, 'PATIENT_REQUIRED', 'Informe o paciente do compromisso.')
  const { data:patients, error:patientError } = await supabase.from('patients').select('id,full_name').eq('user_id', userId).ilike('full_name', patientName).limit(5)
  if (patientError) throw new AssistantError(503, 'PATIENT_LOOKUP_FAILED', 'Não foi possível localizar o paciente.')
  if (!patients?.length) throw new AssistantError(404, 'PATIENT_NOT_FOUND', 'Não encontrei um paciente com esse nome.')
  if (patients.length > 1) throw new AssistantError(409, 'PATIENT_AMBIGUOUS', 'Encontrei mais de um paciente com esse nome. Informe um nome mais completo.')
  const type = details.appointment_type === 'surgery' ? 'surgery' : 'consultation'
  const table = type === 'surgery' ? 'surgeries' : 'consultations'
  const financial = normalizeAgendaFinancial(details.financial, type, details.date)
  let procedureId = details.procedure_id || null
  if (type === 'surgery' && !procedureId) {
    const procedureName = String(details.procedure_name || '').trim()
    if (!procedureName) throw new AssistantError(400, 'PROCEDURE_REQUIRED', 'Informe o nome do procedimento da cirurgia.')
    const searchPattern = `%${procedureName.replace(/[%_]/g, '')}%`
    const { data:procedures, error:procedureError } = await supabase.from('procedures').select('id,name').eq('user_id', userId).ilike('name', searchPattern).limit(5)
    if (procedureError) throw new AssistantError(503, 'PROCEDURE_LOOKUP_FAILED', 'Não foi possível localizar o procedimento.')
    if (!procedures?.length) {
      if (details.create_procedure_if_missing !== true) throw new AssistantError(404, 'PROCEDURE_NOT_FOUND', `Não encontrei o procedimento “${procedureName}” no catálogo. Posso cadastrar esse procedimento com confirmação.`)
      const { data:createdProcedure, error:createProcedureError } = await supabase.from('procedures').insert({ user_id:userId, name:procedureName, price:financial.totalValue, duration_hours:Math.max(0.25, (Number(details.duration_minutes) || 180) / 60), active:true }).select('id').single()
      if (createProcedureError) throw new AssistantError(503, 'PROCEDURE_CREATE_FAILED', 'Não foi possível cadastrar o novo procedimento.')
      procedureId = createdProcedure.id
    } else {
      if (procedures.length > 1) throw new AssistantError(409, 'PROCEDURE_AMBIGUOUS', `Encontrei mais de um procedimento com o nome “${procedureName}”. Informe o nome completo.`)
      procedureId = procedures[0].id
    }
  }
  const row = type === 'surgery'
    ? { user_id:userId, patient:patients[0].full_name, patient_id:patients[0].id, procedure_id:procedureId, total_value:financial.totalValue, date:details.date, start_time:details.start_time, duration_minutes:Number(details.duration_minutes) || 180, payment_method:financial.paymentMethod, payment_status:financial.paymentStatus, payment_date:financial.paymentDate || null, invoice_issuance_percent:financial.invoiceIssuancePercent, due_date:financial.dueDate, hospital_cost:financial.hospitalCost, anesthesia_cost:financial.anesthesiaCost, material_cost:financial.materialCost, instrumentation_cost:financial.instrumentationCost, prosthesis_cost:financial.prosthesisCost, other_costs:financial.otherCosts, third_party_passthrough_value:financial.thirdPartyPassthroughValue, signal_amount:financial.signalAmount, signal_date:financial.signalDate || null, signal_payment_method:financial.signalPaymentMethod || null, record_type:'surgery' }
    : { user_id:userId, patient:patients[0].full_name, patient_id:patients[0].id, date:details.date, start_time:details.start_time, duration_minutes:Number(details.duration_minutes) || 60, consultation_type:details.consultation_type || details.consultationType || 'avaliacao', value:financial.value, payment_type:financial.paymentType, insurance:financial.insurance, payment_method:financial.paymentMethod, payment_status:financial.paymentStatus, payment_date:financial.paymentDate || null, forecast_payment_date:financial.dueDate, due_date:financial.dueDate, invoice_issuance_percent:financial.invoiceIssuancePercent }
  if (type === 'surgery' && !row.procedure_id) throw new AssistantError(400, 'PROCEDURE_REQUIRED', 'Informe o procedimento da cirurgia.')
  const { data, error } = await supabase.from(table).insert(row).select('id').single()
  if (error) throw new AssistantError(503, 'AGENDA_WRITE_FAILED', 'Não foi possível criar o compromisso.')
  return { executed:true, action:'create_appointment', appointmentId:`${type === 'surgery' ? 'surgery' : 'consultation'}:${data.id}`, recordId:data.id }
}

export function normalizeAgendaFinancial(raw, type, appointmentDate) {
  const source = raw && typeof raw === 'object' ? raw : {}
  const status = ['pendente', 'pago', 'glosado', 'cancelado', 'parcelado'].includes(source.payment_status) ? source.payment_status : 'pendente'
  const method = ['pix', 'cartao', 'dinheiro', 'boleto', 'transferencia'].includes(source.payment_method) ? source.payment_method : 'pix'
  const paymentType = ['particular', 'unimed', 'ipe', 'outros_convenios'].includes(source.payment_type) ? source.payment_type : 'particular'
  const money = value => Number.isFinite(Number(value)) ? Math.max(0, Number(value)) : 0
  const signalAmount = type === 'surgery' ? money(source.signal_amount) : 0
  const totalValue = type === 'surgery' ? money(source.total_value) : money(source.value)
  if (signalAmount > totalValue) throw new AssistantError(400, 'INVALID_SIGNAL', 'O sinal não pode ser maior que o valor total da cirurgia.')
  const remaining = Math.max(0, totalValue - signalAmount)
  const scheduleMode = ['unica', 'duas_datas', 'parcelas'].includes(source.payment_schedule_mode) ? source.payment_schedule_mode : 'unica'
  const payments = Array.isArray(source.payments) ? source.payments.map(item => ({ date:String(item?.date || ''), amount:money(item?.amount), method:String(item?.method || 'pix') })).filter(item => item.date && item.amount > 0) : []
  if (scheduleMode !== 'unica' && Math.abs(payments.reduce((sum, item) => sum + item.amount, 0) - remaining) > 0.01) {
    throw new AssistantError(400, 'INVALID_PAYMENT_SCHEDULE', 'A soma das parcelas precisa ser igual ao saldo depois do sinal.')
  }
  if (source.payment_mode === 'misto') {
    const mixedTotal = money(source.mix_amount_a) + money(source.mix_amount_b)
    if (Math.abs(mixedTotal - remaining) > 0.01) throw new AssistantError(400, 'INVALID_MIXED_PAYMENT', 'A soma do pagamento misto precisa ser igual ao saldo depois do sinal.')
  }
  const encodedMethod = scheduleMode !== 'unica' && payments.length > 0
    ? encodePaymentMethod({ payments })
    : source.payment_mode === 'misto'
      ? encodePaymentMethod({ paymentMode:'misto', mixMethodA:source.mix_method_a, mixMethodB:source.mix_method_b, mixAmountA:source.mix_amount_a, mixAmountB:source.mix_amount_b })
      : method
  const fullyPaid = signalAmount > 0 && remaining === 0
  return {
    value:money(source.value), totalValue, dueDate:source.due_date || appointmentDate,
    paymentMethod:encodedMethod, paymentStatus:fullyPaid ? 'pago' : (scheduleMode !== 'unica' ? 'parcelado' : status), paymentDate:fullyPaid || status === 'pago' ? (source.payment_date || source.signal_date || '') : '',
    invoiceIssuancePercent:Math.min(100, money(source.invoice_issuance_percent)), paymentType,
    insurance:paymentType === 'particular' ? '' : String(source.insurance || '').trim(),
    hospitalCost:money(source.hospital_cost), anesthesiaCost:money(source.anesthesia_cost), materialCost:money(source.material_cost), instrumentationCost:money(source.instrumentation_cost), prosthesisCost:money(source.prosthesis_cost), otherCosts:money(source.other_costs), thirdPartyPassthroughValue:money(source.third_party_passthrough_value),
    signalAmount, signalDate:signalAmount > 0 ? (source.signal_date || '') : '', signalPaymentMethod:signalAmount > 0 ? (source.signal_payment_method || 'pix') : '',
  }
}

function parseAppointmentId(value) {
  const match = /^(consultation|surgery):([0-9a-f-]{20,})$/i.exec(String(value || ''))
  return match ? { type:match[1], id:match[2] } : null
}

function agendaEvents(data, today) {
  return buildAgendaEvents({ consultations:data.consultations, surgeries:data.surgeries, tasks:data.tasks, opps:data.opps, procedures:data.procedures, today })
}

function publicAgendaEvent(event) {
  return { id:event.id, type:event.type, date:event.date, startTime:event.startTime || null, durationMinutes:event.durationMinutes, title:event.title, subtitle:event.subtitle, patientName:event.patientName || null, status:event.status, confirmationStatus:event.record?.confirmationStatus || event.record?.confirmation_status || null, source:event.source }
}

function findAvailableAgendaSlots(data, args, today) {
  const start = validateRange(args.start_date, args.end_date)
  const duration = boundedInteger(args.duration_minutes, 60, 15, 720)
  const dayStart = parseClock(args.day_start)
  const dayEnd = parseClock(args.day_end)
  if (dayStart === null || dayEnd === null || dayEnd <= dayStart) throw new AssistantError(400, 'INVALID_TIME_RANGE', 'Horário de atendimento inválido.')
  const wantedType = args.appointment_type === 'surgery' ? 'surgery' : 'consultation'
  const events = agendaEvents(data, today).filter(event => event.date >= start.startDate && event.date <= start.endDate && event.startTime)
  const slots = []
  for (let date = start.startDate; date <= start.endDate; date = addAgendaDays(date, 1)) {
    const dateEvents = events.filter(event => event.date === date)
    for (let minute = dayStart; minute + duration <= dayEnd; minute += 30) {
      const overlaps = dateEvents.some(event => {
        const eventStart = parseClock(event.startTime) ?? 0
        const eventEnd = eventStart + Math.max(15, Number(event.durationMinutes) || (event.type === 'surgery' ? 180 : 60))
        return minute < eventEnd && eventStart < minute + duration
      })
      if (!overlaps && new Date(`${date}T12:00:00Z`).getUTCDay() !== 0 && new Date(`${date}T12:00:00Z`).getUTCDay() !== 6) slots.push({ date, startTime:clock(minute), durationMinutes:duration, appointmentType:wantedType })
      if (slots.length >= boundedInteger(args.limit, 10, 1, 30)) return { period:`${start.startDate}/${start.endDate}`, slots, recordCount:slots.length }
    }
  }
  return { period:`${start.startDate}/${start.endDate}`, slots, recordCount:slots.length }
}

function prepareAgendaAction(name, args) {
  const available = AGENDA_WRITABLE_ACTIONS.has(name)
  const action = { action:name, available, confirmationRequired:available, confirmationToken:null, status:available ? 'pending_confirmation' : 'unavailable', details:{ ...args } }
  delete action.details.confirmation_token
  if (args.confirmation_token) return { ...action, confirmationToken:String(args.confirmation_token), status:'confirmation_token_received', message:'A execução depende da confirmação validada pela interface da agenda.' }
  return { ...action, message:available ? 'Ação preparada. Mostre os detalhes ao usuário e solicite confirmação explícita antes de executar.' : 'Essa ação ainda não está disponível porque depende de uma integração ou tabela adicional.' }
}

function getCrmOpportunities(data, args) {
  const patient = foldAgendaText(args.patient_name)
  const stage = String(args.stage || '').trim()
  const status = ['aberto', 'ganho', 'perdido', 'arquivado'].includes(args.status) ? args.status : 'all'
  const filtered = (data.opps || [])
    .filter(item => status === 'all' || item.status === status)
    .filter(item => !stage || item.stage === stage)
    .filter(item => !patient || foldAgendaText(`${item.title} ${item.patient}`).includes(patient))
    .sort((a, b) => String(a.nextActionDue || '').localeCompare(String(b.nextActionDue || '')))
  const limit = boundedInteger(args.limit, 20, 1, 50)
  return {
    opportunities:filtered.slice(0, limit).map(item => ({ id:item.id, title:item.title, patientName:item.patient || null, stage:item.stage, status:item.status, value:Number(item.value || 0), nextAction:item.nextAction || null, nextActionDue:item.nextActionDue || null })),
    recordCount:filtered.length,
  }
}

function foldAgendaText(value) { return String(value || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLocaleLowerCase('pt-BR').trim() }
function isOptionalLedgerSchemaError(error) { return ['42P01', '42703', 'PGRST204', 'PGRST205'].includes(String(error?.code || '')) }
function parseClock(value) { const match = /^(\d{1,2}):(\d{2})$/.exec(String(value || '')); if (!match || Number(match[1]) > 23 || Number(match[2]) > 59) return null; return Number(match[1]) * 60 + Number(match[2]) }
function clock(minutes) { return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}` }
function addAgendaDays(iso, count) { const date = new Date(`${iso}T12:00:00Z`); date.setUTCDate(date.getUTCDate() + count); return date.toISOString().slice(0, 10) }

export function sanitizeLegacyFinancialData(payload) {
  const normalized = normalizeData(payload)
  return {
    ...normalized,
    surgeries:normalized.surgeries.map(item => ({ ...item, patient:'', notes:'' })),
    consultations:normalized.consultations.map(item => ({ ...item, patient:'' })),
    productSales:normalized.productSales.map(item => ({ ...item, patientName:'' })),
    extraRevenues:normalized.extraRevenues.map(item => ({ ...item, description:'' })),
    expenses:normalized.expenses.map(item => ({ ...item, description:'' })),
    assets:normalized.assets.map(item => ({ ...item, name:'', notes:'' })),
    liabilities:normalized.liabilities.map(item => ({ ...item, name:'', notes:'' })),
    recurrences:[],
  }
}

export function mapFinancialRows(rows = {}) {
  const activeRows = key => (rows[key] || []).filter(item => !item.archived_at)
  return {
    procedures:activeRows('procedures').map(item => ({
      id:item.id,
      name:item.name || 'Sem procedimento',
      price:number(item.price),
      durationHours:number(item.duration_hours),
      chartAccountId:item.chart_account_id || null,
    })),
    products:activeRows('products').map(item => ({
      id:item.id,
      name:item.name || 'Sem produto',
      category:item.category || 'outros',
      purchasePrice:number(item.purchase_price),
      salePrice:number(item.sale_price),
      stock:number(item.opening_stock),
      active:item.active !== false,
    })),
    surgeries:activeRows('surgeries').map(item => ({
      id:item.id,
      patient:'',
      procedureId:item.procedure_id || '',
      totalValue:number(item.total_value),
      signalAmount:number(item.signal_amount),
      signalDate:item.signal_date || '',
      signalPaymentMethod:item.signal_payment_method || 'pix',
      receiptSettlements:item.receipt_settlements || {},
      date:item.date || '',
      competenceDate:item.competence_date || item.date || '',
      dueDate:item.due_date || item.date || '',
      paymentMethod:item.payment_method || 'pix',
      paymentStatus:item.payment_status || 'pendente',
      paymentDate:item.payment_date || '',
      hospitalCost:number(item.hospital_cost),
      anesthesiaCost:number(item.anesthesia_cost),
      materialCost:number(item.material_cost),
      instrumentationCost:number(item.instrumentation_cost),
      prosthesisCost:number(item.prosthesis_cost),
      otherCosts:number(item.other_costs),
      invoiceIssuancePercent:number(item.invoice_issuance_percent),
      invoiceTaxRate:number(item.invoice_tax_rate ?? item.invoice_issuance_percent),
      invoiceTaxAmount:item.invoice_tax_amount == null ? null : number(item.invoice_tax_amount),
      costSettlements:item.cost_settlements || {},
    })),
    consultations:activeRows('consultations').map(item => ({
      id:item.id,
      patient:'',
      date:item.date || '',
      competenceDate:item.competence_date || item.date || '',
      dueDate:item.due_date || item.forecast_payment_date || item.date || '',
      consultationType:item.consultation_type || 'avaliacao',
      value:number(item.value),
      receiptSettlements:item.receipt_settlements || {},
      paymentType:item.payment_type || 'particular',
      paymentMethod:item.payment_method || 'pix',
      invoiceIssuancePercent:number(item.invoice_issuance_percent),
      invoiceTaxRate:number(item.invoice_tax_rate ?? item.invoice_issuance_percent),
      invoiceTaxAmount:item.invoice_tax_amount == null ? null : number(item.invoice_tax_amount),
      insurance:item.insurance || '',
      paymentStatus:item.payment_status || 'pendente',
      forecastPaymentDate:item.forecast_payment_date || '',
      paymentDate:item.payment_date || '',
      costSettlements:item.cost_settlements || {},
    })),
    productSales:activeRows('product_sales').map(item => ({
      id:item.id,
      productId:item.product_id,
      quantity:number(item.quantity),
      unitValue:number(item.unit_value),
      totalValue:number(item.total_value),
      saleDate:item.sale_date || '',
      competenceDate:item.competence_date || item.sale_date || '',
      dueDate:item.due_date || item.sale_date || '',
      receivedDate:item.received_date || '',
      paymentStatus:item.status || 'legacy_unverified',
      paymentMethod:item.payment_method || 'pix',
    })),
    productPurchases:activeRows('product_purchases').map(item => ({
      id:item.id,
      productId:item.product_id,
      quantity:number(item.quantity),
      totalValue:number(item.total_value),
      purchaseDate:item.purchase_date || '',
    })),
    extraRevenues:activeRows('extra_revenues').map(item => ({
      id:item.id,
      description:'',
      category:item.category || 'outras_receitas',
      chartAccountId:item.chart_account_id || null,
      value:number(item.value),
      date:item.date || '',
      receivedDate:item.received_date || '',
      status:item.status || 'recebido',
      receiptMatch:item.receipt_match || null,
    })),
    expenses:activeRows('expenses').map(item => ({
      id:item.id,
      description:'',
      category:item.category || 'outros',
      chartAccountId:item.chart_account_id || null,
      value:number(item.value),
      dueDate:item.due_date || '',
      paymentDate:item.payment_date || '',
      status:item.status || 'aberto',
    })),
    expenseCandidates:activeRows('expenses').map(item => ({
      id:item.id,
      description:item.description || '',
      category:item.category || 'outros',
      amount:number(item.value),
      dueDate:item.due_date || '',
      competenceDate:item.competence_date || item.due_date || '',
      paymentDate:item.payment_date || '',
      paymentMethod:item.payment_method || '',
      status:item.status || 'aberto',
      supplierName:item.supplier_name || item.supplier || '',
    })),
    assets:activeRows('assets').map(item => ({
      id:item.id,
      name:'',
      category:item.category || 'banco',
      value:number(item.value),
    })),
    liabilities:activeRows('liabilities').map(item => ({
      id:item.id,
      name:'',
      category:item.category || 'outros',
      value:number(item.value),
    })),
    goals:activeRows('goals').map(item => ({
      id:item.id,
      name:item.name || `Meta de ${item.metric || 'resultado'}`,
      metric:item.metric || 'faturamento',
      target:number(item.target),
      period:item.period || 'mensal',
      dueDate:item.due_date || '',
    })),
    recurrences:(rows.recorrencias || []).map(item => ({
      id:item.id,
      tipo:item.tipo,
      descricao:'',
      valor:number(item.valor),
      categoria:item.categoria || 'outros',
      chartAccountId:item.chart_account_id || null,
      frequencia:item.frequencia || 'mensal',
      diaExecucao:number(item.dia_execucao),
      dataInicio:item.data_inicio || '',
      dataFim:item.data_fim || '',
      autoMarkAsPaid:Boolean(item.auto_mark_as_paid),
      ativo:item.ativo !== false,
    })),
    chartAccounts:(rows.chart_accounts || []).map(item => ({
      id:item.id,
      parentId:item.parent_id || null,
      code:item.code || '',
      name:item.name || '',
      nodeType:item.node_type || 'account',
      nature:item.nature || 'unclassified',
      dreSection:item.dre_section || 'unclassified',
      systemKey:item.system_key || '',
      isActive:item.is_active !== false,
      sortOrder:number(item.sort_order),
    })),
  }
}

export function executeFinancialTool(name, rawArgs, data, currentDate = saoPauloDate()) {
  const args = rawArgs && typeof rawArgs === 'object' ? rawArgs : {}
  switch (name) {
    case 'get_financial_summary':
      return getFinancialSummary(data, validateRange(args.start_date, args.end_date))
    case 'compare_financial_periods':
      return compareFinancialPeriods(data, args)
    case 'get_expense_breakdown':
      return getExpenseBreakdown(data, args)
    case 'get_procedure_performance':
      return getProcedurePerformance(data, args)
    case 'get_product_performance':
      return getProductPerformance(data, args)
    case 'get_open_obligations':
      return getOpenObligations(data, args, currentDate)
    case 'get_open_receivables':
      return getOpenReceivables(data, args)
    case 'get_receivable_details':
      return getReceivableDetails(data, args)
    case 'get_expense_candidates':
      return getExpenseCandidates(data, args)
    case 'get_goal_progress':
      return getGoalProgress(data, args)
    case 'get_forecast':
      return getForecast(data)
    case 'simulate_price_change':
      return simulatePriceChange(data, args)
    case 'simulate_surgeries_needed':
      return simulateSurgeriesNeeded(data, args)
    case 'get_prioritized_recommendations':
      return getPrioritizedRecommendations(data, args)
    default:
      throw new AssistantError(400, 'UNKNOWN_TOOL', 'Ferramenta financeira não permitida.')
  }
}

export function extractResponseText(payload) {
  if (typeof payload?.output_text === 'string' && payload.output_text.trim()) return payload.output_text.trim()
  return (Array.isArray(payload?.output) ? payload.output : [])
    .flatMap(item => Array.isArray(item?.content) ? item.content : [])
    .filter(block => (block?.type === 'output_text' || block?.type === 'text') && block.text)
    .map(block => block.text)
    .join('\n')
    .trim()
}

export function findFunctionCalls(payload) {
  return (Array.isArray(payload?.output) ? payload.output : []).filter(item => item?.type === 'function_call')
}

export function parseFunctionArguments(value) {
  try {
    const parsed = JSON.parse(value || '{}')
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('invalid')
    return parsed
  } catch {
    throw new AssistantError(400, 'INVALID_TOOL_ARGUMENTS', 'A IA gerou filtros inválidos para a consulta.')
  }
}

export function saoPauloDate(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone:'America/Sao_Paulo', year:'numeric', month:'2-digit', day:'2-digit',
  }).formatToParts(now)
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]))
  return `${values.year}-${values.month}-${values.day}`
}

function getFinancialSummary(data, range) {
  const metrics = buildMetrics(data, { startDate:range.startDate, endDate:range.endDate, balanceDate:range.endDate })
  const position = buildMetrics(data, { balanceDate:range.endDate })
  const result = metricsSummary(metrics)
  const receivablesOpen = money(position.receivablesOpenTotal)
  const payablesOpen = money(position.payablesOpenTotal)
  const cashBalance = money(position.cashBalance)
  const projectedBalance = money(position.prediction)
  return {
    period:periodLabel(range),
    ...result,
    cashBalance,
    cashPositionDate:range.endDate,
    projectedBalance,
    cashPosition:{
      asOf:range.endDate,
      realizedBalance:cashBalance,
      receivablesOpen,
      payablesOpen,
      projectedBalance,
      formula:`${cashBalance} + ${receivablesOpen} - ${payablesOpen} = ${projectedBalance}`,
      receivablesBreakdown:aggregateOpenItems(position.accountsReceivable),
      payablesBreakdown:aggregateOpenItems(position.accountsPayable),
    },
    recordCount:countMetricsRecords(metrics),
  }
}

function aggregateOpenItems(items = []) {
  const grouped = new Map()
  for (const item of items) {
    const key = item.source || item.category || 'outros'
    const current = grouped.get(key) || { source:key, total:0, count:0 }
    current.total += number(item.value)
    current.count += 1
    grouped.set(key, current)
  }
  return [...grouped.values()].sort((a, b) => b.total - a.total).map(item => ({ ...item, total:money(item.total) }))
}

function compareFinancialPeriods(data, args) {
  const current = validateRange(args.current_start, args.current_end)
  const comparison = validateRange(args.comparison_start, args.comparison_end)
  const currentMetrics = buildMetrics(data, { startDate:current.startDate, endDate:current.endDate, balanceDate:current.endDate })
  const comparisonMetrics = buildMetrics(data, { startDate:comparison.startDate, endDate:comparison.endDate, balanceDate:comparison.endDate })
  const currentSummary = metricsSummary(currentMetrics)
  const comparisonSummary = metricsSummary(comparisonMetrics)
  return {
    current:{ period:periodLabel(current), ...currentSummary },
    comparison:{ period:periodLabel(comparison), ...comparisonSummary },
    variation:{
      revenuePercent:percentChange(currentSummary.revenue, comparisonSummary.revenue),
      expensesPercent:percentChange(currentSummary.totalExpenses, comparisonSummary.totalExpenses),
      netProfitPercent:percentChange(currentSummary.netProfit, comparisonSummary.netProfit),
      cashFlowPercent:percentChange(currentSummary.cashFlow, comparisonSummary.cashFlow),
    },
    recordCount:countMetricsRecords(currentMetrics) + countMetricsRecords(comparisonMetrics),
  }
}

function getExpenseBreakdown(data, args) {
  const range = validateRange(args.start_date, args.end_date)
  const status = ['all', 'open', 'paid'].includes(args.status) ? args.status : 'all'
  const limit = boundedInteger(args.limit, 10, 1, 20)
  const filteredData = status === 'all' ? data : {
    ...data,
    expenses:(data.expenses || []).filter(item => status === 'paid' ? item.status === 'pago' : !['pago', 'cancelado'].includes(item.status)),
    recurrences:(data.recurrences || []).filter(item => status === 'paid' ? item.autoMarkAsPaid : !item.autoMarkAsPaid),
  }
  const metrics = buildMetrics(filteredData, { startDate:range.startDate, endDate:range.endDate, balanceDate:range.endDate })
  const categories = Object.entries(metrics.expensesByCategory)
    .map(([category, total]) => ({ category, total:money(total) }))
    .sort((a, b) => b.total - a.total)
  const grandTotal = categories.reduce((sum, item) => sum + item.total, 0)
  return {
    period:periodLabel(range),
    status,
    total:money(grandTotal),
    categories:categories.slice(0, limit).map(item => ({
      ...item,
      sharePercent:grandTotal > 0 ? percent(item.total / grandTotal) : 0,
    })),
    recordCount:categories.length,
  }
}

function getProcedurePerformance(data, args) {
  const range = validateRange(args.start_date, args.end_date)
  const limit = boundedInteger(args.limit, 10, 1, 20)
  const metrics = buildMetrics(data, { startDate:range.startDate, endDate:range.endDate, balanceDate:range.endDate })
  const needle = normalizeText(args.procedure_name)
  let items = metrics.byProcedure.map(item => ({
    name:item.name,
    surgeries:item.count,
    revenue:money(item.revenue),
    costs:money(item.revenue - item.profit),
    profit:money(item.profit),
    marginPercent:item.revenue > 0 ? percent(item.profit / item.revenue) : 0,
    averageTicket:item.count > 0 ? money(item.revenue / item.count) : 0,
  }))
  if (needle) items = items.filter(item => normalizeText(item.name).includes(needle))
  return { period:periodLabel(range), procedures:items.slice(0, limit), recordCount:items.length }
}

function getProductPerformance(data, args) {
  const range = validateRange(args.start_date, args.end_date)
  const limit = boundedInteger(args.limit, 10, 1, 20)
  const metrics = buildMetrics(data, { startDate:range.startDate, endDate:range.endDate, balanceDate:range.endDate })
  const needle = normalizeText(args.product_name)
  let items = metrics.productsByPerformance.map(item => ({
    name:item.name,
    revenue:money(item.revenue),
    cost:money(item.cost),
    profit:money(item.profit),
    marginPercent:item.revenue > 0 ? percent(item.profit / item.revenue) : 0,
    soldQuantity:number(item.soldQty),
    stock:number(item.stock),
  }))
  if (needle) items = items.filter(item => normalizeText(item.name).includes(needle))
  return { period:periodLabel(range), products:items.slice(0, limit), recordCount:items.length }
}

function getOpenObligations(data, args, currentDate) {
  const range = validateRange(args.start_date, args.end_date)
  const kind = args.kind === 'payable' ? 'payable' : 'receivable'
  const limit = boundedInteger(args.limit, 20, 1, 50)
  const metrics = buildMetrics(data, { startDate:range.startDate, endDate:range.endDate, balanceDate:range.endDate })
  const source = kind === 'payable' ? metrics.accountsPayable : metrics.accountsReceivable
  const items = source
    .filter(item => item.dueDate >= range.startDate && item.dueDate <= range.endDate)
    .filter(item => !args.overdue_only || item.dueDate < currentDate)
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate))
    .map(item => ({
      source:item.source,
      category:item.category || 'outros',
      value:money(item.value),
      dueDate:item.dueDate,
      status:item.status,
    }))
  return {
    kind,
    period:periodLabel(range),
    overdueOnly:Boolean(args.overdue_only),
    total:money(items.reduce((sum, item) => sum + item.value, 0)),
    items:items.slice(0, limit),
    recordCount:items.length,
  }
}

function getOpenReceivables(data, args) {
  const patient = foldAgendaText(args.patient_name)
  const description = foldAgendaText(args.description_query)
  const sourceType = args.source_type === 'surgery' || args.source_type === 'consultation' ? args.source_type : 'all'
  const amount = args.amount == null ? null : Number(args.amount)
  const dueStart = args.due_start ? String(args.due_start) : null
  const dueEnd = args.due_end ? String(args.due_end) : null
  if (dueStart && !DATE_PATTERN.test(dueStart)) throw new AssistantError(400, 'INVALID_DUE_START', 'O vencimento inicial precisa estar no formato YYYY-MM-DD.')
  if (dueEnd && !DATE_PATTERN.test(dueEnd)) throw new AssistantError(400, 'INVALID_DUE_END', 'O vencimento final precisa estar no formato YYYY-MM-DD.')
  if (amount != null && (!Number.isFinite(amount) || amount < 0)) throw new AssistantError(400, 'INVALID_RECEIVABLE_AMOUNT', 'O valor informado precisa ser válido.')
  const filtered = (data.receivables || [])
    .filter(item => sourceType === 'all' || item.sourceType === sourceType)
    .filter(item => !patient || foldAgendaText(item.patientName).includes(patient))
    .filter(item => !description || foldAgendaText(item.description).includes(description))
    .filter(item => amount == null || Math.abs(Number(item.amount || 0) - amount) <= 0.01)
    .filter(item => !dueStart || String(item.dueDate || '') >= dueStart)
    .filter(item => !dueEnd || String(item.dueDate || '') <= dueEnd)
    .sort((a, b) => String(a.dueDate || '').localeCompare(String(b.dueDate || '')))
  const limit = boundedInteger(args.limit, 20, 1, 50)
  return {
    items:filtered.slice(0, limit),
    total:money(filtered.reduce((sum, item) => sum + Number(item.amount || 0), 0)),
    recordCount:filtered.length,
  }
}

function getReceivableDetails(data, args) {
  const patient = foldAgendaText(args.patient_name)
  const description = foldAgendaText(args.description_query)
  const sourceType = args.source_type === 'surgery' || args.source_type === 'consultation' ? args.source_type : 'all'
  const referenceDate = args.reference_date ? String(args.reference_date) : null
  const installmentNumber = args.installment_number == null ? null : Number(args.installment_number)
  if (referenceDate && !DATE_PATTERN.test(referenceDate)) throw new AssistantError(400, 'INVALID_REFERENCE_DATE', 'A data de referência precisa estar no formato YYYY-MM-DD.')
  if (installmentNumber != null && (!Number.isInteger(installmentNumber) || installmentNumber < 1)) throw new AssistantError(400, 'INVALID_INSTALLMENT_NUMBER', 'A parcela informada precisa ser um número inteiro positivo.')
  const filtered = (data.receivableDetails || [])
    .filter(item => sourceType === 'all' || item.sourceType === sourceType)
    .filter(item => !patient || foldAgendaText(item.patientName).includes(patient))
    .filter(item => !description || foldAgendaText(item.description).includes(description))
    .filter(item => !referenceDate || item.referenceDate === referenceDate)
    .map(item => installmentNumber == null ? item : { ...item, installments:item.installments.filter(installment => installment.installmentNumber === installmentNumber) })
    .filter(item => installmentNumber == null || item.installments.length > 0)
  const limit = boundedInteger(args.limit, 10, 1, 20)
  return { items:filtered.slice(0, limit), recordCount:filtered.length }
}

function getExpenseCandidates(data, args) {
  const query = foldAgendaText(args.description_query)
  const category = foldAgendaText(args.category)
  const status = args.status === 'aberto' || args.status === 'pago' || args.status === 'cancelado' ? args.status : 'all'
  const start = args.start_date ? String(args.start_date) : null
  const end = args.end_date ? String(args.end_date) : null
  if (start && !DATE_PATTERN.test(start)) throw new AssistantError(400, 'INVALID_EXPENSE_START', 'A data inicial precisa estar no formato YYYY-MM-DD.')
  if (end && !DATE_PATTERN.test(end)) throw new AssistantError(400, 'INVALID_EXPENSE_END', 'A data final precisa estar no formato YYYY-MM-DD.')
  const filtered = (data.expenseCandidates || [])
    .filter(item => status === 'all' || item.status === status)
    .filter(item => !query || foldAgendaText(`${item.description} ${item.supplierName}`).includes(query))
    .filter(item => !category || foldAgendaText(item.category).includes(category))
    .filter(item => !start || String(item.dueDate || '') >= start)
    .filter(item => !end || String(item.dueDate || '') <= end)
    .sort((a, b) => String(a.dueDate || '').localeCompare(String(b.dueDate || '')))
  const limit = boundedInteger(args.limit, 20, 1, 50)
  return { items:filtered.slice(0, limit), recordCount:filtered.length }
}

function getGoalProgress(data, args) {
  const range = validateRange(args.start_date, args.end_date)
  const limit = boundedInteger(args.limit, 10, 1, 20)
  const metrics = buildMetrics(data, { startDate:range.startDate, endDate:range.endDate, balanceDate:range.endDate })
  const needle = normalizeText(args.goal_name)
  let items = (metrics.goals || []).map(goal => {
    const current = {
      faturamento:metrics.grossRevenue,
      cirurgias:metrics.surgeriesCompleted,
      consultas:metrics.consultationsCompleted,
      lucro:metrics.netProfit,
      ticket_medio:metrics.averageTicket,
      fluxo_caixa:metrics.cashBalance,
    }[goal.metric] || 0
    const target = number(goal.target)
    return {
      name:goal.name,
      metric:goal.metric,
      period:goal.period,
      dueDate:goal.dueDate || null,
      current:money(current),
      target:money(target),
      gap:money(Math.max(0, target - current)),
      progressPercent:target > 0 ? percent(current / target) : 0,
    }
  })
  if (needle) items = items.filter(item => normalizeText(item.name).includes(needle))
  return { period:periodLabel(range), goals:items.slice(0, limit), recordCount:items.length }
}

function getForecast(data) {
  const currentDate = saoPauloDate()
  const currentMonthStart = `${currentDate.slice(0, 7)}-01`
  const currentMonth = buildMetrics(data, { startDate:currentMonthStart, endDate:currentDate, balanceDate:currentDate })
  const allTime = buildMetrics(data, { balanceDate:currentDate })
  const monthKeys = Object.keys({ ...allTime.revenueByMonth, ...allTime.expenseByMonth }).sort()
  const months = monthKeys.map(key => ({
    revenue:number(allTime.revenueByMonth[key]),
    expenses:number(allTime.expenseByMonth[key]),
  }))
  const recentThree = months.slice(-3)
  const recentSix = months.slice(-6)
  const nextMonthRevenue = blend(average(recentThree.map(item => item.revenue)), currentMonth.grossRevenue, 0.65)
  const nextMonthExpenses = blend(average(recentThree.map(item => item.expenses)), currentMonth.cashOut, 0.65)
  const nextYearRevenue = average(recentSix.map(item => item.revenue)) * 12
  const nextYearExpenses = average(recentSix.map(item => item.expenses)) * 12
  const recentDays = groupDaily(allTime.cashFlowEntries).slice(-14)
  const nextDayRevenue = average(recentDays.map(item => item.revenue))
  const nextDayExpenses = average(recentDays.map(item => item.expenses))
  return {
    generatedAt:currentDate,
    methodology:'Médias móveis recentes combinadas com o desempenho do período atual.',
    nextDay:moneyObject({ revenue:nextDayRevenue, expenses:nextDayExpenses, netProfit:nextDayRevenue - nextDayExpenses }),
    nextMonth:moneyObject({ revenue:nextMonthRevenue, expenses:nextMonthExpenses, netProfit:nextMonthRevenue - nextMonthExpenses }),
    nextYear:moneyObject({ revenue:nextYearRevenue, expenses:nextYearExpenses, netProfit:nextYearRevenue - nextYearExpenses }),
    recordCount:(data.surgeries || []).length + (data.consultations || []).length + (data.expenses || []).length,
  }
}

function simulationBase(data, range, procedureName) {
  const metrics = buildMetrics(data, { startDate:range.startDate, endDate:range.endDate, balanceDate:range.endDate })
  const needle = normalizeText(procedureName)
  const procedures = metrics.byProcedure.filter(item => !needle || normalizeText(item.name).includes(needle))
  const surgeries = procedures.reduce((sum, item) => sum + number(item.count), 0)
  const revenue = procedures.reduce((sum, item) => sum + number(item.revenue), 0)
  const profit = procedures.reduce((sum, item) => sum + number(item.profit), 0)
  if (needle && procedures.length === 0) throw new AssistantError(400, 'PROCEDURE_NOT_FOUND', 'Não encontrei esse procedimento no período informado.')
  return {
    period:periodLabel(range),
    subject:procedureName || 'todas as cirurgias',
    surgeries,
    revenue:money(revenue),
    profit:money(profit),
    averageTicket:surgeries > 0 ? money(revenue / surgeries) : 0,
    profitPerSurgery:surgeries > 0 ? money(profit / surgeries) : 0,
    marginPercent:revenue > 0 ? percent(profit / revenue) : 0,
    recordCount:procedures.length,
  }
}

function simulatePriceChange(data, args) {
  const range = validateRange(args.start_date, args.end_date)
  const base = simulationBase(data, range, args.procedure_name)
  const priceChangePercent = number(args.price_change_percent)
  const volumeChangePercent = number(args.volume_change_percent)
  const priceFactor = 1 + priceChangePercent / 100
  const volumeFactor = 1 + volumeChangePercent / 100
  const scenario = {
    surgeries:money(base.surgeries * volumeFactor),
    revenue:money(base.revenue * priceFactor * volumeFactor),
    profit:money(base.profit * volumeFactor + base.revenue * (priceFactor - 1) * volumeFactor),
    averageTicket:money(base.averageTicket * priceFactor),
  }
  return {
    simulation:'price_change',
    period:base.period,
    subject:base.subject,
    baseline:base,
    assumptions:{ priceChangePercent, volumeChangePercent, costsHeldConstant:true },
    scenario,
    delta:{ revenue:money(scenario.revenue - base.revenue), profit:money(scenario.profit - base.profit) },
    recordCount:base.recordCount,
  }
}

function simulateSurgeriesNeeded(data, args) {
  const range = validateRange(args.start_date, args.end_date)
  const targetProfit = args.target_profit == null ? null : number(args.target_profit)
  const targetRevenue = args.target_revenue == null ? null : number(args.target_revenue)
  if (targetProfit == null && targetRevenue == null) {
    throw new AssistantError(400, 'INVALID_SIMULATION_TARGET', 'Informe uma meta de lucro ou de receita para a simulação.')
  }
  const base = simulationBase(data, range, args.procedure_name)
  const target = targetProfit != null ? targetProfit : targetRevenue
  const current = targetProfit != null ? base.profit : base.revenue
  const perSurgery = targetProfit != null ? base.profitPerSurgery : base.averageTicket
  if (perSurgery <= 0) throw new AssistantError(400, 'INSUFFICIENT_SIMULATION_DATA', 'Não há margem positiva ou ticket médio suficiente para calcular essa meta.')
  const additional = Math.max(0, Math.ceil((target - current) / perSurgery))
  return {
    simulation:'surgeries_needed',
    period:base.period,
    subject:base.subject,
    targetType:targetProfit != null ? 'profit' : 'revenue',
    target:money(target),
    baseline:{ surgeries:base.surgeries, revenue:base.revenue, profit:base.profit },
    economicsPerSurgery:{ revenue:base.averageTicket, profit:base.profitPerSurgery, marginPercent:base.marginPercent },
    additionalSurgeries:additional,
    projected:{ surgeries:base.surgeries + additional, revenue:money(base.revenue + additional * base.averageTicket), profit:money(base.profit + additional * base.profitPerSurgery) },
    assumption:'Cada nova cirurgia repete o ticket e a margem média observados no período; custos variáveis não foram alterados.',
    recordCount:base.recordCount,
  }
}

function getPrioritizedRecommendations(data, args) {
  const range = validateRange(args.start_date, args.end_date)
  const limit = boundedInteger(args.limit, 5, 1, 5)
  const metrics = buildMetrics(data, { startDate:range.startDate, endDate:range.endDate, balanceDate:range.endDate })
  const recommendations = []
  const procedures = [...metrics.byProcedure].sort((a, b) => number(b.profit) - number(a.profit))
  const topProcedure = procedures[0]
  if (topProcedure && number(topProcedure.count) > 0) {
    recommendations.push({
      priority:'alta', action:`Priorizar ${topProcedure.name} na agenda`, impactType:'profit',
      estimatedImpact:money(number(topProcedure.profit) / number(topProcedure.count)),
      impactUnit:'por cirurgia adicional', assumption:'impacto estimado pela margem média observada no período',
      reason:`É o procedimento com maior lucro acumulado: ${money(topProcedure.profit)} em ${number(topProcedure.count)} cirurgia(s).`,
      evidence:{ period:periodLabel(range), surgeries:number(topProcedure.count), revenue:money(topProcedure.revenue), profit:money(topProcedure.profit), marginPercent:topProcedure.revenue > 0 ? percent(topProcedure.profit / topProcedure.revenue) : 0 },
    })
  }
  const expenseEntries = Object.entries(metrics.expensesByCategory || {}).sort((a, b) => number(b[1]) - number(a[1]))
  if (expenseEntries[0] && number(expenseEntries[0][1]) > 0) {
    const saving = money(number(expenseEntries[0][1]) * 0.1)
    recommendations.push({
      priority:'alta', action:`Revisar a categoria de despesas ${expenseEntries[0][0]}`, impactType:'profit',
      estimatedImpact:saving, impactUnit:'potencial mensal se reduzir 10%', assumption:'estimativa de economia de 10%, não uma garantia',
      reason:`É a maior categoria do período, com ${money(expenseEntries[0][1])}.`,
      evidence:{ period:periodLabel(range), category:expenseEntries[0][0], total:money(expenseEntries[0][1]) },
    })
  }
  const openPayables = number(metrics.payablesOpenTotal)
  if (openPayables > 0) recommendations.push({
    priority:'media', action:'Renegociar e calendarizar contas a pagar em aberto', impactType:'cash',
    estimatedImpact:money(openPayables), impactUnit:'caixa protegido', assumption:'valor bruto em aberto; não representa economia',
    reason:'Há compromissos em aberto que pressionam o caixa projetado.', evidence:{ period:periodLabel(range), openPayables:money(openPayables) },
  })
  const lowestMargin = [...procedures].filter(item => number(item.revenue) > 0).sort((a, b) => number(a.profit) / number(a.revenue) - number(b.profit) / number(b.revenue))[0]
  if (lowestMargin && number(lowestMargin.profit) < 0) recommendations.push({
    priority:'alta', action:`Revisar preço e custos de ${lowestMargin.name}`, impactType:'risk',
    estimatedImpact:money(Math.abs(number(lowestMargin.profit))), impactUnit:'perda observada no período', assumption:'impacto histórico, não projeção futura',
    reason:'O procedimento apresentou lucro negativo no período.', evidence:{ period:periodLabel(range), surgeries:number(lowestMargin.count), revenue:money(lowestMargin.revenue), profit:money(lowestMargin.profit) },
  })
  return { period:periodLabel(range), recommendations:recommendations.slice(0, limit), recordCount:countMetricsRecords(metrics) }
}

function metricsSummary(metrics) {
  const totalExpenses = metrics.totalExpenses ?? (metrics.surgeryCostTotal + metrics.consultationCostTotal + metrics.productPurchaseTotal + metrics.operationalExpenses + metrics.taxExpenses)
  return {
    revenue:money(metrics.grossRevenue),
    surgeryRevenue:money(metrics.surgeryRevenue),
    consultationRevenue:money(metrics.consultationRevenue),
    productRevenue:money(metrics.productSalesRevenue),
    extraRevenue:money(metrics.extraRevenueTotal),
    totalExpenses:money(totalExpenses),
    netProfit:money(metrics.netProfit),
    netMarginPercent:metrics.grossRevenue > 0 ? percent(metrics.netProfit / metrics.grossRevenue) : 0,
    cashIn:money(metrics.cashIn),
    cashOut:money(metrics.cashOut),
    cashFlow:money(metrics.cashBalance),
    cashBalance:money(metrics.cashBalance),
    receivablesOpen:money(metrics.receivablesOpenTotal),
    payablesOpen:money(metrics.payablesOpenTotal),
    projectedBalance:money(metrics.prediction),
    surgeries:metrics.surgeriesCompleted,
    consultations:metrics.consultationsCompleted,
  }
}

function countMetricsRecords(metrics) {
  return metrics.entriesFinancial.length + metrics.exitsFinancial.length + metrics.accountsReceivable.length + metrics.accountsPayable.length
}

function validateRange(startDate, endDate) {
  if (!validDate(startDate) || !validDate(endDate)) {
    throw new AssistantError(400, 'INVALID_DATE_RANGE', 'Use datas válidas no formato YYYY-MM-DD.')
  }
  if (startDate > endDate) throw new AssistantError(400, 'INVALID_DATE_RANGE', 'A data inicial deve ser anterior à data final.')
  return { startDate, endDate }
}

function validDate(value) {
  if (!DATE_PATTERN.test(String(value || ''))) return false
  const date = new Date(`${value}T00:00:00Z`)
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value
}

function periodLabel(range) {
  return `${range.startDate}/${range.endDate}`
}

function percentChange(current, previous) {
  if (previous === 0) return current === 0 ? 0 : null
  return percent((current - previous) / Math.abs(previous))
}

function percent(value) {
  return Math.round((number(value) * 100 + Number.EPSILON) * 100) / 100
}

function money(value) {
  return Math.round((number(value) + Number.EPSILON) * 100) / 100
}

function moneyObject(value = {}) {
  return { revenue:money(value.revenue), expenses:money(value.expenses), netProfit:money(value.netProfit) }
}

function average(values) {
  const valid = values.filter(value => Number.isFinite(value))
  if (valid.length === 0) return 0
  return valid.reduce((sum, value) => sum + value, 0) / valid.length
}

function blend(baseValue, currentValue, currentWeight) {
  if (!baseValue && !currentValue) return 0
  if (!baseValue) return currentValue
  if (!currentValue) return baseValue
  return (baseValue * (1 - currentWeight)) + (currentValue * currentWeight)
}

function groupDaily(entries) {
  const grouped = {}
  for (const item of entries || []) {
    if (!item.date) continue
    if (!grouped[item.date]) grouped[item.date] = { date:item.date, revenue:0, expenses:0 }
    if (item.type === 'entrada') grouped[item.date].revenue += number(item.value)
    if (item.type === 'saida') grouped[item.date].expenses += number(item.value)
  }
  return Object.values(grouped).sort((a, b) => a.date.localeCompare(b.date))
}

function number(value) {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : 0
}

function boundedInteger(value, fallback, min, max) {
  const parsed = Number.parseInt(value, 10)
  if (!Number.isFinite(parsed)) return fallback
  return Math.min(max, Math.max(min, parsed))
}

function normalizeText(value) {
  return String(value || '').trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
}

function dateProperty(description) {
  return { type:'string', pattern:'^\\d{4}-\\d{2}-\\d{2}$', description:`${description} Formato YYYY-MM-DD.` }
}

function dateRangeProperties() {
  return {
    start_date:dateProperty('Data inicial inclusiva.'),
    end_date:dateProperty('Data final inclusiva.'),
  }
}

function tool(name, description, properties, required) {
  return {
    type:'function',
    name,
    description,
    strict:true,
    parameters:{ type:'object', properties, required, additionalProperties:false },
  }
}
