import { expect, test } from '@playwright/test'
import {
  calculateBodyMassIndex,
  calculateEnergyEstimate,
  mergeClinicalEncounterPatch,
} from '../../src/lib/clinicalEncounterDraft.js'

test('avaliação corporal calcula IMC somente com peso e altura válidos', () => {
  expect(calculateBodyMassIndex('68,4', '165')).toBe(25.1)
  expect(calculateBodyMassIndex('', '165')).toBeNull()
})

test('gasto energético mantém as premissas explícitas e calcula uma estimativa revisável', () => {
  expect(calculateEnergyEstimate('68,4', '165', '42', '1,4')).toBe(1882)
  expect(calculateEnergyEstimate('68,4', '165', '', '1,4')).toBeNull()
})

test('autosave de uma ferramenta preserva os rascunhos das demais ferramentas', () => {
  expect(mergeClinicalEncounterPatch({ draft:{ toolDrafts:{ body:{ weight:'68' } } } }, {
    toolDrafts:{ goals:{ goals:'Caminhar' } },
  })).toEqual({
    toolDrafts:{
      body:{ weight:'68' },
      goals:{ goals:'Caminhar' },
    },
  })
})
