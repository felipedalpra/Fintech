import { expect, test } from '@playwright/test'
import * as XLSX from 'xlsx'

const patients = [
  { id:'a0000000-0000-4000-8000-000000000001', full_name:'Beatriz Moreira Rodrigues', active:true },
  { id:'a0000000-0000-4000-8000-000000000002', full_name:'Clara Nunes Prado', active:true },
]
const json = (route, body) => route.fulfill({ status:200, contentType:'application/json', headers:{ 'content-range':'0-0/0' }, body:JSON.stringify(body) })

// Banco de mentira: só o suficiente para gravar, reler e recarregar as entradas.
async function mockDatabase(page, { revenues = [], surgeries = [], ignorePatient = false, rejectMatch = false } = {}) {
  const state = { revenues, lineEdits:[], approvals:[], entries:[] }
  let sequence = 0
  await page.addInitScript(() => localStorage.setItem('surgimetrics_onboarded', 'true'))
  await page.route('**/api/google/calendar?action=status', route => json(route, { connected:false }))
  await page.route('**/rest/v1/**', route => {
    const request = route.request()
    const url = new URL(request.url())
    const table = url.pathname.split('/rest/v1/')[1]
    const method = request.method()
    if (method === 'GET') {
      if (table === 'patients') return json(route, patients)
      if (table === 'surgeries') return json(route, surgeries)
      if (table === 'extra_revenues') return json(route, state.revenues)
      return json(route, [])
    }
    const posted = request.postDataJSON() || {}
    const batch = { id:'10000000-0000-4000-8000-000000000001', file_name:'planilha.xlsx', sheet_name:'P', line_count:2, status:'reviewing', created_at:'2026-11-03T10:00:00Z' }
    if (table === 'financial_import_batches') return json(route, { ...batch, status:method === 'PATCH' ? posted.status : 'creating' })
    if (table === 'financial_import_lines' && method === 'POST') {
      return json(route, posted.map(row => ({ ...row, archived_at:null, source_id:`20000000-0000-4000-8000-${String(sequence += 1).padStart(12, '0')}` })))
    }
    if (table === 'financial_import_lines' && method === 'PATCH') {
      state.lineEdits.push(posted)
      return json(route, { id:url.searchParams.get('id').replace('eq.', ''), review_status:posted.review_status })
    }
    if (table === 'rpc/list_financial_import_history') return json(route, [])
    if (table === 'rpc/approve_financial_import_lines') {
      state.approvals.push(...posted.p_items)
      posted.p_items.forEach(item => state.revenues.push({
        id:item.source_id, description:item.record.description, category:item.record.category, value:item.record.value,
        date:item.record.date, received_date:item.record.receivedDate, status:'recebido', is_financial_import:true,
        patient_id:ignorePatient ? null : item.record.patientId || null,
      }))
      return json(route, posted.p_items.map(item => ({ approved_line_id:item.line_id, approved_source_id:item.source_id, approved_collection:item.collection, source_created:true })))
    }
    const rows = Array.isArray(posted) ? posted : [posted]
    if (table === 'financial_entries' && method === 'POST') state.entries.push(...rows.filter(row => row.source_type === 'extra_revenue'))
    if (table === 'extra_revenues' && rejectMatch && rows.some(row => row.receipt_match)) return route.fulfill({ status:400, contentType:'application/json', body:JSON.stringify({ code:'55000', message:'Desfaca a conciliacao bancaria desta entrada' }) })
    if (table === 'extra_revenues') {
      rows.forEach(row => {
        const saved = state.revenues.find(item => item.id === row.id)
        if (saved) Object.assign(saved, row)
      })
    }
    return json(route, rows.map(row => ({ ...row, id:row?.id || `generated-${sequence += 1}` })))
  })
  return state
}

async function uploadTwoReceipts(page) {
  const workbook = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([
    ['DATA', 'DESCRIÇÃO', 'RECEITA', 'DESPESA', 'CATEGORIA', 'CENTRO DE CUSTO'],
    ['01/10/2026', 'PIX Beatriz Moreira Rodrigues', 1000, '', 'HONORÁRIOS MÉDICOS', 'CIRURGIA'],
    ['02/10/2026', 'PIX Clara Nunes Prado', 200, '', 'CONSULTA', 'CONSULTA'],
  ]), 'P')
  await page.goto('/app/financial-import')
  await page.getByLabel('Planilha de lançamentos').setInputFiles({ name:'planilha.xlsx', mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer:XLSX.write(workbook, { type:'buffer', bookType:'xlsx' }) })
}

