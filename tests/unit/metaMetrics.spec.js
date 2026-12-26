import { expect, test } from '@playwright/test'
import { fmtBRL, fmtInt, fmtPct } from '../../src/lib/metaMetrics.js'

test('formata em português e nunca transforma ausência em zero', () => {
  expect(fmtBRL(1234.5)).toBe('R$ 1.234,50')
  expect(fmtBRL(0)).toBe('R$ 0,00')
  expect(fmtInt(12000)).toBe('12.000')
  expect(fmtPct(1.653)).toBe('1,65%')
  for (const format of [fmtBRL, fmtInt, fmtPct]) expect(format(null)).toBe('—')
})
