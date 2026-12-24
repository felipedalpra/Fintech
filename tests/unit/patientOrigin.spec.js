import { expect, test } from '@playwright/test'
import XLSX from 'xlsx-js-style'
import { EMPTY_ORIGIN, changeOrigin, matchReferrer, originRpcArgs, referrerOptions } from '../../src/lib/patientOrigin.js'
import { buildOriginPeople, summarizeOrigins } from '../../src/lib/patientOriginMetrics.js'
import { buildPatientOriginWorkbook } from '../../src/lib/patientOriginExport.js'
import { buildMetrics } from '../../src/financialMetrics.js'
import { canRoleAccess } from '../../src/lib/roleAccess.js'

const today = '2026-12-20'
const patient = (id, extra = {}) => ({ id, full_name:`Paciente ${id}`, phone:'', active:true, created_at:'2026-12-01T12:00:00Z', ...extra })
const surgery = (id, patientId, extra = {}) => ({ id, patientId, recordType:'surgery', date:'2026-12-10', totalValue:1000, paymentStatus:'pendente', ...extra })

const dataset = {
  patients:[
    patient('a'), patient('b'), patient('c'), patient('d', { created_at:'2026-01-05T12:00:00Z' }),
    patient('arquivado', { active:false }), patient('dra', { created_at:'2025-01-01T12:00:00Z' }),
  ],
  contacts:[{ id:'c1', full_name:'Lead um' }, { id:'c2', full_name:'Só conversa' }, { id:'c3', full_name:'Virou paciente', patient_id:'a' }],
  opportunities:[
    { id:'o1', contact_id:'c1', status:'aberto', created_at:'2026-12-05T12:00:00Z' },
    { id:'o2', contact_id:'c3', status:'aberto', created_at:'2026-11-20T12:00:00Z' },
    { id:'o3', contact_id:'c2', status:'arquivado', created_at:'2026-12-05T12:00:00Z' },
  ],
  origins:[
    { patient_id:'a', source:'indicacao', referred_by_patient_id:'dra' },
    { patient_id:'b', source:'indicacao', referred_by_name:'Dr. José' },
    { patient_id:'d', source:'indicacao', referred_by_name:'dr.  jose' },
    { patient_id:'c', source:'instagram', followed_for:'6_12m' },
    { contact_id:'c1', source:'instagram' },
  ],
}
const finance = {
  surgeries:[
    surgery('s1', 'a'), surgery('s2', 'a', { totalValue:500, date:'2026-12-12' }),
    surgery('s3', 'b', { paymentStatus:'cancelado' }), surgery('s4', 'c', { date:'2027-01-10' }),
    surgery('s5', 'd', { recordType:'procedure', totalValue:200 }),
  ],
  consultations:[{ id:'k1', patientId:'b', date:'2026-12-03', value:300, paymentStatus:'pago', paymentDate:'2026-12-03' }],
  extraRevenues:[{ id:'e1', patientId:'c', value:50, date:'2026-12-11', status:'recebido' }],
}
const people = buildOriginPeople(dataset, finance, { today })
const find = id => people.find(item => item.id === id)

test('pessoas: pacientes e leads, sem contar duas vezes quem converteu', () => {
  expect(people.map(item => item.id).sort()).toEqual(['a', 'b', 'c', 'c1', 'd', 'dra'])
  expect(find('a').arrivedAt).toBe('2026-11-20')
})

test('cancelado, futuro e procedimento não contam como cirurgia', () => {
  expect(find('a').firstSurgery).toBe('2026-12-10')
  expect(find('b').firstSurgery).toBe('')
  expect(find('c').firstSurgery).toBe('')
  expect(find('d')).toMatchObject({ firstSurgery:'', firstProcedure:'2026-12-10' })
})