async function approveAll(page) {
  await page.getByRole('button', { name:'Aprovar todas elegíveis (2)' }).click()
  await expect(page.getByText('1 entrada(s) têm paciente sugerido, mas ainda não confirmado')).toBeVisible()
  await page.getByRole('button', { name:'Confirmar e salvar' }).click()
  await expect(page.getByTestId('financial-import-progress')).toContainText('2 de 2 importados')
  await page.getByRole('button', { name:'Concluir' }).click()
}

test('só o paciente confirmado é ligado; a sugestão ignorada fica para revisão', async ({ page }) => {
  const state = await mockDatabase(page)
  await uploadTwoReceipts(page)
  const first = page.locator('[aria-label="Lançamento linha 2"]')
  await expect(first).toContainText('Paciente sugerido pelo nome: Beatriz Moreira Rodrigues')
  await first.getByRole('button', { name:'Confirmar paciente' }).click()
  await expect(first).toContainText('✓ Paciente: Beatriz Moreira Rodrigues')
  expect(state.lineEdits.at(-1).source_metadata.patientId).toBe(patients[0].id)
  await page.screenshot({ path:test.info().outputPath('importacao.png') })

  await approveAll(page)
  expect(state.approvals.map(item => item.record.patientId || null)).toEqual([patients[0].id, null])

  await page.getByRole('button', { name:'Entradas sem paciente' }).click()
  const review = page.getByTestId('revenue-patient-review')
  await expect(review).toContainText('PIX Clara Nunes Prado')
  await expect(review).not.toContainText('PIX Beatriz')
})

test('se o banco ignorar o paciente, a tela avisa em vez de fingir o vínculo', async ({ page }) => {
  await mockDatabase(page, { ignorePatient:true })
  await uploadTwoReceipts(page)
  await page.locator('[aria-label="Lançamento linha 2"]').getByRole('button', { name:'Confirmar paciente' }).click()
  await approveAll(page)
  await expect(page.getByRole('alert').filter({ hasText:'o banco não confirmou o paciente' })).toBeVisible()
  await page.getByRole('button', { name:'Entradas sem paciente' }).click()
  await expect(page.getByTestId('revenue-patient-review')).toContainText('PIX Beatriz Moreira Rodrigues')
})

for (const viewport of [{ width:1440, height:900 }, { width:390, height:844 }]) {
  test(`entrada antiga é ligada e aparece na ficha com aviso de repetido (${viewport.width}px)`, async ({ page }) => {
    await page.setViewportSize(viewport)
    const revenue = (id, description, value, received) => ({
      id:`b0000000-0000-4000-8000-00000000000${id}`, description, value, category:'4.01.99', date:received, received_date:received,
      competence_date:received, due_date:received, status:'recebido', is_financial_import:true, origin_label:'Importacao planilha.xlsx · linha 5', patient_id:null,
    })
    const state = await mockDatabase(page, {
      revenues:[revenue(1, 'PIX – DOC: 000000 Beatriz Moreira Rodri', 1000, '2026-10-12'), revenue(2, 'CRED JUROS LIQUIDO CDB', 12, '2026-10-12')],
      surgeries:[{ id:'c0000000-0000-4000-8000-000000000001', patient:'Beatriz', patient_id:patients[0].id, total_value:20000, signal_amount:1000, signal_date:'2026-10-10', signal_payment_method:'pix', date:'2026-12-01', competence_date:'2026-12-01', due_date:'2026-12-01', payment_method:'pix', payment_status:'pendente' }],
    })
    await page.goto('/app/financial-import')
    await page.getByRole('button', { name:'Entradas sem paciente' }).click()
    const review = page.getByTestId('revenue-patient-review')
    await expect(review).toContainText('Só parte do nome confere')
    await expect(review).not.toContainText('CRED JUROS')
    await review.getByRole('button', { name:'Confirmar paciente' }).click()
    await expect(review).toContainText('Todas as entradas de pacientes já estão ligadas.')
    await expect.poll(() => state.revenues[0]).toMatchObject({ patient_id:patients[0].id, value:1000 })

    // Recarrega para provar que veio do banco, não da memória da aba.
    await page.goto(`/app/patients?patient=${patients[0].id}&tab=financeiro`)
    const list = page.getByTestId('patient-linked-revenues')
    await expect(list).toContainText('PIX – DOC: 000000 Beatriz Moreira Rodri')
    await expect(list).toContainText('Possível repetido: cirurgia tem o mesmo valor em 10/10/2026')
    await list.scrollIntoViewIfNeeded()
    await page.screenshot({ path:test.info().outputPath('ficha.png') })
    await expect(page.getByText('R$ 19.000,00').first()).toBeVisible()
  })
}

