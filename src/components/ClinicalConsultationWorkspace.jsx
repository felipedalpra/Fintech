import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { Btn } from './UI.jsx'
import { ClinicalIcon } from './ClinicalIcons.jsx'
import { ClinicalConsultationContextPanel } from './ClinicalConsultationContextPanel.jsx'
import { encounterDraft } from '../lib/clinicalEncounterClient.js'
import './ClinicalEncounterContext.css'

const TOOLS = [
  { id:'summary', group:'consultation', label:'Anamnese', icon:'document', description:'Queixa principal, histórico e informações clínicas.' },
  { id:'record', group:'consultation', label:'Evolução clínica', icon:'document', description:'Registro clínico imutável e auditado.' },
  { id:'timeline', group:'consultation', label:'Histórico', icon:'document', description:'Linha do tempo do paciente.' },
  { id:'prescription', group:'conduct', label:'Prescrição', icon:'document', description:'Receitas independentes no atendimento.' },
  { id:'exams', group:'conduct', label:'Pedido de exames', icon:'document', description:'Emissão e histórico de pedidos.' },
  { id:'nutrition', group:'conduct', label:'Plano alimentar', icon:'document', description:'Rascunho revisável de refeições, restrições e suplementos.' },
  { id:'goals', group:'conduct', label:'Metas', icon:'check-circle', description:'Objetivos mensuráveis e acompanhamento.' },
  { id:'energy', group:'conduct', label:'Gasto energético', icon:'document', description:'Premissas e estimativa auxiliar para revisão médica.' },
  { id:'orientations', group:'conduct', label:'Orientações', icon:'document', description:'Cuidados, sinais de alerta e retorno.' },
  { id:'treatment', group:'conduct', label:'Plano e retorno', icon:'check-circle', description:'Conduta, sessões e retorno.' },
  { id:'body', group:'assessment', label:'Avaliação corporal', icon:'document', description:'Medidas, composição corporal e observações.' },
  { id:'surgery', group:'surgery', label:'Planejamento cirúrgico', icon:'document', description:'Planejamento pré e pós-operatório.' },
  { id:'files', group:'surgery', label:'Fotos e documentos', icon:'image', description:'Arquivos clínicos protegidos.' },
  { id:'reports', group:'documents', label:'Laudos', icon:'document', description:'Rascunho de laudo para revisão antes da emissão.' },
  { id:'certificates', group:'documents', label:'Atestados e declarações', icon:'document', description:'Rascunho documental para revisão antes da emissão.' },
]

const TOOL_GROUPS = [
  { id:'consultation', label:'Consulta' },
  { id:'conduct', label:'Conduta' },
  { id:'assessment', label:'Avaliação' },
  { id:'surgery', label:'Cirurgia' },
  { id:'documents', label:'Documentos' },
]