test('receita por origem fecha com a receita do financeiro', () => {
  const total = summarizeOrigins(people).total.revenue
  expect(total).toBe(1000 + 500 + 300 + 50 + 200)
  const past = { ...finance, surgeries:finance.surgeries.filter(item => item.date <= today) }
  const metrics = buildMetrics({ procedures:[], products:[], productSales:[], productPurchases:[], expenses:[], recurrences:[], goals:[], ...past })
  expect(Object.values(metrics).includes(total) || Object.values(metrics.totals || {}).includes(total)).toBe(true)
})

test('origem, quem indica e tempo no Instagram somam a mesma turma', () => {
  const summary = summarizeOrigins(people)
  expect(summary.bySource.map(row => [row.key, row.people, row.consulted, row.operated])).toEqual([['indicacao', 3, 1, 1], ['instagram', 2, 0, 0]])
  expect(summary.bySource.reduce((sum, row) => sum + row.people, 0) + summary.missing.length).toBe(summary.cohort.length)
  expect(summary.missing.map(item => item.id)).toEqual(['dra'])
  // "Dr. José" e "dr.  jose" são a mesma pessoa; paciente aparece pelo nome do cadastro.
  expect(summary.byReferrer.map(row => [row.label, row.people, row.isPatient])).toEqual([['Dr. José', 2, false], ['Paciente dra', 1, true]])
  expect(summary.byFollowTime.filter(row => row.people).map(row => [row.label, row.people])).toEqual([['6 a 12 meses', 1], ['Não informado', 1]])
})

test('o período filtra pela chegada', () => {
  expect(summarizeOrigins(people, { from:'2026-11-25' }).cohort.map(item => item.id).sort()).toEqual(['b', 'c', 'c1'])
})

test('Excel: quatro abas e nenhum valor para a equipe', () => {
  const summary = summarizeOrigins(people)
  const header = (workbook, name) => XLSX.utils.sheet_to_json(workbook.Sheets[name], { header:1 })[0]
  const manager = buildPatientOriginWorkbook(summary, { includeRevenue:true })
  const team = buildPatientOriginWorkbook(summary, { includeRevenue:false })
  expect(manager.SheetNames).toEqual(['Origem', 'Quem indica', 'Instagram', 'Pessoas'])
  for (const name of manager.SheetNames) {
    expect(header(manager, name)).toContain('Receita')
    expect(header(team, name)).not.toContain('Receita')
  }
  const rows = XLSX.utils.sheet_to_json(manager.Sheets.Origem)
  expect(rows.map(row => [row.Origem, row.Pessoas])).toEqual([['Indicação', 3], ['Instagram', 2], ['Sem origem', 1]])
  expect(XLSX.utils.sheet_to_json(manager.Sheets.Pessoas)).toHaveLength(6)
})

test('trocar a origem apaga os detalhes da anterior', () => {
  const referred = { ...EMPTY_ORIGIN, source:'indicacao', referredByPatientId:'x', referredByName:'X', channel:'telefone' }
  expect(changeOrigin(referred, { source:'google' })).toEqual({ ...EMPTY_ORIGIN, source:'google', channel:'telefone' })
  expect(originRpcArgs({ patientId:'p', contactId:'c' }, referred)).toMatchObject({ p_patient:'p', p_contact:null, p_referred_by_patient:'x' })
})

test('homônimo nunca é escolhido sozinho', () => {
  const options = referrerOptions([{ id:'1', full_name:'Ana Silva', phone:'1111' }, { id:'2', full_name:'ana silva', phone:'2222' }, { id:'3', full_name:'Bia' }], '3')
  expect(options).toHaveLength(2)
  expect(matchReferrer(options, 'Ana Silva')).toEqual({ referredByPatientId:'', referredByName:'Ana Silva' })
  expect(matchReferrer(options, 'ana silva (2222)').referredByPatientId).toBe('2')
})

test('a equipe vê a origem sem ganhar o Painel de CRM', () => {
  for (const role of ['equipe', 'concierge', 'financeiro']) {
    expect(canRoleAccess(role, 'patient-origins')).toBe(true)
    expect(canRoleAccess(role, 'crm-painel')).toBe(false)
  }
})
