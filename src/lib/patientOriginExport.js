import { createListWorkbook, appendListSheet, downloadListWorkbook, textColumn, dateColumn, moneyColumn, numberColumn } from './listWorkbook.js'
import { ORIGIN_CHANNELS, FOLLOWED_FOR, originLabel } from './patientOrigin.js'
import { sourceText } from './patientOriginMetrics.js'

const summaryColumns = (label, includeRevenue) => [
  textColumn(label, 30, row => row.label),
  numberColumn('Pessoas', 11, row => row.people),
  numberColumn('Consultaram', 13, row => row.consulted),
  numberColumn('Operaram', 11, row => row.operated),
  ...(includeRevenue ? [moneyColumn('Receita', row => row.revenue)] : []),
]

// Quatro abas com os mesmos números da tela. Valores só para quem pode vê-los.
export function buildPatientOriginWorkbook(summary, { includeRevenue }) {
  const missing = summary.missing.length ? [{ label:'Sem origem', people:summary.missing.length,
    consulted:summary.missing.filter(item => item.firstConsultation).length,
    operated:summary.missing.filter(item => item.firstSurgery).length,
    revenue:summary.missing.reduce((sum, item) => sum + item.revenue, 0) }] : []
  const workbook = createListWorkbook('Origem', summaryColumns('Origem', includeRevenue), [...summary.bySource, ...missing])
  appendListSheet(workbook, 'Quem indica', summaryColumns('Quem indicou', includeRevenue), summary.byReferrer)
  appendListSheet(workbook, 'Instagram', summaryColumns('Há quanto tempo segue', includeRevenue), summary.byFollowTime)
  appendListSheet(workbook, 'Pessoas', [
    textColumn('Nome', 34, item => item.name),
    textColumn('Telefone', 18, item => item.phone),
    textColumn('Situação', 12, item => (item.isPatient ? 'Paciente' : 'Lead')),
    dateColumn('Chegada', item => item.arrivedAt),
    textColumn('Como conheceu', 16, sourceText),
    textColumn('Detalhe', 22, item => item.sourceDetail),
    textColumn('Quem indicou', 30, item => item.referrerName),
    textColumn('Há quanto tempo segue', 22, item => originLabel(FOLLOWED_FOR, item.followedFor)),
    textColumn('Primeiro contato', 20, item => originLabel(ORIGIN_CHANNELS, item.channel)),
    dateColumn('1ª consulta', item => item.firstConsultation),
    dateColumn('1ª cirurgia', item => item.firstSurgery),
    dateColumn('1º procedimento', item => item.firstProcedure),
    ...(includeRevenue ? [moneyColumn('Receita', item => item.revenue)] : []),
  ], summary.cohort)
  return workbook
}

export function exportPatientOrigins(summary, { includeRevenue, date }) {
  downloadListWorkbook(buildPatientOriginWorkbook(summary, { includeRevenue }), 'origem_dos_pacientes', date)
}
