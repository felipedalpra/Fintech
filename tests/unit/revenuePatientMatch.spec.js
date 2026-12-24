import { expect, test } from '@playwright/test'
import { revenuesWithoutPatient, suggestRevenuePatient } from '../../src/lib/revenuePatientMatch.js'

const patients = [
  { id:'p1', full_name:'Beatriz Moreira Rodrigues' },
  { id:'p2', full_name:'JOÃO de Souza Lima' },
  { id:'p3', full_name:'Clara Nunes' },
  { id:'p4', full_name:'Clara Nunes Prado' },
  { id:'p5', full_name:'Rita Alves Pinto' },
  { id:'p6', full_name:'RITA ALVES PINTO' },
  { id:'p7', full_name:'Maria de Fátima' },
]
const suggest = text => {
  const result = suggestRevenuePatient(text, patients)
  return [result.status, ...result.candidates.map(item => item.id)]
}

test('reconhece o nome completo dentro do texto do banco, sem acento e sem caixa', () => {
  expect(suggest('CREDITO PIX – DOC: Sinal Joao de Souza Lima')).toEqual(['full', 'p2'])
  expect(suggest('HON MEDICOS- beatriz moreira rodrigues')).toEqual(['full', 'p1'])
})

test('nome cortado é só parcial; primeiro nome sozinho não sugere ninguém', () => {
  expect(suggest('CREDITO PIX – DOC: 000000 Beatriz Moreira Rodri — 0136')).toEqual(['partial', 'p1'])
  expect(suggest('CREDITO PIX - Beatriz')).toEqual(['none'])
  expect(suggest('PIX Maria de Lourdes')).toEqual(['none'])
  expect(suggest('CREDITO PIX – DOC: 000000')).toEqual(['none'])
  expect(suggest('')).toEqual(['none'])
})

test('cadastro repetido e nomes que competem ficam ambíguos; o nome mais completo vence', () => {
  expect(suggest('PIX RITA ALVES PINTO')).toEqual(['ambiguous', 'p5', 'p6'])
  expect(suggest('PIX Clara Nunes Prado')).toEqual(['full', 'p4'])
  expect(suggest('PIX Clara Nunes')).toEqual(['full', 'p3'])
})

test('lista só entradas sem paciente e ignora rendimento, ajuste, zero e cancelada', () => {
  const rows = revenuesWithoutPatient([
    { id:'a', description:'PIX Clara Nunes Prado', value:200, receivedDate:'2026-10-01', status:'recebido' },
    { id:'b', description:'PIX Clara Nunes Prado', value:200, patientId:'p4', status:'recebido' },
    { id:'c', description:'CRED JUROS LIQUIDO CDB AUTOMAT', value:12, status:'recebido' },
    { id:'d', description:'AJUSTE DE SALDOS ANTERIORES', value:900, status:'recebido' },
    { id:'e', description:'Rita Alves Pinto', value:0, status:'recebido' },
    { id:'f', description:'Rita Alves Pinto', value:50, status:'cancelado' },
    { id:'g', description:'CREDITO PIX', value:300, receivedDate:'2026-11-01', status:'recebido' },
  ], patients)
  expect(rows.map(item => [item.revenue.id, item.suggestion.status])).toEqual([['g', 'none'], ['a', 'full']])
})
