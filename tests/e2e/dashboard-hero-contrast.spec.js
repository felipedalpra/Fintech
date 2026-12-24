import { expect, test } from '@playwright/test'

for (const theme of ['light', 'dark']) {
  test(`banner do dashboard é legível no tema ${theme}`, async ({ page }) => {
    await page.addInitScript(value => window.localStorage.setItem('surgimetrics_theme', value), theme)
    await page.route('**/api/**', route => route.fulfill({ status:200, contentType:'application/json', body:'{}' }))
    const day = new Date(), iso = offset => new Date(day.getFullYear(), day.getMonth() + offset, 1, 12).toISOString().slice(0, 10)
    const revenue = (id, date, value) => ({ id, user_id:'e2e-user-id', date, description:id, value, payment_status:'pago', payment_method:'pix' })
    await page.route('**/rest/v1/**', route => route.fulfill({ status:200, contentType:'application/json',
      body:JSON.stringify(route.request().url().includes('/extra_revenues') ? [revenue('a', iso(0), 500), revenue('b', iso(-1), 9000)] : []) }))
    await page.goto('/app/dashboard')
    await expect(page.locator('.dashboard-hero h2')).toBeVisible()
    await page.screenshot({ path:test.info().outputPath(`hero-${theme}.png`) })
    // Pior caso do fundo: branco da foto sob 78% de #073B2C.
    const ratios = await page.locator('.dashboard-hero').evaluate(hero => {
      const lum = rgb => { const [r, g, b] = rgb.map(v => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4 }); return 0.2126 * r + 0.7152 * g + 0.0722 * b }
      const back = lum([7, 59, 44].map(v => v * 0.78 + 255 * 0.22))
      return [...hero.querySelectorAll('h2, p, span, strong, small')].map(node => [node.textContent, (lum(getComputedStyle(node).color.match(/[\d.]+/g).slice(0, 3).map(Number)) + 0.05) / (back + 0.05)])
    })
    expect(ratios.length).toBeGreaterThanOrEqual(6)
    for (const [text, ratio] of ratios) expect(ratio, text).toBeGreaterThan(4.5)
  })
}
