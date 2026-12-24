import { createListWorkbook, appendListSheet, downloadListWorkbook, textColumn, dateColumn, numberColumn } from './listWorkbook.js'
import { OUTCOMES } from './consultationConversion.js'

const person = [textColumn('Nome', 34, item => item.name), textColumn('Telefone', 18, item => item.phone)]

export function buildConversionWorkbook({ cohort, waiting, review }) {
  const workbook = createListWorkbook('Consulta e cirurgia', [
    ...person,
    dateColumn('1ª consulta', item => item.firstConsultation),
    dateColumn('Última consulta', item => item.lastConsultation),
    dateColumn('Cirurgia', item => item.surgery),
    textColumn('Dias até a cirurgia', 19, item => item.daysToSurgery ?? ''),
    textColumn('Situação', 18, item => OUTCOMES[item.outcome]),
  ], cohort)
  appendListSheet(workbook, 'Sem cirurgia', [
    ...person,
    dateColumn('Última consulta', item => item.lastConsultation),
    numberColumn('Dias desde a consulta', 22, item => item.daysSince),
  ], waiting)
  return appendListSheet(workbook, 'A conferir', [...person, textColumn('Motivo', 52, item => item.reason)], review)
}

export function exportConversion(lists, date) {
  downloadListWorkbook(buildConversionWorkbook(lists), 'da_consulta_a_cirurgia', date)
}
