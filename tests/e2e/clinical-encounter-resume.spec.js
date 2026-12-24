import { expect, test } from '@playwright/test'

const encounter = { id:'encounter-1', user_id:'e2e-user-id', patient_id:'patient-1', source_type:'standalone', source_id:null, status:'active', draft:{ activeTool:'summary' }, version:0, started_at:'2026-12-22T12:00:00Z', last_saved_at:'2026-12-22T12:00:00Z' }

async function mock(page) {
  const state = { fail:false, reads:0 }
  await page.addInitScript(() => localStorage.setItem('surgimetrics_onboarded', 'true'))
  await page.route('**/api/**', route => route.fulfill({ json:{} }))
  await page.route('**/rest/v1/**', async route => {
    const name = new URL(route.request().url()).pathname.split('/').pop()
    if (name === 'get_clinical_encounter') {
      state.reads += 1
      await new Promise(resolve => setTimeout(resolve, 300))
      return state.fail ? route.fulfill({ status:500, json:{ message:'Falha simulada' } }) : route.fulfill({ json:encounter })
    }
    const body = {
      patients:[{ id:'patient-1', full_name:'Paciente Teste', active:true }],
      clinical_encounters:[encounter],
      log_clinical_record_access:true,
      patient_clinical_profiles:{ patient_id:'patient-1', user_id:'e2e-user-id' },
    }[name] ?? []
    return route.fulfill({ json:body })
  })
  return state
}
const resume = page => page.getByRole('button', { name:'Retomar', exact:true })
const workspace = page => page.locator('.clinical-consultation-workspace')

for (const path of ['/app/clinical-records', '/app/clinical-encounters']) {
  test(`um clique em Retomar abre o atendimento (${path})`, async ({ page }) => {
    const state = await mock(page)
    await page.goto(path)
    await resume(page).click()
    await expect(workspace(page)).toBeVisible()
    await expect(page.getByText('Paciente Teste').first()).toBeVisible()
    expect(page.url()).toContain('encounter=encounter-1')
    expect(state.reads).toBe(1)
    await page.reload()
    await expect(workspace(page)).toBeVisible()
  })
}

test('se a leitura falha, avisa e deixa tentar de novo', async ({ page }) => {
  const state = await mock(page)
  state.fail = true
  await page.goto('/app/clinical-records')
  await resume(page).click()
  await expect(page.getByRole('alert').filter({ hasText:'Falha simulada' })).toBeVisible()
  state.fail = false
  await resume(page).click()
  await expect(workspace(page)).toBeVisible()
  await expect(page.getByText('Falha simulada')).toHaveCount(0)
})
