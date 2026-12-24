import { expect, test } from '@playwright/test'
import XLSX from 'xlsx-js-style'

const HOJE = new Date().toISOString().slice(0, 10)
const TOTAL = 60

// 60 receitas no mês corrente: o período padrão da tela é o mês, então datas fixas sairiam do range.
const EXTRA_REVENUES = Array.from({ length:TOTAL }, (_, index) => ({
  id:`r${index + 1}`, user_id:'e2e-user-id',
  description:`Lançamento ${String(index + 1).padStart(3, '0')}`,
  category:'outras_receitas', value:100 + index,
  date:HOJE, received_date:HOJE, competence_date:HOJE, due_date:HOJE,
  status:'recebido', chart_account_id:null, origin_label:'',
}))

const SURGERIES = Array.from({ length:TOTAL }, (_, index) => ({
  id:`s${index + 1}`, user_id:'e2e-user-id', patient:`Paciente ${String(index + 1).padStart(3, '0')}`,
  procedure_id:null, date:HOJE, competence_date:HOJE, total_value:1000 + index,
  payment_status:'pago', payment_date:HOJE, payment_method:'pix', installment_count:1,
}))

async function mock(page, tables) {
  await page.addInitScript(() => localStorage.setItem('surgimetrics_onboarded', 'true'))
  await page.route('**/api/**', route => route.fulfill({ status:200, contentType:'application/json', body:'{}' }))
  await page.route('**/rest/v1/**', route => {
    const path = new URL(route.request().url()).pathname
    const key = Object.keys(tables).find(name => path.endsWith(`/${name}`))
    return route.fulfill({
      status:200, contentType:'application/json', headers:{ 'content-range':'0-0/0' },
      body:JSON.stringify(key ? tables[key] : []),
    })
  })
}

test('Entradas mostra 25 por página e navega até o fim sem perder lançamento', async ({ page }) => {
  await mock(page, { extra_revenues:EXTRA_REVENUES })
  await page.goto('/app/finance')
  await page.getByRole('button', { name:'Entradas', exact:true }).click()

  const pager = page.getByTestId('entries-pager')
  await expect(pager).toBeVisible()
  await expect(pager.getByText('1–25 de 60 lançamentos')).toBeVisible()
  await expect(pager.getByText('Página 1 de 3')).toBeVisible()
  // Escopado ao pager da tabela de Entradas: a tela tem mais de uma tabela paginada, e clicar
  // no "Próxima" errado avançava outra lista enquanto esta ficava parada.
  await expect(pager.getByRole('button', { name:'Anterior' })).toBeDisabled()

  await pager.getByRole('button', { name:'Próxima' }).click()
  await expect(pager.getByText('26–50 de 60 lançamentos')).toBeVisible()

  await pager.getByRole('button', { name:'Próxima' }).click()
  await expect(pager.getByText('51–60 de 60 lançamentos')).toBeVisible()
  await expect(pager.getByRole('button', { name:'Próxima' })).toBeDisabled()

  // A última página traz o último lançamento — nada ficou escondido no caminho.
  await expect(page.getByText('Lançamento 060')).toBeVisible()
  await expect(page.getByText('Lançamento 001')).toHaveCount(0)
})

test('filtrar enquanto se está na página 3 não deixa a tela em branco', async ({ page }) => {
  await mock(page, { extra_revenues:EXTRA_REVENUES })
  await page.goto('/app/finance')
  await page.getByRole('button', { name:'Entradas', exact:true }).click()
  const pager = page.getByTestId('entries-pager')
  await pager.getByRole('button', { name:'Próxima' }).click()
  await pager.getByRole('button', { name:'Próxima' }).click()
  await expect(pager.getByText('Página 3 de 3')).toBeVisible()

  // Busca que sobra 1 resultado: a lista tem que aparecer, não uma página vazia.
  await page.getByPlaceholder('Paciente, descrição, categoria...').fill('Lançamento 007')
  await expect(page.getByText('Lançamento 007')).toBeVisible()
  // Um resultado só: a paginação some em vez de deixar a pessoa numa página 3 vazia.
  await expect(pager).toHaveCount(0)
  await expect(page.getByText('Lançamento 008')).toHaveCount(0)
})

