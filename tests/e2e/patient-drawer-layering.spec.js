import { expect, test } from '@playwright/test'

// Regressão: um z-index nos filhos de .surgi-main cria um contexto de empilhamento que
// prende os painéis `position:fixed` das páginas atrás da barra de áreas.
for (const viewport of [{ width:1470, height:760 }, { width:390, height:844 }]) {
  test(`ficha do paciente fica acima da barra de áreas (${viewport.width}px)`, async ({ page }) => {
    await page.setViewportSize(viewport)
    await page.addInitScript(() => localStorage.setItem('surgimetrics_onboarded', 'true'))
    await page.route('**/api/google/calendar?action=status', route => route.fulfill({ json:{ configured:false, connected:false } }))
    await page.route('**/rest/v1/**', route => route.fulfill({ json:[] }))
    await page.route('**/rest/v1/patients*', route => route.fulfill({
      json:[{ id:'patient-1', full_name:'Ana Teste', active:true, start_date:'2026-11-27' }],
    }))

    await page.goto('/app/patients')
    await page.getByText('Ana Teste').first().click()

    const name = page.getByRole('heading', { name:'Ana Teste' })
    const close = page.getByRole('button', { name:'×', exact:true })
    await expect(name).toBeVisible()
    if (process.env.SHOT) await page.screenshot({ path:`${process.env.SHOT}-${viewport.width}.png` })

    // toBeVisible não detecta sobreposição: confere quem está de fato no topo da pilha.
    for (const target of [name, close]) {
      expect(await target.evaluate(el => {
        const box = el.getBoundingClientRect()
        const top = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)
        return el === top || el.contains(top)
      })).toBe(true)
    }

    await close.click()
    await expect(name).toHaveCount(0)
  })
}
