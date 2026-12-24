import { createListWorkbook, dateColumn as date, downloadListWorkbook, optionLabel, textColumn as text } from './listWorkbook.js'

// Planilha da lista de pacientes: só dados cadastrais. Anamnese, queixas e notas clínicas ficam de
// fora de propósito (dado sensível, LGPD/CFM).

export function patientExportColumns({ sexOptions = [], civilOptions = [], includeConsent = false } = {}) {
  return [
    text('Nome', 34, p => p.full_name),
    text('CPF', 16, p => p.cpf),
    date('Nascimento', p => p.date_of_birth),
    text('Sexo', 12, p => optionLabel(sexOptions, p.sex)),
    text('Estado civil', 15, p => optionLabel(civilOptions, p.civil_status)),
    text('Profissão', 20, p => p.profession),
    text('Telefone', 18, p => p.phone),
    text('E-mail', 30, p => p.email),
    text('Contato de emergência', 26, p => p.emergency_contact_name),
    text('Telefone de emergência', 22, p => p.emergency_contact_phone),
    text('Endereço', 32, p => p.address_street),
    text('Número', 10, p => p.address_number),
    text('Complemento', 18, p => p.address_complement),
    text('Bairro', 20, p => p.address_district),
    text('Cidade', 20, p => p.address_city),
    text('UF', 6, p => p.address_state),
    text('CEP', 12, p => p.address_zip),
    date('Início', p => p.start_date),
    ...(includeConsent ? [text('TCLE', 12, p => (p.consent_signed ? 'Assinado' : 'Pendente')), date('Data do TCLE', p => p.consent_date)] : []),
    text('Status', 12, p => (p.active === false ? 'Arquivado' : 'Ativo')),
  ]
}

export function createPatientListWorkbook(patients, options) {
  return createListWorkbook('Pacientes', patientExportColumns(options), patients)
}

export function exportPatientList(patients, { date:day, ...options }) {
  downloadListWorkbook(createPatientListWorkbook(patients, options), 'Pacientes', day)
}