test('ordenar por Valor usa o número, não o texto com R$', async ({ page }) => {
  await mock(page, { extra_revenues:EXTRA_REVENUES })
  await page.goto('/app/finance')
  await page.getByRole('button', { name:'Entradas', exact:true }).click()

  // Valores de 100 a 159: ordem crescente começa em 100, decrescente em 159.
  const valorHeader = page.getByRole('columnheader', { name:/Valor/ }).first()
  await valorHeader.click()
  await expect(page.getByText('Lançamento 001')).toBeVisible()
  await expect(page.getByText('Lançamento 060')).toHaveCount(0)

  await valorHeader.click()
  await expect(page.getByText('Lançamento 060')).toBeVisible()
  await expect(page.getByText('Lançamento 001')).toHaveCount(0)
})

test('Cirurgias também pagina em 25', async ({ page }) => {
  await mock(page, { surgeries:SURGERIES })
  await page.goto('/app/sales')

  const pager = page.getByTestId('surgeries-pager')
  await expect(pager).toBeVisible()
  await expect(pager.getByText('1–25 de 60 cirurgias')).toBeVisible()
  await pager.getByRole('button', { name:'Próxima' }).click()
  await expect(pager.getByText('26–50 de 60 cirurgias')).toBeVisible()
})

test('Cirurgias filtra por período e exibe o horário', async ({ page }) => {
  await mock(page, {
    procedures:[{ id:'proc-a', name:'Mamoplastia', price:10000, color:'#fff' }],
    surgeries:[
      { id:'s1', user_id:'e2e-user-id', patient:'Paciente Hoje', procedure_id:'proc-a', date:HOJE, start_time:'09:30', total_value:1000, payment_status:'pago', payment_method:'pix' },
      { id:'s2', user_id:'e2e-user-id', patient:'Paciente Antigo', procedure_id:'proc-a', date:'2025-01-10', start_time:'14:00', total_value:2000, payment_status:'pendente', payment_method:'pix' },
    ],
  })
  await page.goto('/app/sales')

  await expect(page.getByText('Paciente Hoje')).toBeVisible()
  await expect(page.getByText('09:30')).toBeVisible()
  await page.getByLabel('Período', { exact:true }).selectOption('hoje')
  await expect(page.getByText('Paciente Hoje')).toBeVisible()
  await expect(page.getByText('Paciente Antigo')).toHaveCount(0)
})

const PATIENTS = Array.from({ length:TOTAL }, (_, index) => ({
  id:`a0000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`, user_id:'e2e-user-id',
  full_name:`Paciente ${String(index + 1).padStart(3, '0')}`, active:index !== 59,
  created_at:`2026-01-01T00:${String(index).padStart(2, '0')}:00Z`,
}))

for (const viewport of [{ width:1440, height:900 }, { width:390, height:844 }]) {
  test(`Pacientes pagina em 25 e a busca vale para todos (${viewport.width}px)`, async ({ page }) => {
    await page.setViewportSize(viewport)
    await mock(page, { patients:PATIENTS })
    await page.goto('/app/patients')
    const pager = page.getByTestId('patients-pager')
    // 59 ativos: o arquivado fica fora da contagem do filtro padrão.
    await expect(pager).toContainText('1–25 de 59 pacientes')
    await expect(page.getByText('Paciente 026')).toHaveCount(0)
    await pager.getByRole('button', { name:'Próxima' }).click()
    await expect(pager).toContainText('26–50 de 59 pacientes')
    await expect(page.getByText('Paciente 026')).toBeInViewport()
    await page.screenshot({ path:test.info().outputPath('pagina2.png') })
    await pager.getByRole('button', { name:'Próxima' }).click()
    await expect(page.getByText('Paciente 059')).toBeVisible()
    await expect(pager.getByRole('button', { name:'Próxima' })).toBeDisabled()

    // Da última página, acha quem está na primeira.
    const search = page.getByPlaceholder('Buscar por nome, CPF ou telefone…')
    await search.fill('Paciente 003')
    await expect(page.getByText('Paciente 003')).toBeVisible()
    await expect(pager).toHaveCount(0)
    await search.fill('')
    await expect(pager).toContainText('Página 1 de 3')
  })
}

