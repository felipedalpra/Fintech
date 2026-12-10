import { useEffect, useMemo, useState } from 'react'
import { encounterDraft } from '../lib/clinicalEncounterClient.js'
import { applyProtocolToEncounterDraft, calculateBodyMassIndex, calculateEnergyEstimate } from '../lib/clinicalEncounterDraft.js'
import { Btn } from './UI.jsx'
import { ClinicalRichTextEditor } from './ClinicalRichTextEditor.jsx'
import './ClinicalEncounterDraftTool.css'

const TOOL_COPY = {
  body:{ eyebrow:'Avaliação clínica', title:'Avaliação corporal', description:'Registre medidas e observações para acompanhar a evolução longitudinal do paciente.' },
  nutrition:{ eyebrow:'Conduta', title:'Plano alimentar', description:'Monte um rascunho revisável para a consulta. Nada é confirmado automaticamente.' },
  goals:{ eyebrow:'Acompanhamento', title:'Metas', description:'Defina objetivos mensuráveis e combine como serão acompanhados.' },
  energy:{ eyebrow:'Avaliação clínica', title:'Gasto energético', description:'Registre as premissas do cálculo e o valor que será revisado pela médica.' },
  orientations:{ eyebrow:'Orientações', title:'Orientações ao paciente', description:'Organize instruções de cuidado, sinais de alerta e próximos passos.' },
  surgery:{ eyebrow:'Cirurgia plástica', title:'Planejamento cirúrgico', description:'Estruture o planejamento pré e pós-operatório dentro do atendimento atual.' },
  reports:{ eyebrow:'Documentos', title:'Laudos', description:'Prepare um rascunho para revisão antes de emitir qualquer documento.' },
  certificates:{ eyebrow:'Documentos', title:'Atestados e declarações', description:'Prepare o conteúdo para revisão. A emissão documental permanece uma ação explícita.' },
}

const FIELDS = {
  body:[['weight','Peso (kg)','number','Ex.: 68,4'],['height','Altura (cm)','number','Ex.: 165'],['body_fat','Gordura corporal (%)','number','Opcional'],['waist','Circunferência abdominal (cm)','number','Opcional'],['observations','Observações clínicas','textarea','Assimetria, edema, composição corporal ou outros achados']],
  nutrition:[['meals','Plano alimentar','textarea','Refeições, porções e horários'],['restrictions','Restrições e preferências','textarea','Alergias, intolerâncias e preferências relatadas'],['supplements','Suplementos e observações','textarea','Registrar somente após revisão médica']],
  goals:[['goals','Metas combinadas','textarea','Uma meta por linha'],['measures','Como medir evolução','textarea','Indicadores, fotos, medidas ou sintomas'],['review','Data ou condição de revisão','text','Ex.: retorno em 30 dias']],
  energy:[['weight','Peso usado no cálculo (kg)','number','Ex.: 68,4'],['height','Altura usada no cálculo (cm)','number','Ex.: 165'],['age','Idade usada no cálculo','number','Ex.: 42'],['activity','Fator de atividade','number','Ex.: 1,4'],['assumptions','Premissas e observações','textarea','Fórmula, limitações e ajustes previstos']],
  orientations:[['instructions','Orientações','textarea','Cuidados, sinais de alerta, medicações e próximos passos'],['return','Retorno e contato','textarea','Quando retornar e em que situação procurar a clínica']],
  surgery:[['procedure','Procedimento planejado','text','Ex.: Abdominoplastia'],['objective','Objetivo clínico e estético','textarea','Expectativas e resultado discutido'],['preop','Plano pré-operatório','textarea','Exames, preparo, riscos e consentimentos a conferir'],['postop','Plano pós-operatório','textarea','Cuidados, restrições e acompanhamento'],['milestones','Marcos e retornos','textarea','Datas ou etapas previstas']],
  reports:[['type','Tipo de laudo','text','Ex.: Laudo clínico'],['findings','Achados','textarea','Descreva os achados relevantes'],['conclusion','Conclusão','textarea','Conclusão para revisão médica']],
  certificates:[['type','Tipo de documento','text','Ex.: Declaração de comparecimento'],['period','Período ou data','text','Ex.: 30/11/2026'],['content','Conteúdo','textarea','Texto que será revisado antes da emissão']],
}

