import { expect, test } from '@playwright/test'
import { leadsFromActions, sumActions } from '../../src/lib/metaActions.js'

const acoes = pares => pares.map(([action_type, value]) => ({ action_type, value }))

test('o lead não é somado duas vezes quando a Meta devolve o mesmo sob nomes diferentes', () => {
  expect(leadsFromActions(acoes([['lead', '7'], ['onsite_conversion.lead_grouped', '7']]))).toBe(7)
  expect(leadsFromActions(acoes([['onsite_conversion.lead_grouped', '3']]))).toBe(3)
  expect(leadsFromActions(acoes([['link_click', '50']]))).toBe(0)
  expect(leadsFromActions(null)).toBe(0)
})

test('soma os actions de vários dias e ignora valor não numérico', () => {
  const total = sumActions([
    { actions: acoes([['lead', '2'], ['link_click', '10']]) },
    { actions: acoes([['lead', 'abc'], ['link_click', '8']]) }, null, {},
  ])
  expect(total.get('lead')).toBe(2)
  expect(total.get('link_click')).toBe(18)
  expect(sumActions().size).toBe(0)
})
