import { useMemo } from 'react'
import { buildClinicalBriefing } from '../lib/clinicalBriefing.js'

// Montado no navegador a partir da ficha já aberta. Nada daqui vai para a IA.
export function ClinicalIrisBriefing({ patient, index, patientIndex, profile, profileStatus, loading = false, incomplete = false, compact = false, onOpenTab }) {
  const items = useMemo(() => buildClinicalBriefing({
    patient, profile, profileStatus, loading, incomplete, omitAlerts:compact,
    documents:(index?.documents || []).filter(document => document.patient_id === patient.id),
    pendingItems:index?.pendingItems || [],
    nextAppointment:patientIndex?.nextAppointment || null,
  }), [patient, profile, profileStatus, loading, incomplete, compact, index, patientIndex])
  return <section className={`clinical-iris${compact ? ' is-compact' : ''}`} aria-label="Resumo da Íris" data-testid="clinical-iris">
    <header><img src="/assets/iris/rosto.svg" alt="" /><div><h3>Antes da consulta</h3><p>A Íris reuniu o que já está na ficha. Nada sai da plataforma.</p></div></header>
    <ul>{items.map(item => <li key={item.id} className={`is-${item.tone}`}>
      <strong>{item.title}</strong>
      {item.detail && <span>{item.detail}</span>}
      {onOpenTab && item.tab && <button type="button" onClick={() => onOpenTab(item.tab)}>{{ summary:'Abrir anamnese', prescriptions:'Ver receitas', treatment:'Ver plano e retorno' }[item.tab]}</button>}
    </li>)}</ul>
  </section>
}
