import XLSXStyle from 'xlsx-js-style'

// Planilha da lista de pacientes: só dados cadastrais. Anamnese, queixas e notas clínicas ficam de
// fora de propósito (dado sensível, LGPD/CFM).

const DATE_FORMAT = 'dd/mm/yyyy'

// Número de série do Excel: data de verdade (ordena e filtra), sem deslocar o dia pelo fuso.
function dateSerial(value) {
  const [, year, month, day] = /^(\d{4})-(\d{2})-(\d{2})/.exec(value || '') || []
  return year ? Date.UTC(Number(year), Number(month) - 1, Number(day)) / 86400000 + 25569 : ''
}

const optionLabel = (options, value) => (value ? options.find(option => option.v === value)?.l || value : '')

export function patientExportColumns({ sexOptions = [], civilOptions = [], includeConsent = false } = {}) {
  const text = (label, width, get) => ({ label, width, get:patient => String(get(patient) ?? '') })
  const date = (label, get) => ({ label, width:13, date:true, get:patient => dateSerial(get(patient)) })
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
  const columns = patientExportColumns(options)
  const sheet = XLSXStyle.utils.aoa_to_sheet([
    columns.map(column => column.label),
    ...patients.map(patient => columns.map(column => column.get(patient))),
  ])
  columns.forEach((column, index) => {
    const letter = XLSXStyle.utils.encode_col(index)
    sheet[`${letter}1`].s = { font:{ bold:true, color:{ rgb:'FFFFFF' } }, fill:{ fgColor:{ rgb:'1F4D3D' } }, alignment:{ vertical:'center' } }
    if (!column.date) return
    patients.forEach((_, row) => {
      const cell = sheet[`${letter}${row + 2}`]
      if (cell?.t === 'n') { cell.z = DATE_FORMAT; cell.s = { numFmt:DATE_FORMAT, alignment:{ horizontal:'left' } } }
    })
  })
  sheet['!cols'] = columns.map(column => ({ wch:column.width }))
  sheet['!autofilter'] = { ref:`A1:${XLSXStyle.utils.encode_col(columns.length - 1)}${patients.length + 1}` }
  const workbook = XLSXStyle.utils.book_new()
  XLSXStyle.utils.book_append_sheet(workbook, sheet, 'Pacientes')
  return workbook
}

export function exportPatientList(patients, { date, ...options }) {
  XLSXStyle.writeFile(createPatientListWorkbook(patients, options), `Pacientes_${date}.xlsx`)
}