export function ClinicalConsultationWorkspace({ patient, profile, profileStatus, appointments, timeline, encounter, encounterLinks = [], encounterDocuments = {}, ownerId = '', canPrescribe = false, onExit, onFinish, onAutosaveState, onOpenTab, onApplyProtocol, renderTool, renderHistory, alerts = [] }) {
  const savedState = encounterDraft(encounter)
  const savedOrder = Array.isArray(savedState.toolsOrder) ? savedState.toolsOrder : []
  const orderedFromServer = savedOrder.length
    ? savedOrder.map(id => TOOLS.find(tool => tool.id === id)).filter(Boolean).concat(TOOLS.filter(tool => !savedOrder.includes(tool.id)))
    : TOOLS
  const [activeTool, setActiveTool] = useState('summary')
  const [orderedTools, setOrderedTools] = useState(orderedFromServer)
  const [saveState, setSaveState] = useState(encounter?.version ? 'Rascunho recuperado' : 'Preparando salvamento')
  const [finishing, setFinishing] = useState(false)
  const [reviewError, setReviewError] = useState('')
  const [showReview, setShowReview] = useState(false)
  const [historyOpen, setHistoryOpen] = useState(true)
  const [contextMode, setContextMode] = useState('history')
  const [finished, setFinished] = useState(encounter?.status === 'finalized')

  // Cada início ou retomada abre a visão clínica geral. O último campo salvo
  // continua preservado nos dados, mas não pode esconder as demais etapas do
  // atendimento para o próximo usuário que abrir a sessão.
  useEffect(() => {
    setActiveTool('summary')
    setFinished(encounter?.status === 'finalized')
  }, [encounter?.id])

  useEffect(() => {
    const previousHtmlOverflow = document.documentElement.style.overflow
    const previousBodyOverflow = document.body.style.overflow
    document.documentElement.style.overflow = 'hidden'
    document.body.style.overflow = 'hidden'
    document.body.dataset.clinicalConsultation = 'true'
    return () => {
      document.documentElement.style.overflow = previousHtmlOverflow
      document.body.style.overflow = previousBodyOverflow
      delete document.body.dataset.clinicalConsultation
    }
  }, [])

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
    const currentTool = orderedTools[index]
    const groupIndexes = orderedTools.reduce((indexes, tool, toolIndex) => {
      if (tool.group === currentTool?.group) indexes.push(toolIndex)
      return indexes
    }, [])
    const groupPosition = groupIndexes.indexOf(index)
    const nextIndex = groupIndexes[groupPosition + direction]
    if (nextIndex === undefined) return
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

  return createPortal((
    <section
      className="clinical-consultation-workspace"
      data-testid="clinical-consultation-workspace"
      data-immersive="true"
      style={{
        '--clinical-bg':'var(--bg)',
        '--clinical-surface':'var(--surface)',
        '--clinical-card':'var(--surface)',
        '--clinical-hover':'var(--surface-2)',
        '--clinical-border':'var(--border)',
        '--clinical-border-bright':'var(--action)',
        '--clinical-text':'var(--text)',
        '--clinical-sub':'var(--text-2)',
        '--clinical-dim':'var(--text-2)',
        '--clinical-accent':'var(--action)',
        '--clinical-green':'var(--positive)',
        '--clinical-yellow':'var(--warning)',
        '--clinical-red':'var(--negative)',
        '--clinical-purple':'#A97BD0',
      }}
    >
      <header className="clinical-consultation-header">
        <button type="button" className="clinical-consultation-back" onClick={onExit} aria-label="Voltar para a ficha">←</button>
        <div className="clinical-consultation-patient">
          <span className="clinical-consultation-avatar">{String(patient?.full_name || '?').split(/\s+/).slice(0, 2).map(part => part[0]).join('').toUpperCase()}</span>
          <div><strong>{patient?.full_name}</strong><span>Atendimento clínico · {appointments?.[0]?.label || 'Consulta avulsa'} · {encounter?.status === 'paused' ? 'retomado' : 'em andamento'}</span></div>
        </div>
        <div className="clinical-consultation-status" aria-live="polite"><span className="clinical-status-dot" />{finished ? 'Atendimento finalizado' : saveState}</div>
        <button type="button" className="clinical-context-button" onClick={() => setHistoryOpen(open => !open)} aria-pressed={historyOpen}>{historyOpen ? 'Ocultar histórico' : 'Histórico'}</button>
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
          {TOOL_GROUPS.map(group => {
            const groupTools = orderedTools.filter(tool => tool.group === group.id)
            return <div className="clinical-tool-group" key={group.id}>
              <div className="clinical-tool-group__label">{group.label}</div>
              {groupTools.map((tool, groupPosition) => {
                const index = orderedTools.findIndex(item => item.id === tool.id)
                return <div className="clinical-tool-row" key={tool.id}>
                  <button type="button" disabled={finished} className={activeTool === tool.id ? 'is-active' : ''} onClick={() => setActiveTool(tool.id)} title={tool.description}><ClinicalIcon name={tool.icon} size={16} /><span>{tool.label}</span></button>
                  <div className="clinical-tool-order" aria-label={`Reordenar ${tool.label}`}><button type="button" onClick={() => moveTool(index, -1)} disabled={groupPosition === 0} aria-label={`Mover ${tool.label} para cima`}>↑</button><button type="button" onClick={() => moveTool(index, 1)} disabled={groupPosition === groupTools.length - 1} aria-label={`Mover ${tool.label} para baixo`}>↓</button></div>
                </div>
              })}
            </div>
          })}
          <div className="clinical-consultation-tools__footer">A ordem e a ferramenta ativa são salvas no atendimento e podem ser retomadas depois.</div>
        </aside>

        <main className="clinical-consultation-workspace__editor" aria-label={`Editor de ${active.label}`}>
          <div className="clinical-consultation-editor__context">
            <div>
              <span className="clinical-eyebrow">Consulta / Ferramentas clínicas</span>
              <h1>{active.label}</h1>
              <p>{active.description}</p>
            </div>
            <div className="clinical-consultation-editor__actions">
              <button type="button" className="clinical-context-button" onClick={() => setHistoryOpen(true)}>Histórico</button>
              <button type="button" className="clinical-context-button" disabled={finished} onClick={() => setShowReview(true)}>Revisar atendimento</button>
            </div>
          </div>
          <div className="clinical-consultation-document-frame">{renderTool(active)}</div>
        </main>

        <aside className={`clinical-consultation-history${historyOpen ? ' is-open' : ' is-collapsed'}`} aria-label="Contexto do paciente">
          <button type="button" className="clinical-history-toggle" onClick={() => setHistoryOpen(open => !open)} aria-expanded={historyOpen}>
            <span><span className="clinical-eyebrow">Contexto</span><strong>Histórico rápido</strong></span>
            <span aria-hidden="true">{historyOpen ? '−' : '+'}</span>
          </button>
          {historyOpen && <>
            <div className="clinical-context-tabs" role="tablist" aria-label="Contexto da consulta">
              {[['history', 'Histórico'], ['models', 'Modelos'], ['protocols', 'Protocolos']].map(([id, label]) => <button key={id} type="button" role="tab" aria-selected={contextMode === id} className={contextMode === id ? 'is-active' : ''} onClick={() => setContextMode(id)}>{label}</button>)}
            </div>
            {contextMode === 'history' ? <div className="clinical-consultation-history__content">
              <div className="clinical-history-summary"><strong>{timeline?.length || 0}</strong><span>registros na linha do tempo</span></div>
              {renderHistory ? renderHistory() : <p>O histórico clínico aparecerá aqui durante o atendimento.</p>}
              <div className="clinical-encounter-linked-summary">
                <strong>{encounterLinks.length}</strong>
                <span>registros vinculados a este atendimento</span>
                {encounterLinks.length > 0 && <div>{encounterLinks.slice(0, 5).map(link => <small key={link.id}>{linkedSourceLabels[link.source_type] || 'Registro clínico'}</small>)}</div>}
                {encounterDocuments.total > 0 && <span>{encounterDocuments.total} documento(s): {encounterDocuments.signed} assinado(s), {encounterDocuments.pending} pendente(s)</span>}
              </div>
              <button type="button" className="clinical-history-link" onClick={() => onOpenTab('timeline')}>Abrir histórico completo →</button>
            </div> : <ClinicalConsultationContextPanel ownerId={ownerId} mode={contextMode} activeTool={activeTool} canPrescribe={canPrescribe} onApplyProtocol={onApplyProtocol} />}
          </>}
        </aside>
      </div>

      {showReview && <div className="clinical-review-overlay" role="dialog" aria-modal="true" aria-labelledby="clinical-review-title"><div className="clinical-review-dialog"><span className="clinical-eyebrow">Finalização do atendimento</span><h2 id="clinical-review-title">Revise antes de finalizar</h2><p>Confira os dados antes de concluir. Registros do prontuário e documentos já emitidos continuam preservados, e cada etapa pode ser acompanhada na Central de Documentos.</p><div className="clinical-review-list"><span>Paciente identificado</span><span>Rascunho salvo com sucesso</span><span>{encounterLinks.length} registro(s) vinculado(s) a este atendimento</span>{encounterDocuments.total > 0 && <span>{encounterDocuments.total} documento(s) · {encounterDocuments.pending + encounterDocuments.attention} pendente(s) de emissão ou assinatura</span>}</div>{reviewError && <div className="clinical-form-error" role="alert">{reviewError}</div>}<div className="clinical-review-actions"><Btn variant="ghost" disabled={finishing} onClick={() => setShowReview(false)}>Continuar atendimento</Btn><Btn disabled={finishing} onClick={async () => { setFinishing(true); setReviewError(''); try { await onFinish?.(); setFinished(true); setShowReview(false) } catch (nextError) { setReviewError(nextError.message || 'Não foi possível finalizar o atendimento.') } finally { setFinishing(false) } }}>{finishing ? 'Finalizando…' : 'Finalizar atendimento'}</Btn></div></div></div>}
      {finished && <div className="clinical-review-overlay clinical-delivery-overlay" role="dialog" aria-modal="true" aria-labelledby="clinical-delivery-title"><div className="clinical-review-dialog clinical-delivery-dialog"><span className="clinical-eyebrow">Atendimento concluído</span><h2 id="clinical-delivery-title">Registros preservados e prontos para entrega</h2><p>O atendimento foi finalizado. A emissão, assinatura, impressão e compartilhamento continuam como estados independentes e podem ser acompanhados na Central de Documentos.</p><div className="clinical-review-list"><span>{encounterLinks.length} registro(s) consolidado(s) no atendimento</span><span>{encounterDocuments.total || 0} documento(s) vinculado(s)</span><span>{encounterDocuments.signed || 0} documento(s) assinado(s) · {encounterDocuments.pending || 0} pendente(s)</span></div><div className="clinical-review-actions"><Btn variant="ghost" onClick={onExit}>Voltar para a clínica</Btn><Btn onClick={() => onOpenTab('documents')}>Abrir Central de Documentos</Btn></div></div></div>}
    </section>
  ), document.body)
}
