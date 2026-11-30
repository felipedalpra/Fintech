function numberValue(value) {
  const parsed = Number(String(value || '').replace(',', '.'))
  return Number.isFinite(parsed) ? parsed : 0
}

export function mergeClinicalEncounterPatch(encounter, patch = {}) {
  if (!patch?.toolDrafts) return patch
  const existingToolDrafts = encounter?.draft?.toolDrafts || {}
  return {
    ...patch,
    toolDrafts: {
      ...existingToolDrafts,
      ...patch.toolDrafts,
    },
  }
}

export function calculateBodyMassIndex(weight, height) {
  const kg = numberValue(weight)
  const meters = numberValue(height) / 100
  if (!kg || !meters) return null
  return Math.round((kg / (meters * meters)) * 10) / 10
}

export function calculateEnergyEstimate(weight, height, age, activity) {
  const kg = numberValue(weight)
  const cm = numberValue(height)
  const years = numberValue(age)
  const factor = numberValue(activity)
  if (!kg || !cm || !years || !factor) return null
  return Math.round((10 * kg + 6.25 * cm - 5 * years - 161) * factor)
}
