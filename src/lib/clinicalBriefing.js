import { isMemedDocument } from './memedDocumentState.js'

// Resumo que a Íris mostra antes da consulta. É montado aqui no navegador, com
// o que a ficha já carregou: nada do prontuário é enviado para a IA ou para
// fora. Só repete o que está registrado; nunca sugere remédio, dose ou conduta.
export const PATIENT_FIELD_LABELS = { cpf:'CPF', date_of_birth:'data de nascimento', phone:'telefone com DDD', email:'e-mail' }

const digits = value => String(value || '').replace(/\D/g, '')

export function missingPatientFields(patient = {}) {
  const missing = []
  if (digits(patient.cpf).length !== 11) missing.push('cpf')
  if (!/^\d{4}-\d{2}-\d{2}/.test(String(patient.date_of_birth || ''))) missing.push('date_of_birth')
  if (digits(patient.phone).length < 10) missing.push('phone')
  if (!String(patient.email || '').trim()) missing.push('email')
  return missing
}

function joinPt(values) {
  return values.length < 2 ? values.join('') : `${values.slice(0, -1).join(', ')} e ${values.at(-1)}`
}

function dayLabel(value) {
  const parsed = new Date(String(value).length === 10 ? `${value}T12:00:00` : value)
  return Number.isNaN(parsed.getTime()) ? '' : parsed.toLocaleDateString('pt-BR', { day:'2-digit', month:'2-digit', year:'numeric' })
}

function prescribedNames(document) {
  const data = document.document_data || {}
  const items = isMemedDocument(document) ? data.prescription?.items || [] : data.items || []
  return items.map(item => String(item.name || item.medication || '').trim()).filter(Boolean)
}

export function buildClinicalBriefing({ patient = {}, profile = null, profileStatus = 'ready', documents = [], pendingItems = [], nextAppointment = null, loading = false, incomplete = false, omitAlerts = false }) {
  const items = []
  const add = (id, tone, title, detail = '', tab = '') => items.push({ id, tone, title, detail, tab })

  if (!omitAlerts) {
    if (profileStatus === 'loading') add('allergies', 'neutral', 'Verificando alergias e medicamentos…')
    else if (profileStatus === 'error') add('allergies', 'danger', 'Não consegui ler as alergias', 'Confirme com o paciente antes de prescrever.', 'summary')
    else {
      if (profile?.allergies) add('allergies', 'danger', 'Alergia registrada', String(profile.allergies), 'summary')
      else add('allergies', 'neutral', 'Nenhuma alergia registrada', 'Vale perguntar e anotar na anamnese.', 'summary')
      if (profile?.current_medications) add('medications', 'warn', 'Medicamentos em uso', String(profile.current_medications))
    }
  }

  if (loading) add('history', 'neutral', 'Lendo receitas e retornos…')
  else if (incomplete) add('history', 'warn', 'Parte do histórico não carregou', 'Não dá para confirmar a última receita nem o retorno agora.')
  else {
    const last = documents
      .filter(document => isMemedDocument(document) || document.document_type === 'simple_prescription')
      .sort((left, right) => String(right.created_at || right.issue_date || '').localeCompare(String(left.created_at || left.issue_date || '')))[0]
    if (last) {
      const names = prescribedNames(last)
      const extra = names.length > 3 ? ` e mais ${names.length - 3}` : ''
      add('prescription', 'neutral', `Última receita em ${dayLabel(last.issue_date || last.created_at)}`, names.length > 3 ? `${names.slice(0, 3).join(', ')}${extra}` : joinPt(names), 'prescriptions')
    } else add('prescription', 'neutral', 'Nenhuma receita emitida ainda', '', 'prescriptions')

    const overdue = pendingItems.find(item => item.patientId === patient.id && item.kind === 'return')
    if (overdue) add('return', 'warn', `Retorno previsto para ${dayLabel(overdue.dueAt)} não foi marcado`, '', 'treatment')
    else if (nextAppointment?.occurredAt) add('return', 'ok', `Próximo compromisso em ${dayLabel(nextAppointment.occurredAt)}`, nextAppointment.label || '')
  }

  const missing = missingPatientFields(patient).map(field => PATIENT_FIELD_LABELS[field])
  if (missing.length) add('registration', 'warn', `Falta no cadastro: ${joinPt(missing)}`, 'Esses dados são pedidos na hora de prescrever.')
  return items
}
