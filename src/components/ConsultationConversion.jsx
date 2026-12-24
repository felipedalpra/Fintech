import { useCallback, useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { C } from '../theme.js'
import { formatDateBR, today } from '../utils.js'
import { useAuth } from '../context/AuthContext.jsx'
import { useUserRole } from '../context/UserRoleContext.jsx'
import { Btn, FInput, Pager } from './UI.jsx'
import { ListExportButton } from './ListExportButton.jsx'
import { paginate } from '../lib/listPagination.js'
import { buildConsultationConversion, localDate, summarizeConversion, withoutSurgery } from '../lib/consultationConversion.js'
import { loadConversionDataset } from '../lib/consultationConversionStore.js'
import './PatientOriginInsights.css'

const WAITING_OPTIONS = [30, 60, 90, 180].map(days => ({ v:String(days), l:`Há mais de ${days} dias` }))
const plural = (count, one, many) => `${count} ${count === 1 ? one : many}`

export function ConsultationConversion({ data, period }) {
  const { user } = useAuth()
  const { ownerId } = useUserRole()
  const clinicOwner = ownerId || user?.id
  const navigate = useNavigate()
  const [dataset, setDataset] = useState(null)
  const [failed, setFailed] = useState(false)
  const [waitingDays, setWaitingDays] = useState('60')

  const load = useCallback(async () => {
    if (!clinicOwner) return
    const { data:loaded, error } = await loadConversionDataset(clinicOwner).catch(caught => ({ error:caught }))
    setFailed(Boolean(error))
    if (!error) setDataset(loaded)
  }, [clinicOwner])
  useEffect(() => { load() }, [load])

  const result = useMemo(() => (dataset ? buildConsultationConversion(dataset, data || {}, { today:today() }) : null), [dataset, data])
  const summary = useMemo(() => {
    const from = period ? localDate(new Date(Date.now() - period * 86400000).toISOString()) : ''
    return result && summarizeConversion(result.people, { from })
  }, [result, period])

  const panel = { background:C.card, border:`1px solid ${C.border}`, borderRadius:16, padding:18 }
  const h3 = { margin:'0 0 3px', fontSize:14, fontWeight:800, color:C.text }
  const sub = { fontSize:12, color:C.textSub, lineHeight:1.5 }
  const figure = { fontSize:25, fontWeight:800, color:C.text, fontVariantNumeric:'tabular-nums', letterSpacing:'-0.02em', margin:'6px 0 4px' }

  if (failed) {
    return (
      <div className="crm-panel" style={{ ...panel, marginBottom:14 }}>
        <h3 style={h3}>Da consulta à cirurgia</h3>
        <div role="alert" style={{ ...sub, marginBottom:12 }}>Não foi possível carregar estes indicadores agora.</div>
        <Btn variant="ghost" onClick={load}>Tentar novamente</Btn>
      </div>
    )
  }
  if (!summary) return <div style={{ ...panel, ...sub, marginBottom:14 }}>Carregando consultas e cirurgias…</div>

  const waiting = withoutSurgery(result.people, Number(waitingDays))
  const openPatient = (item, tab) => navigate(`/app/patients?patient=${item.patientId}&tab=${tab}`)
  const exportExcel = async () => {
    const { exportConversion } = await import('../lib/consultationConversionExport.js')
    exportConversion({ cohort:summary.cohort, waiting, review:result.review }, today())
  }

  return (
    <section aria-label="Da consulta à cirurgia" className="origin-insights">
      <div className="crm-panel" style={panel}>
        <div className="origin-head">
          <div>
            <h3 style={h3}>Da consulta à cirurgia</h3>
            <div style={sub}>Pessoas com a primeira avaliação ou retorno no período.</div>
          </div>
          <ListExportButton onExport={exportExcel} disabled={!summary.consulted && !waiting.length && !result.review.length} />
        </div>
        <div className="conversion-figures">
          <div>
            <div style={sub}>Consultas que viraram cirurgia</div>
            <div style={figure} data-testid="conversion-rate">{summary.rate == null ? '—' : `${summary.toReview ? 'Pelo menos ' : ''}${Math.round(summary.rate * 100)}%`}</div>
            <div style={sub}>{summary.consulted
              ? `${summary.converted} de ${plural(summary.consulted, 'pessoa', 'pessoas')}: ${plural(summary.operated, 'operou', 'operaram')} e ${summary.scheduled} com cirurgia marcada.${summary.toReview ? ` Mais ${plural(summary.toReview, 'pessoa', 'pessoas')} a conferir.` : ''}`
              : 'Ninguém fez a primeira consulta neste período.'}</div>
          </div>
          <div>
            <div style={sub}>Tempo até a cirurgia</div>
            <div style={figure} data-testid="conversion-days">{summary.medianDays == null ? '—' : plural(Math.round(summary.medianDays), 'dia', 'dias')}</div>
            <div style={sub}>{summary.converted ? `Mediana entre a primeira consulta e a cirurgia feita ou marcada (${plural(summary.converted, 'pessoa', 'pessoas')}).` : 'Aparece com a primeira cirurgia do período.'}</div>
          </div>
        </div>
      </div>

      <div className="origin-two">
        <div className="crm-panel" style={panel}>
          <div className="origin-head">
            <div style={{ flex:'1 1 200px' }}>
              <h3 style={h3}>Consultou e não operou</h3>
              <div style={sub}>{plural(waiting.length, 'pessoa', 'pessoas')} sem cirurgia registrada desde a última consulta, em qualquer período.</div>
            </div>
            <FInput label="Última consulta" value={waitingDays} onChange={setWaitingDays} options={WAITING_OPTIONS} />
          </div>
          <PeopleList key={waitingDays} rows={waiting} empty="Ninguém nesta situação." detail={item => `${formatDateBR(item.lastConsultation)}, há ${plural(item.daysSince, 'dia', 'dias')}`}
            onOpen={item => openPatient(item, 'resumo')} onWhatsApp={item => openPatient(item, 'whatsapp')} testId="waiting-pager" />
        </div>
        <div className="crm-panel" style={panel}>
          <h3 style={h3}>Cirurgias a conferir</h3>
          <div style={{ ...sub, marginBottom:14 }}>{plural(result.review.length, 'pessoa tem', 'pessoas têm')} sinal de cirurgia, mas nenhuma cadastrada. Podem ter operado antes do sistema. Ao cadastrar a cirurgia, a pessoa sai desta lista e os números se corrigem.</div>
          <PeopleList rows={result.review} empty="Nada a conferir." detail={item => item.reason} onOpen={item => openPatient(item, 'resumo')} testId="review-pager" />
        </div>
      </div>
    </section>
  )
}

function PeopleList({ rows, empty, detail, onOpen, onWhatsApp, testId }) {
  const [page, setPage] = useState(1)
  const view = paginate(rows, page, 8)
  if (!rows.length) return <div style={{ color:C.textSub, fontSize:13, padding:'14px 0' }}>{empty}</div>
  return (
    <>
      <ul className="conversion-list">
        {view.rows.map(item => (
          <li key={item.id} style={{ borderTop:`1px solid ${C.border}` }}>
            <div>
              {item.patientId
                ? <button type="button" onClick={() => onOpen(item)} style={{ color:C.text }}>{item.name}</button>
                : <strong style={{ color:C.text }}>{item.name}</strong>}
              <small style={{ color:C.textSub }}>{detail(item)}</small>
            </div>
            {onWhatsApp && <Btn variant="ghost" onClick={() => onWhatsApp(item)} disabled={!item.phone} title={item.phone ? undefined : 'Paciente sem telefone'} aria-label={`WhatsApp de ${item.name}`} style={{ minHeight:40 }}>WhatsApp</Btn>}
          </li>
        ))}
      </ul>
      {view.needed && <Pager view={view} onPage={setPage} label="pessoas" testId={testId} />}
    </>
  )
}
