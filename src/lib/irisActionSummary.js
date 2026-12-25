// Traduz a ação que a Íris preparou para o que a pessoa precisa conferir antes de
// confirmar. Só apresenta: o que é executado continua sendo `action.details`.
const ACTION_LABELS = {
  create_appointment:'Criar compromisso', reschedule_appointment:'Reagendar compromisso', cancel_appointment:'Cancelar compromisso', confirm_appointment:'Confirmar compromisso',
  block_schedule_time:'Bloquear horário', send_appointment_reminder:'Enviar lembrete', register_receipt:'Registrar recebimento', register_payment:'Registrar pagamento',
  mark_installment_paid:'Marcar parcela como paga', reverse_receipt:'Estornar recebimento', create_expense:'Criar despesa', update_expense:'Corrigir despesa', cancel_expense:'Cancelar despesa',
  move_opportunity_stage:'Mover oportunidade', create_followup_task:'Criar follow-up',
}

const FIELD_LABELS = {
  appointment_type:'Tipo', patient_name:'Paciente', date:'Data', start_time:'Horário', duration_minutes:'Duração', consultation_type:'Tipo de consulta', procedure_name:'Procedimento',
  create_procedure_if_missing:'Cadastrar o procedimento se não existir', notes:'Observações', source_type:'Origem', reference_date:'Data da consulta ou cirurgia', installment_number:'Parcela',
  amount:'Valor', received_date:'Recebido em', fees_amount:'Taxas', interest_amount:'Juros', discount_amount:'Desconto', description:'Descrição', category:'Categoria', due_date:'Vencimento',
  competence_date:'Competência', payment_date:'Pago em', payment_method:'Forma de pagamento', status:'Situação', supplier_name:'Fornecedor', reason:'Motivo', channel:'Canal', message:'Mensagem',
  stage:'Nova etapa', title:'Título',
}

const FINANCIAL_LABELS = {
  value:'Valor da consulta', total_value:'Valor da cirurgia', due_date:'Vencimento', payment_method:'Forma de pagamento', payment_status:'Pagamento', payment_date:'Recebido em',
  invoice_issuance_percent:'Nota fiscal', payment_type:'Atendimento', insurance:'Convênio', hospital_cost:'Hospital', anesthesia_cost:'Anestesia', material_cost:'Materiais',
  instrumentation_cost:'Instrumentadora', prosthesis_cost:'Prótese', other_costs:'Outros custos', third_party_passthrough_value:'Repasse direto', signal_amount:'Sinal', signal_date:'Data do sinal',
  signal_payment_method:'Forma do sinal', payment_mode:'Modo de pagamento', payment_schedule_mode:'Cronograma', mix_method_a:'Forma A', mix_method_b:'Forma B', mix_amount_a:'Valor A', mix_amount_b:'Valor B', payments:'Parcelas',
}

const VALUE_LABELS = {
  consultation:'Consulta', surgery:'Cirurgia', product_sale:'Venda de produto', extra_revenue:'Outra receita', avaliacao:'Avaliação', retorno:'Retorno', pix:'Pix', cartao:'Cartão', dinheiro:'Dinheiro',
  boleto:'Boleto', transferencia:'Transferência', pendente:'Pendente', pago:'Pago', aberto:'Em aberto', cancelado:'Cancelado', glosado:'Glosado', parcelado:'Parcelado', particular:'Particular',
  unimed:'Unimed', ipe:'IPE', outros_convenios:'Outros convênios', unico:'Uma forma', misto:'Duas formas', unica:'Uma data', duas_datas:'Duas datas', parcelas:'Parcelas', whatsapp:'WhatsApp', email:'E-mail',
}

// Só campos de escolha são traduzidos: o texto que a pessoa escreveu aparece como está.
const CHOICES = new Set(['appointment_type', 'consultation_type', 'source_type', 'payment_method', 'payment_status', 'payment_type', 'signal_payment_method', 'payment_mode', 'payment_schedule_mode', 'mix_method_a', 'mix_method_b', 'status', 'channel'])
const MONEY = /(^|_)(amount|value|cost|costs)(_|$)/
const HIDE_WHEN_ZERO = new Set(['fees_amount', 'interest_amount', 'discount_amount'])
const money = value => new Intl.NumberFormat('pt-BR', { style:'currency', currency:'BRL' }).format(Number(value) || 0).replace(/\u00a0/g, ' ')

export const formatDates = value => String(value ?? '').replace(/\b(\d{4})-(\d{2})-(\d{2})\b/g, '$3/$2/$1')
export const formatPeriod = value => String(value ?? '').split('/').map(formatDates).join(' a ')

export function actionLabel(action) { return ACTION_LABELS[action] || '' }

function formatValue(key, value) {
  if (typeof value === 'boolean') return value ? 'Sim' : 'Não'
  if (key === 'payments') return value.map(item => `${formatDates(item.date)}, ${VALUE_LABELS[item.method] || item.method}, ${money(item.amount)}`).join('; ')
  if (key === 'duration_minutes') return `${value} min`
  if (key === 'invoice_issuance_percent') return `${String(value).replace('.', ',')}%`
  if (typeof value === 'number') return MONEY.test(key) ? money(value) : String(value)
  if (CHOICES.has(key)) return VALUE_LABELS[value] || String(value)
  return formatDates(value)
}

const isEmpty = value => value == null || value === '' || (Array.isArray(value) && value.length === 0)
const isId = key => /(^|_)(id|token)$/.test(key)

function rowsOf(details, labels, prefix = '') {
  return Object.entries(details || {})
    .filter(([key, value]) => key !== 'financial' && !isId(key) && !isEmpty(value) && !(HIDE_WHEN_ZERO.has(key) && Number(value) === 0) && !(key === 'create_procedure_if_missing' && value === false))
    .sort(([a], [b]) => Number(b === 'patient_name') - Number(a === 'patient_name'))
    .map(([key, value]) => ({ key:`${prefix}${key}`, label:labels[key] || key.replaceAll('_', ' '), value:formatValue(key, value) }))
}

// A ação às vezes só traz o ID. Achamos o registro nos dados já carregados para
// a pessoa ver qual é; sem achar, devolvemos null e a tela avisa.
function findTarget(details, data) {
  const byId = (items, id) => (items || []).find(item => item?.id != null && String(item.id) === String(id))
  if (details.appointment_id) {
    // Mesmo formato que a agenda usa: `consultation:<id>` ou `surgery:<id>`.
    const [type, ...rest] = String(details.appointment_id).split(':')
    const list = { consultation:data?.consultations, surgery:data?.surgeries }[type]
    const item = byId(list, rest.join(':'))
    if (!item) return null
    return { label:VALUE_LABELS[type], value:[item.patient, item.date && formatDates(item.date), item.startTime && `às ${item.startTime}`].filter(Boolean).join(', ') }
  }
  if (details.expense_id) {
    const item = byId(data?.expenses, details.expense_id)
    if (!item) return null
    return { label:'Despesa atual', value:[item.description, money(item.value), item.dueDate && `vence em ${formatDates(item.dueDate)}`].filter(Boolean).join(', ') }
  }
  return null
}

export function describeAction(action, data) {
  const details = action?.details || {}
  const target = findTarget(details, data)
  const pointsToRecord = Boolean(details.appointment_id || details.expense_id || details.opportunity_id)
  return {
    title:actionLabel(action?.action) || 'Executar ação',
    rows:[...(target ? [{ key:'target', ...target }] : []), ...rowsOf(details, FIELD_LABELS), ...rowsOf(details.financial, FINANCIAL_LABELS, 'financial.')],
    unidentified:pointsToRecord && !target,
  }
}