for (const viewport of [{ width:1440, height:900 }, { width:390, height:844 }]) {
  test(`Baixar lista em Excel leva todas as páginas e respeita a busca (${viewport.width}px)`, async ({ page }) => {
    await page.setViewportSize(viewport)
    await mock(page, { patients:PATIENTS })
    await page.goto('/app/patients')
    const button = page.getByRole('button', { name:'Baixar lista em Excel', exact:true })
    const names = async () => {
      const [download] = await Promise.all([page.waitForEvent('download'), button.click()])
      expect(download.suggestedFilename()).toMatch(/^Pacientes_\d{4}-\d{2}-\d{2}\.xlsx$/)
      return XLSX.utils.sheet_to_json(XLSX.readFile(await download.path()).Sheets.Pacientes).map(row => row.Nome)
    }
    await expect(button).toBeEnabled()
    // O despejo genérico, com campos clínicos e códigos internos, não existe mais nesta tela.
    await expect(page.getByRole('button', { name:/exportar esta funcionalidade/ })).toHaveCount(0)
    await page.screenshot({ path:test.info().outputPath('exportar.png') })
    const all = await names()
    expect(all).toHaveLength(59)
    expect(all.at(-1)).toBe('Paciente 059')
    await page.getByPlaceholder('Buscar por nome, CPF ou telefone…').fill('Paciente 01')
    await expect(page.getByTestId('patients-pager')).toHaveCount(0)
    expect(await names()).toHaveLength(10)
    await page.getByPlaceholder('Buscar por nome, CPF ou telefone…').fill('ninguém')
    await expect(button).toBeDisabled()
  })
}

const CONSULTATIONS = Array.from({ length:TOTAL }, (_, index) => ({
  id:`c${index + 1}`, user_id:'e2e-user-id', patient:`Paciente ${String(index + 1).padStart(3, '0')}`,
  date:HOJE, value:300, consultation_type:'avaliacao', payment_type:'particular', payment_status:'pendente', payment_method:'pix',
}))
const PROCEDURES = Array.from({ length:3 }, (_, index) => ({ id:`p${index + 1}`, user_id:'e2e-user-id', name:`Procedimento ${index + 1}`, price:1000 }))
const EXPORTS = [
  { path:'sales', tables:{ surgeries:SURGERIES }, sheet:'Cirurgias', column:'Paciente', placeholder:'Buscar paciente ou ID interno…', search:'Paciente 01', total:60, found:10 },
  { path:'consultations', tables:{ consultations:CONSULTATIONS }, sheet:'Consultas', column:'Paciente', placeholder:'Buscar paciente ou ID interno…', search:'Paciente 01', total:60, found:10 },
  { path:'plans', tables:{ procedures:PROCEDURES }, sheet:'Procedimentos', column:'Procedimento', placeholder:'Buscar procedimento…', search:'Procedimento 2', total:3, found:1 },
]
for (const { path, tables, sheet, column, placeholder, search, total, found } of EXPORTS) {
  test(`${sheet}: Baixar lista em Excel leva tudo e respeita a busca`, async ({ page }) => {
    await mock(page, tables)
    await page.goto(`/app/${path}`)
    const button = page.getByRole('button', { name:'Baixar lista em Excel', exact:true })
    const names = async () => {
      const [download] = await Promise.all([page.waitForEvent('download'), button.click()])
      expect(download.suggestedFilename()).toMatch(new RegExp(`^${sheet}_\\d{4}-\\d{2}-\\d{2}\\.xlsx$`))
      return XLSX.utils.sheet_to_json(XLSX.readFile(await download.path()).Sheets[sheet]).map(row => row[column])
    }
    await expect(button).toBeEnabled()
    await expect(page.getByRole('button', { name:/exportar esta funcionalidade/ })).toHaveCount(0)
    await page.screenshot({ path:test.info().outputPath(`${path}.png`) })
    expect(await names()).toHaveLength(total)
    await page.getByPlaceholder(placeholder).fill(search)
    const filtered = await names()
    expect(filtered).toHaveLength(found)
    expect(filtered.every(name => name.startsWith(search))).toBe(true)
    await page.setViewportSize({ width:390, height:844 })
    await button.scrollIntoViewIfNeeded()
    await page.screenshot({ path:test.info().outputPath(`${path}-mobile.png`) })
  })
}
