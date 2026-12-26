import { expect, test } from '@playwright/test'
import { buildFindings, compareMetric, LOWER_IS_BETTER, previousPeriod } from '../../src/lib/metaComparison.js'

test('o período anterior tem a mesma duração e não encosta no atual', () => {
  expect(previousPeriod('2026-11-01', '2026-11-07')).toEqual({ start:'2026-10-25', end:'2026-10-31', days:7 })
  expect(previousPeriod('2026-11-05', '2026-11-05')).toEqual({ start:'2026-11-04', end:'2026-11-04', days:1 })
})

test('a virada de mês e de ano não desloca o período anterior', () => {
  expect(previousPeriod('2026-03-01', '2026-03-31').end).toBe('2026-02-28')
  expect(previousPeriod('2027-01-01', '2027-01-10')).toEqual({ start:'2026-12-22', end:'2026-12-31', days:10 })
})

test('período inválido não vira comparação inventada', () => {
  expect(previousPeriod('2026-11-10', '2026-11-01')).toBeNull()
  expect(previousPeriod('xx', '2026-11-01')).toBeNull()
})

test('sem base anterior a variação é indefinida, nunca "+100%"', () => {
  // Sair de 0 para 10 é estreia, não crescimento de 100%.
  expect(compareMetric('leads', 10, 0)).toEqual({ pct:null, direction:'flat', good:null })
  expect(compareMetric('leads', 10, null)).toEqual({ pct:null, direction:'flat', good:null })
})

test('em métrica de custo, cair é bom; em métrica de resultado, subir é bom', () => {
  // É o que impede a seta verde significar coisas opostas em colunas vizinhas.
  const cplCaiu = compareMetric('cpl', 40, 50)
  expect(cplCaiu.direction).toBe('down')
  expect(cplCaiu.good).toBe(true)

  const cplSubiu = compareMetric('cpl', 60, 50)
  expect(cplSubiu.good).toBe(false)

  const leadsSubiu = compareMetric('leads', 15, 10)
  expect(leadsSubiu.direction).toBe('up')
  expect(leadsSubiu.good).toBe(true)

  const leadsCaiu = compareMetric('leads', 5, 10)
  expect(leadsCaiu.good).toBe(false)

  expect(LOWER_IS_BETTER.has('cpl')).toBe(true)
  expect(LOWER_IS_BETTER.has('leads')).toBe(false)
})

test('variação ínfima é tratada como estável, sem seta', () => {
  expect(compareMetric('leads', 100.01, 100).direction).toBe('flat')
  expect(compareMetric('leads', 100.01, 100).good).toBeNull()
})

test('custo indefinido não vira "caiu 100%"', () => {
  expect(compareMetric('costPerContact', null, 40)).toEqual({ pct:null, direction:'flat', good:null })
})

const campanha = (ref_id, extra) => ({ ref_id, name:`C ${ref_id}`, spend:1000, contacts:10, costPerContact:100, ctr:1, ...extra })

test('aponta o contato mais barato e a maior taxa de cliques com o número que sustenta', () => {
  const achados = buildFindings({ current:[
    campanha('a', { costPerContact:50, contacts:20, ctr:0.8 }),
    campanha('b', { costPerContact:150, contacts:5, ctr:3.2 }),
  ] })
  expect(achados.find(item => item.kind === 'melhor_custo')).toMatchObject({ ref_id:'a', value:50, only:false })
  expect(achados.find(item => item.kind === 'melhor_ctr')).toMatchObject({ ref_id:'b', value:3.2 })
})

test('campanha sem contato NÃO é eleita a mais barata e vira alerta', () => {
  const achados = buildFindings({ current:[campanha('zerada', { costPerContact:null, contacts:0, spend:800 }), campanha('boa')] })
  expect(achados.find(item => item.kind === 'melhor_custo').ref_id).toBe('boa')
  expect(achados[0]).toMatchObject({ kind:'sem_resultado', tone:'bad', ref_id:'zerada', value:800 })
})

test('sem o detalhe das conversas não se afirma que não houve contato', () => {
  expect(buildFindings({ current:[campanha('antiga', { contacts:0, costPerContact:null, missingDetail:3 })] })).toEqual([])
})

test('alta de custo só é declarada quando existe período anterior de verdade', () => {
  const current = [campanha('a', { costPerContact:150 })]
  expect(buildFindings({ current }).some(item => item.kind === 'custo_subindo')).toBe(false)
  const alta = buildFindings({ current, previous:[campanha('a', { costPerContact:100 })] }).find(item => item.kind === 'custo_subindo')
  expect(Math.round(alta.pct)).toBe(50)
})

test('campanha com gasto irrelevante não polui as leituras', () => {
  expect(buildFindings({ current:[campanha('centavos', { spend:0.4 })] })).toEqual([])
  expect(buildFindings({ current:[] })).toEqual([])
})