export function ClinicalEncounterDraftTool({ tool, encounter, onAutosaveState, initialProtocolApplication, onProtocolApplicationConsumed }) {
  const copy = TOOL_COPY[tool.id] || { eyebrow:'Atendimento', title:tool.label, description:tool.description }
  const initial = encounterDraft(encounter).toolDrafts?.[tool.id] || {}
  const [draft, setDraft] = useState(initial)
  const [saveState, setSaveState] = useState('Rascunho do atendimento')

  useEffect(() => {
    setDraft(encounterDraft(encounter).toolDrafts?.[tool.id] || {})
    setSaveState('Rascunho recuperado')
  }, [encounter?.id, tool.id])

  useEffect(() => {
    if (!initialProtocolApplication) return
    setDraft(current => applyProtocolToEncounterDraft(initialProtocolApplication.version, tool.id, current))
    setSaveState('Modelo aplicado como rascunho')
    onProtocolApplicationConsumed?.()
  }, [initialProtocolApplication?.id, onProtocolApplicationConsumed, tool.id])

  useEffect(() => {
    if (!encounter?.id || !onAutosaveState) return undefined
    setSaveState('Salvando…')
    const timeoutId = window.setTimeout(async () => {
      try {
        await onAutosaveState({ toolDrafts:{ [tool.id]:draft } })
        setSaveState('Salvo com sucesso')
      } catch {
        setSaveState('Falha ao salvar — tente novamente')
      }
    }, 450)
    return () => window.clearTimeout(timeoutId)
  }, [draft, encounter?.id, onAutosaveState, tool.id])

  const bmi = useMemo(() => tool.id === 'body' ? calculateBodyMassIndex(draft.weight, draft.height) : null, [draft.height, draft.weight, tool.id])
  const energy = useMemo(() => tool.id === 'energy' ? calculateEnergyEstimate(draft.weight, draft.height, draft.age, draft.activity) : null, [draft.activity, draft.age, draft.height, draft.weight, tool.id])

  function update(field, value) { setDraft(current => ({ ...current, [field]:value })) }

  return (
    <section className="clinical-draft-tool" data-testid={`clinical-draft-tool-${tool.id}`}>
      <header><div><span>{copy.eyebrow}</span><h2>{copy.title}</h2><p>{copy.description}</p></div><small aria-live="polite">{saveState}</small></header>
      {tool.id === 'body' && <div className="clinical-draft-result"><span>IMC calculado a partir do rascunho</span><strong>{bmi ?? '—'}</strong><small>Valor auxiliar; não substitui avaliação clínica.</small></div>}
      {tool.id === 'energy' && <div className="clinical-draft-result"><span>Estimativa inicial</span><strong>{energy ? `${energy} kcal/dia` : '—'}</strong><small>Revise fórmula, composição corporal e contexto antes de orientar.</small></div>}
      <div className="clinical-draft-fields">{(FIELDS[tool.id] || []).map(([field, label, type, placeholder]) => <label key={field} className={type === 'textarea' ? 'is-wide' : ''}><span>{label}</span>{type === 'textarea' ? <ClinicalRichTextEditor ariaLabel={label} value={draft[field] || ''} onChange={value => update(field, value)} placeholder={placeholder} /> : <input type={type} value={draft[field] || ''} onChange={event => update(field, event.target.value)} placeholder={placeholder} />}</label>)}</div>
      <footer><span>Este conteúdo fica no rascunho versionado do atendimento até a finalização.</span><Btn variant="ghost" onClick={() => setDraft({})}>Limpar rascunho</Btn></footer>
    </section>
  )
}
