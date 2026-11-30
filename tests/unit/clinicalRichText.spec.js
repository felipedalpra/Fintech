import { expect, test } from '@playwright/test'
import { clinicalHtmlToText, sanitizeClinicalHtml } from '../../src/lib/clinicalRichText.js'

test('editor clínico reduz conteúdo formatado ao texto antes da persistência imutável', () => {
  expect(clinicalHtmlToText('<p><strong>Queixa:</strong> dor</p><p>Conduta</p>')).toBe('Queixa: dor Conduta')
})

test('fallback do editor não permite HTML arbitrário quando executado fora do navegador', () => {
  expect(sanitizeClinicalHtml('<script>alert(1)</script><strong>seguro</strong>')).toContain('&lt;script&gt;')
  expect(sanitizeClinicalHtml('<strong>seguro</strong>')).toContain('&lt;strong&gt;')
})
