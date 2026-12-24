import { expect, test } from '@playwright/test'
import XLSX from 'xlsx-js-style'
import { createConsultationListWorkbook, createProcedureListWorkbook, createSurgeryListWorkbook } from '../../src/lib/attendanceListExport.js'
import { settleSurgeryWithRevenue } from '../../src/lib/surgeryRevenueSettlement.js'

const read = workbook => {
  const file = XLSX.read(XLSX.write(workbook, { type:'buffer', bookType:'xlsx' }), { cellNF:true })
  const sheet = file.Sheets[file.SheetNames[0]]
  return { sheet, rows:XLSX.utils.sheet_to_json(sheet) }
}
const surgery = { id:'interno-1', patient:'Ana Teste', patientId:'interno-2', procedureId:'p1', date:'2026-12-01', dueDate:'2026-12-01', startTime:'08:30', totalValue:20000, hospitalCost:5000, prosthesisCost:3000, paymentMethod:'pix', paymentStatus:'pendente', city:'goiania', notes:'dado clínico', receiptSettlements:{} }

// Hospital é repasse da paciente: não entra no custo da clínica, como na tela.
test('cirurgias: valor, recebido, em aberto e líquido batem com o app, inclusive após abater do extrato', () => {
  const settled = settleSurgeryWithRevenue(surgery, { id:'r1', value:1260, date:'2026-11-06', receivedDate:'2026-11-06', status:'recebido' })
  const { sheet, rows } = read(createSurgeryListWorkbook([
    settled,
    { ...surgery, signalAmount:1000, signalDate:'2026-11-01', recordType:'procedure', procedureId:'', customProcedureName:'Combinado' },
    { ...surgery, paymentStatus:'pago' },
    { ...surgery, paymentStatus:'cancelado' },
  ], { procedures:[{ id:'p1', name:'Mamoplastia' }], cityOptions:[{ v:'goiania', l:'Goiânia' }] }))
  expect(rows[0]).toMatchObject({ Paciente:'Ana Teste', Tipo:'Cirurgia', Procedimento:'Mamoplastia', 'Horário':'08:30', Cidade:'Goiânia', 'Valor total':20000, Recebido:1260, 'Falta receber':18740, 'Custos da clínica':3000, 'Receita líquida':17000 })
  expect(rows[1]).toMatchObject({ Tipo:'Procedimento', Procedimento:'Combinado', Recebido:1000, 'Falta receber':19000 })
  expect(rows[2]).toMatchObject({ Recebido:20000, 'Falta receber':0, 'Situação do pagamento':'Pago', 'Forma de pagamento':'PIX' })
  expect(rows[3]).toMatchObject({ Recebido:0, 'Falta receber':0, 'Situação do pagamento':'Cancelado' })
  expect(sheet.D2.t).toBe('n')
  expect(XLSX.SSF.format('dd/mm/yyyy', sheet.D2.v)).toBe('01/12/2026')
  expect(JSON.stringify(sheet)).not.toMatch(/interno-|dado clínico/)
})

test('consultas: nomes legíveis, convênio e líquido da nota', () => {
  const { rows } = read(createConsultationListWorkbook([
    { patient:'Ana', date:'2026-12-02', consultationType:'retorno_pre_operatorio', surgeon:'Cirurgião Teste', paymentType:'particular', value:500, invoiceIssuancePercent:10, paymentStatus:'pago', paymentMethod:'misto:pix=200.00;cartao=300.00' },
    { patient:'Bia', date:'2026-12-03', consultationType:'avaliacao', paymentType:'outros_convenios', insurance:'Convênio X', value:0, paymentStatus:'pendente', paymentMethod:'pix' },
  ], { typeOptions:[{ v:'retorno_pre_operatorio', l:'Retorno pré-operatório' }], paymentTypeOptions:[{ v:'particular', l:'Particular' }] }))
  expect(rows[0]).toMatchObject({ Tipo:'Retorno pré-operatório', 'Cirurgião':'Cirurgião Teste', Atendimento:'Particular', Valor:500, Recebido:500, 'Falta receber':0, 'Líquido':450 })
  expect(rows[0]['Forma de pagamento']).toMatch(/PIX R\$\s200,00 \+ Cartão R\$\s300,00/)
  expect(rows[1]).toMatchObject({ Atendimento:'Convênio X', Valor:0 })
})

test('procedimentos: preço, tipo e realizados', () => {
  const { rows } = read(createProcedureListWorkbook([
    { id:'p1', name:'Mamoplastia', price:20000, durationHours:3.5, checklist:['Anestesia', 'Hospital'], chartAccountId:'c1' },
    { id:'p2', name:'Botox', procedureType:'procedure', price:0 },
  ], { stats:new Map([['p1', { count:2, revenue:40000 }]]), accounts:[{ id:'c1', code:'4.01', name:'Mamas' }] }))
  expect(rows[0]).toMatchObject({ Procedimento:'Mamoplastia', Tipo:'Cirúrgico', 'Preço base':20000, 'Duração estimada (h)':3.5, 'Categoria de receita':'4.01 · Mamas', 'Itens inclusos':'Anestesia, Hospital', Realizados:2, 'Valor projetado':40000 })
  expect(rows[1]).toMatchObject({ Tipo:'Estético / ambulatorial', Realizados:0, 'Valor projetado':0 })
})
