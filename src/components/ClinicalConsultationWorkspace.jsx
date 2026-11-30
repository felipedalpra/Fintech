import { useEffect, useState } from 'react'
import { Btn } from './UI.jsx'
import { ClinicalIcon } from './ClinicalIcons.jsx'
import { encounterDraft } from '../lib/clinicalEncounterClient.js'
import './ClinicalEncounterContext.css'

const TOOLS = [
  { id:'summary', label:'Anamnese', icon:'document', description:'Queixa principal, histórico e informações clínicas.' },
  { id:'record', label:'Evolução clínica', icon:'document', description:'Registro clínico imutável e auditado.' },
  { id:'prescription', label:'Prescrição', icon:'document', description:'Receitas independentes no atendimento.' },
  { id:'exams', label:'Pedido de exames', icon:'document', description:'Emissão e histórico de pedidos.' },
  { id:'nutrition', label:'Plano alimentar', icon:'document', description:'Rascunho revisável de refeições, restrições e suplementos.' },
  { id:'goals', label:'Metas', icon:'check-circle', description:'Objetivos mensuráveis e acompanhamento.' },
  { id:'energy', label:'Gasto energético', icon:'document', description:'Premissas e estimativa auxiliar para revisão médica.' },
  { id:'orientations', label:'Orientações', icon:'document', description:'Cuidados, sinais de alerta e retorno.' },
  { id:'treatment', label:'Plano e retorno', icon:'check-circle', description:'Conduta, sessões e retorno.' },
  { id:'timeline', label:'Histórico', icon:'document', description:'Linha do tempo do paciente.' },
  { id:'files', label:'Fotos e documentos', icon:'image', description:'Arquivos clínicos protegidos.' },
  { id:'body', label:'Avaliação corporal', icon:'document', description:'Medidas, composição corporal e observações.' },
  { id:'surgery', label:'Planejamento cirúrgico', icon:'document', description:'Planejamento pré e pós-operatório.' },
  { id:'reports', label:'Laudos', icon:'document', description:'Rascunho de laudo para revisão antes da emissão.' },
  { id:'certificates', label:'Atestados e declarações', icon:'document', description:'Rascunho documental para revisão antes da emissão.' },
]

