import { protocolVersionToForm } from './clinicalProtocols.js'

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

export function applyProtocolToEncounterDraft(version, toolId, current = {}) {
  const protocol = protocolVersionToForm(version)
  const base = {
    ...current,
    protocol_id:version?.protocol_id || null,
    protocol_version_id:version?.id || null,
    protocol_name:protocol.name,
    protocol_version_snapshot:version,
  }
  const keep = (field, fallback) => current[field] || fallback
  if (toolId === 'body') return { ...base, observations:keep('observations', protocol.guidance) }
  if (toolId === 'nutrition') return {
    ...base,
    meals:keep('meals', protocol.plannedTreatment),
    restrictions:keep('restrictions', protocol.indication),
    supplements:keep('supplements', protocol.guidance),
  }
  if (toolId === 'goals') return {
    ...base,
    goals:keep('goals', protocol.objectives),
    measures:keep('measures', protocol.guidance),
  }
  if (toolId === 'energy') return {
    ...base,
    assumptions:keep('assumptions', [protocol.indication, protocol.guidance].filter(Boolean).join('\n\n')),
  }
  if (toolId === 'orientations') return {
    ...base,
    instructions:keep('instructions', protocol.guidance),
    return:keep('return', protocol.returnSchedule.map(item => `${item.days} dias · ${item.title}${item.instructions ? ` — ${item.instructions}` : ''}`).join('\n')),
  }
  if (toolId === 'surgery') return {
    ...base,
    procedure:keep('procedure', protocol.procedureName),
    objective:keep('objective', protocol.objectives),
    preop:keep('preop', protocol.indication),
    postop:keep('postop', protocol.guidance),
    milestones:keep('milestones', protocol.returnSchedule.map(item => `${item.days} dias · ${item.title}`).join('\n')),
  }
  if (toolId === 'reports') return {
    ...base,
    type:keep('type', protocol.procedureName),
    findings:keep('findings', protocol.indication),
    conclusion:keep('conclusion', protocol.guidance),
  }
  if (toolId === 'certificates') return {
    ...base,
    type:keep('type', protocol.procedureName),
    content:keep('content', protocol.guidance),
  }
  return base
}