for (const viewport of [{ width:1440, height:900 }, { width:390, height:844 }]) {
  test(`sinal repetido no extrato conta uma vez só e pode ser desfeito (${viewport.width}px)`, async ({ page }) => {
    await page.setViewportSize(viewport)
    const surgeryId = 'c0000000-0000-4000-8000-000000000001'
    const state = await mockDatabase(page, {
      revenues:[{ id:'b0000000-0000-4000-8000-000000000001', description:'PIX – DOC: Sinal Beatriz Moreira Rodrigues', value:1000, category:'4.01.99', date:'2026-10-12', received_date:'2026-10-12', competence_date:'2026-10-12', due_date:'2026-10-12', status:'recebido', is_financial_import:true, origin_label:'Importacao planilha.xlsx · linha 5', patient_id:null }],
      surgeries:[{ id:surgeryId, patient:'Beatriz Moreira Rodrigues', patient_id:patients[0].id, total_value:20000, signal_amount:1000, signal_date:'2026-10-10', signal_payment_method:'pix', date:'2026-12-01', competence_date:'2026-12-01', due_date:'2026-12-01', payment_method:'pix', payment_status:'pendente' }],
    })
    await page.goto('/app/financial-import')
    await page.getByRole('button', { name:'Pagamentos repetidos (1)' }).click()
    const review = page.getByTestId('revenue-receipt-review')
    await expect(review).toContainText('R$ 1.000,00 pode estar contando duas vezes.')
    await expect(review).toContainText('Sinal da cirurgia')
    await page.screenshot({ path:test.info().outputPath('repetidos.png') })
    await review.getByRole('button', { name:'É o mesmo pagamento' }).click()
    await expect(page.getByTestId('revenue-receipt-confirmed')).toContainText('Beatriz Moreira Rodrigues')
    await expect.poll(() => state.revenues[0]).toMatchObject({ value:1000, patient_id:patients[0].id, receipt_match:{ status:'same', sourceType:'surgery', sourceId:surgeryId } })
    await expect.poll(() => state.entries.at(-1) || {}).toMatchObject({ source_type:'extra_revenue', status:'canceled', archived_at:null })

    await page.goto(`/app/patients?patient=${patients[0].id}&tab=financeiro`)
    const list = page.getByTestId('patient-linked-revenues')
    await expect(list).toContainText('Mesmo pagamento já registrado: cirurgia em 10/10/2026. Conta uma vez só.')
    await expect(list).not.toContainText('Possível repetido')
    await list.scrollIntoViewIfNeeded()
    await page.screenshot({ path:test.info().outputPath('ficha-confirmada.png') })

    await page.goto('/app/financial-import')
    await page.getByRole('button', { name:'Pagamentos repetidos', exact:true }).click()
    await page.getByTestId('revenue-receipt-confirmed').getByRole('button', { name:'Desfazer' }).click()
    await expect(review).toContainText('pode estar contando duas vezes')
    await expect.poll(() => state.revenues[0].receipt_match).toBeNull()
    await expect.poll(() => state.entries.at(-1) || {}).toMatchObject({ source_type:'extra_revenue', status:'paid' })
  })
}

test('se o banco recusar a confirmação, a tela volta ao que estava salvo', async ({ page }) => {
  const state = await mockDatabase(page, {
    rejectMatch:true,
    revenues:[{ id:'b0000000-0000-4000-8000-000000000001', description:'PIX Beatriz Moreira Rodrigues', value:1000, category:'4.01.99', date:'2026-10-12', received_date:'2026-10-12', competence_date:'2026-10-12', due_date:'2026-10-12', status:'recebido', is_financial_import:true, patient_id:null }],
    surgeries:[{ id:'c0000000-0000-4000-8000-000000000001', patient:'Beatriz Moreira Rodrigues', patient_id:patients[0].id, total_value:20000, signal_amount:1000, signal_date:'2026-10-10', signal_payment_method:'pix', date:'2026-12-01', competence_date:'2026-12-01', due_date:'2026-12-01', payment_method:'pix', payment_status:'pendente' }],
  })
  await page.goto('/app/financial-import')
  await page.getByRole('button', { name:'Pagamentos repetidos (1)' }).click()
  const review = page.getByTestId('revenue-receipt-review')
  await review.getByRole('button', { name:'É o mesmo pagamento' }).click()
  await expect(review.getByRole('alert')).toContainText('A escolha não foi confirmada no banco')
  await expect(review.getByRole('button', { name:'É o mesmo pagamento' })).toBeEnabled()
  await expect(page.getByTestId('revenue-receipt-confirmed')).toHaveCount(0)
  expect(state.revenues[0].receipt_match || null).toBeNull()
})