export function ClinicalConsultationWorkspace({ patient, profile, profileStatus, appointments, timeline, encounter, encounterLinks = [], encounterDocuments = {}, onExit, onFinish, onAutosaveState, onOpenTab, renderTool, renderHistory, alerts = [] }) {
  const savedState = encounterDraft(encounter)
  const savedOrder = Array.isArray(savedState.toolsOrder) ? savedState.toolsOrder : []
  const orderedFromServer = savedOrder.length
    ? savedOrder.map(id => TOOLS.find(tool => tool.id === id)).filter(Boolean).concat(TOOLS.filter(tool => !savedOrder.includes(tool.id)))
    : TOOLS
  const [activeTool, setActiveTool] = useState(savedState.activeTool || 'summary')
  const [orderedTools, setOrderedTools] = useState(orderedFromServer)
  const [saveState, setSaveState] = useState(encounter?.version ? 'Rascunho recuperado' : 'Preparando salvamento')
  const [finishing, setFinishing] = useState(false)
  const [reviewError, setReviewError] = useState('')
  const [showReview, setShowReview] = useState(false)

  useEffect(() => {
    if (!encounter?.id || !onAutosaveState || encounter.status === 'finalized') return undefined
    setSaveState('Salvando…')
    const timeoutId = window.setTimeout(async () => {
      try {
        await onAutosaveState({ activeTool, toolsOrder:orderedTools.map(tool => tool.id) })
        setSaveState('Salvo no servidor')
      } catch {
        setSaveState('Falha ao salvar — tente novamente')
      }
    }, 450)
    return () => window.clearTimeout(timeoutId)
  }, [activeTool, encounter?.id, encounter?.status, onAutosaveState, orderedTools])

  function moveTool(index, direction) {
    const nextIndex = index + direction
    if (nextIndex < 0 || nextIndex >= orderedTools.length) return
    setOrderedTools(current => {
      const next = [...current]
      const [item] = next.splice(index, 1)
      next.splice(nextIndex, 0, item)
      return next
    })
  }

  const active = orderedTools.find(tool => tool.id === activeTool) || TOOLS[0]
  const patientAlerts = [profile?.allergies ? `Alergias: ${profile.allergies}` : '', profile?.current_medications ? `Em uso: ${profile.current_medications}` : '', ...alerts].filter(Boolean)
  const linkedSourceLabels = {
    medical_record:'Evolução clínica',
    anamnesis:'Anamnese',
    clinical_document:'Documento clínico',
    treatment_plan:'Plano de tratamento',
    treatment_session:'Retorno do plano',
    clinical_asset:'Foto ou arquivo',
  }

  return (
    <section className="clinical-consultation-workspace" data-testid="clinical-consultation-workspace">
      <header className="clinical-consultation-header">
        <button type="button" className="clinical-consultation-back" onClick={onExit} aria-label="Voltar para a ficha">←</button>
        <div className="clinical-consultation-patient">
          <span className="clinical-consultation-avatar">{String(patient?.full_name || '?').split(/\s+/).slice(0, 2).map(part => part[0]).join('').toUpperCase()}</span>
          <div><strong>{patient?.full_name}</strong><span>Atendimento clínico · {appointments?.[0]?.label || 'Consulta avulsa'} · {encounter?.status === 'paused' ? 'retomado' : 'em andamento'}</span></div>
        </div>
        <div className="clinical-consultation-status" aria-live="polite"><span className="clinical-status-dot" />{saveState}</div>
        <Btn variant="ghost" disabled={finishing} onClick={() => { setReviewError(''); setShowReview(true) }}>Revisar e finalizar</Btn>
      </header>

      <div className="clinical-consultation-alerts">
        {profileStatus === 'loading' && <span>Verificando alertas clínicos…</span>}
        {profileStatus === 'ready' && patientAlerts.length === 0 && <span className="is-ok">Sem alertas clínicos registrados</span>}
        {patientAlerts.map(alert => <span className="is-alert" key={alert}><ClinicalIcon name="alert" size={14} />{alert}</span>)}
      </div>

      <div className="clinical-consultation-body">
        <aside className="clinical-consultation-tools" aria-label="Ferramentas do atendimento">
          <div className="clinical-consultation-tools__heading"><span>Atendimento</span><small>Ferramentas</small></div>
          {orderedTools.map((tool, index) => (
            <div className="clinical-tool-row" key={tool.id}>
              <button type="button" className={activeTool === tool.id ? 'is-active' : ''} onClick={() => setActiveTool(tool.id)} title={tool.description}><ClinicalIcon name={tool.icon} size={16} /><span>{tool.label}</span></button>
              <div className="clinical-tool-order" aria-label={`Reordenar ${tool.label}`}><button type="button" onClick={() => moveTool(index, -1)} disabled={index === 0} aria-label={`Mover ${tool.label} para cima`}>↑</button><button type="button" onClick={() => moveTool(index, 1)} disabled={index === orderedTools.length - 1} aria-label={`Mover ${tool.label} para baixo`}>↓</button></div>
            </div>
          ))}
          <div className="clinical-consultation-tools__footer">A ordem e a ferramenta ativa são salvas no atendimento e podem ser retomadas depois.</div>
        </aside>

        <div className="clinical-consultation-workspace__editor">{renderTool(active)}</div>

        <aside className="clinical-consultation-history" aria-label="Contexto do paciente">
          <div className="clinical-consultation-history__heading"><span>Contexto</span><strong>Histórico rápido</strong></div>
          <div className="clinical-history-summary"><strong>{timeline?.length || 0}</strong><span>registros na linha do tempo</span></div>
          {renderHistory ? renderHistory() : <p>O histórico clínico aparecerá aqui durante o atendimento.</p>}
          <div className="clinical-encounter-linked-summary">
            <strong>{encounterLinks.length}</strong>
            <span>registros vinculados a este atendimento</span>
            {encounterLinks.length > 0 && <div>{encounterLinks.slice(0, 5).map(link => <small key={link.id}>{linkedSourceLabels[link.source_type] || 'Registro clínico'}</small>)}</div>}
            {encounterDocuments.total > 0 && <span>{encounterDocuments.total} documento(s): {encounterDocuments.signed} assinado(s), {encounterDocuments.pending} pendente(s)</span>}
          </div>
          <button type="button" className="clinical-history-link" onClick={() => onOpenTab('timeline')}>Abrir histórico completo →</button>
        </aside>
      </div>

      {showReview && <div className="clinical-review-overlay" role="dialog" aria-modal="true" aria-labelledby="clinical-review-title"><div className="clinical-review-dialog"><span className="clinical-eyebrow">Finalização segura</span><h2 id="clinical-review-title">Revise antes de finalizar</h2><p>O atendimento será fechado no servidor. Registros do prontuário e documentos já emitidos continuam preservados; emissão e assinatura permanecem estados independentes.</p><div className="clinical-review-list"><span>Paciente identificado</span><span>Rascunho salvo no servidor</span><span>{encounterLinks.length} registro(s) vinculado(s) a este atendimento</span>{encounterDocuments.total > 0 && <span>{encounterDocuments.total} documento(s) · {encounterDocuments.pending + encounterDocuments.attention} pendente(s) de emissão ou assinatura</span>}</div>{reviewError && <div className="clinical-form-error" role="alert">{reviewError}</div>}<div className="clinical-review-actions"><Btn variant="ghost" disabled={finishing} onClick={() => setShowReview(false)}>Continuar atendimento</Btn><Btn disabled={finishing} onClick={async () => { setFinishing(true); setReviewError(''); try { await onFinish?.(); setShowReview(false) } catch (nextError) { setReviewError(nextError.message || 'Não foi possível finalizar o atendimento.') } finally { setFinishing(false) } }}>{finishing ? 'Finalizando…' : 'Finalizar atendimento'}</Btn></div></div></div>}
    </section>
  )
}
