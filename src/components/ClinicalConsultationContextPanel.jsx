import { useEffect, useMemo, useState } from 'react'
import { loadClinicalProtocols } from '../lib/clinicalProtocolClient.js'

const DESTINATIONS = {
  prescription:'prescription',
  exams:'exams',
  treatment:'treatment',
  body:'body',
  nutrition:'nutrition',
  goals:'goals',
  energy:'energy',
  orientations:'orientations',
  surgery:'surgery',
  reports:'reports',
  certificates:'certificates',
}

function destinationForTool(toolId) {
  return DESTINATIONS[toolId] || ''
}

function protocolMatchesDestination(version, destination) {
  if (destination === 'prescription') return Boolean(version?.medication_favorites?.length)
  if (destination === 'exams') return Boolean(version?.exam_kit?.length)
  if (destination === 'treatment') return Boolean(version?.planned_treatment || version?.guidance)
  return Boolean(version?.indication || version?.objectives || version?.planned_treatment || version?.guidance)
}

function protocolSummary(version) {
  const counts = [
    version?.anamnesis_prompts?.length ? `${version.anamnesis_prompts.length} perguntas` : '',
    version?.exam_kit?.length ? `${version.exam_kit.length} exames` : '',
    version?.medication_favorites?.length ? `${version.medication_favorites.length} itens` : '',
    version?.return_schedule?.length ? `${version.return_schedule.length} retornos` : '',
  ].filter(Boolean)
  return counts.join(' · ') || 'Versão sem itens estruturados'
}

export function ClinicalConsultationContextPanel({ ownerId, mode, activeTool, canPrescribe = false, onApplyProtocol }) {
  const [status, setStatus] = useState('idle')
  const [protocols, setProtocols] = useState([])
  const [query, setQuery] = useState('')
  const destination = destinationForTool(activeTool)

  useEffect(() => {
    if (!ownerId || !['models', 'protocols'].includes(mode)) return undefined
    let active = true
    setStatus('loading')
    loadClinicalProtocols(ownerId, { activeOnly:true })
      .then(rows => {
        if (!active) return
        setProtocols(rows)
        setStatus('ready')
      })
      .catch(() => {
        if (!active) return
        setProtocols([])
        setStatus('error')
      })
    return () => { active = false }
  }, [mode, ownerId])

  const visible = useMemo(() => {
    const normalizedQuery = query.trim().toLocaleLowerCase('pt-BR')
    return protocols.filter(protocol => {
      const version = protocol.currentVersion || {}
      if (mode === 'models' && !protocolMatchesDestination(version, destination)) return false
      if (!normalizedQuery) return true
      return [version.name, version.procedure_name, version.description, version.indication]
        .some(value => String(value || '').toLocaleLowerCase('pt-BR').includes(normalizedQuery))
    })
  }, [destination, mode, protocols, query])

  const modeLabel = mode === 'models' ? 'Modelos para esta ferramenta' : 'Protocolos da clínica'
  const emptyMessage = mode === 'models'
    ? 'Nenhum modelo ativo corresponde a esta ferramenta.'
    : 'Nenhum protocolo ativo encontrado.'

  return <div className="clinical-context-library">
    <div className="clinical-context-library__intro">
      <strong>{modeLabel}</strong>
      <p>{mode === 'models' ? 'Use uma versão salva como ponto de partida. O conteúdo sempre abre como rascunho.' : 'Roteiros versionados ficam disponíveis durante a consulta sem confirmar condutas.'}</p>
    </div>
    <label className="clinical-context-library__search">
      <span>Buscar</span>
      <input aria-label={`Buscar ${mode === 'models' ? 'modelo' : 'protocolo'}`} value={query} onChange={event => setQuery(event.target.value)} placeholder="Nome, procedimento ou indicação" />
    </label>
    {status === 'loading' && <p className="clinical-context-library__state">Carregando biblioteca…</p>}
    {status === 'error' && <p className="clinical-context-library__state is-error">Não foi possível consultar a biblioteca agora.</p>}
    {status === 'ready' && visible.length === 0 && <p className="clinical-context-library__state">{emptyMessage}</p>}
    {status === 'ready' && visible.length > 0 && <div className="clinical-context-library__items">
      {visible.map(protocol => {
        const version = protocol.currentVersion || {}
        const canApply = Boolean(destination) && protocolMatchesDestination(version, destination) && (destination !== 'prescription' || canPrescribe)
        const disabledLabel = destination === 'prescription' && !canPrescribe ? 'Perfil sem permissão' : 'Selecione a ferramenta'
        return <article key={protocol.id} className="clinical-context-library__item">
          <div><span>{version.procedure_name || 'Protocolo clínico'} · v{version.version_number || 1}</span><strong>{version.name}</strong><small>{protocolSummary(version)}</small></div>
          <button type="button" disabled={!canApply} onClick={() => onApplyProtocol?.(version, destination)}>{canApply ? (mode === 'models' ? 'Usar no editor' : 'Aplicar roteiro') : disabledLabel}</button>
        </article>
      })}
    </div>}
    <small className="clinical-context-library__guardrail">Aplicar não emite documentos nem registra condutas automaticamente.</small>
  </div>
}
