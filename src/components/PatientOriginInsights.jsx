import { useCallback, useEffect, useMemo, useState } from 'react'
import { C } from '../theme.js'
import { today } from '../utils.js'
import { useAuth } from '../context/AuthContext.jsx'
import { useUserRole } from '../context/UserRoleContext.jsx'
import { Btn, Modal, Pager } from './UI.jsx'
import { ListExportButton } from './ListExportButton.jsx'
import { PatientOriginCard } from './PatientOrigin.jsx'
import { paginate } from '../lib/listPagination.js'
import { loadOriginDataset } from '../lib/patientOriginStore.js'
import { buildOriginPeople, localDate, summarizeOrigins } from '../lib/patientOriginMetrics.js'
import './PatientOriginInsights.css'

const PERIODS = [{ v:30, l:'30 dias' }, { v:90, l:'90 dias' }, { v:365, l:'12 meses' }, { v:0, l:'Tudo' }]
const REFERRERS_SHOWN = 10
const brl = value => value.toLocaleString('pt-BR', { style:'currency', currency:'BRL', maximumFractionDigits:0 })
const share = (part, total) => (total ? `${Math.round((part / total) * 100)}%` : '')

// De onde vêm os pacientes, quem indica e quanto tempo seguiam no Instagram. Receita só aparece
// para administração e gestão; a equipe vê e baixa os mesmos números sem valores.
export function PatientOriginInsights({ data, period }) {
  const { user } = useAuth()
  const { ownerId, role } = useUserRole()
  const clinicOwner = ownerId || user?.id
  const showRevenue = role === 'admin' || role === 'gestao'
  const [dataset, setDataset] = useState(null)
  const [failed, setFailed] = useState(false)
  const [completing, setCompleting] = useState(false)
  const [allReferrers, setAllReferrers] = useState(false)

  const load = useCallback(async () => {
    if (!clinicOwner) return
    const { data:loaded, error } = await loadOriginDataset(clinicOwner).catch(caught => ({ error:caught }))
    setFailed(Boolean(error))
    if (!error) setDataset(loaded)
  }, [clinicOwner])
  useEffect(() => { load() }, [load])

  const summary = useMemo(() => {
    if (!dataset) return null
    const from = period ? localDate(new Date(Date.now() - period * 86400000).toISOString()) : ''
    return summarizeOrigins(buildOriginPeople(dataset, data || {}, { today:today() }), { from })
  }, [dataset, data, period])

  const panel = { background:C.card, border:`1px solid ${C.border}`, borderRadius:16, padding:18 }
  const h3 = { margin:'0 0 3px', fontSize:14, fontWeight:800, color:C.text }
  const sub = { fontSize:12, color:C.textSub, lineHeight:1.5 }

  if (failed) {
    return (
      <div className="crm-panel" style={{ ...panel, marginBottom:14 }}>
        <h3 style={h3}>Origem dos pacientes</h3>
        <div role="alert" style={{ ...sub, marginBottom:12 }}>Não foi possível carregar as origens agora.</div>
        <Btn variant="ghost" onClick={load}>Tentar novamente</Btn>
      </div>
    )
  }
  if (!summary) return <div style={{ ...panel, ...sub, marginBottom:14 }}>Carregando origens…</div>

  const exportExcel = async () => {
    const { exportPatientOrigins } = await import('../lib/patientOriginExport.js')
    exportPatientOrigins(summary, { includeRevenue:showRevenue, date:today() })
  }
  const referrers = allReferrers ? summary.byReferrer : summary.byReferrer.slice(0, REFERRERS_SHOWN)

  return (
    <section aria-label="Origem dos pacientes" className="origin-insights">
      <div className="crm-panel" style={panel}>
        <div className="origin-head">
          <div>
            <h3 style={h3}>Origem dos pacientes</h3>
            <div style={sub}>Pacientes e leads que chegaram no período e o que já fizeram até hoje.</div>
          </div>
          <ListExportButton onExport={exportExcel} disabled={summary.cohort.length === 0} />
        </div>
        {summary.missing.length > 0 && (
          <div className="origin-missing" style={{ background:C.surface, border:`1px solid ${C.border}`, color:C.text }}>
            <span><strong>{summary.missing.length} de {summary.cohort.length}</strong> {summary.cohort.length === 1 ? 'pessoa' : 'pessoas'} sem origem registrada. {summary.missing.length === 1 ? 'Ela não entra' : 'Elas não entram'} nas tabelas abaixo.</span>
            <Btn variant="ghost" onClick={() => setCompleting(true)}>Completar origens</Btn>
          </div>
        )}
        <SummaryTable label="Origem" rows={summary.bySource} showRevenue={showRevenue}
          empty={summary.cohort.length ? 'Nenhuma origem registrada no período.' : 'Ninguém chegou neste período.'} />
      </div>

      <div className="origin-two">
        <div className="crm-panel" style={panel}>
          <h3 style={h3}>Quem mais indica</h3>
          <div style={{ ...sub, marginBottom:12 }}>Quantas pessoas cada um trouxe.</div>
          <SummaryTable label="Quem indicou" rows={referrers} showRevenue={showRevenue} empty="Nenhuma indicação registrada no período."
            note={row => (row.isPatient ? 'Paciente' : '')} />
          {summary.byReferrer.length > REFERRERS_SHOWN && (
            <Btn variant="ghost" onClick={() => setAllReferrers(value => !value)} style={{ marginTop:12 }}>{allReferrers ? 'Ver menos' : `Ver todos (${summary.byReferrer.length})`}</Btn>
          )}
          {summary.referredWithoutName > 0 && <div style={{ ...sub, marginTop:12 }}>{summary.referredWithoutName} {summary.referredWithoutName === 1 ? 'indicação' : 'indicações'} sem o nome de quem indicou.</div>}
        </div>
        <div className="crm-panel" style={panel}>
          <h3 style={h3}>Instagram: há quanto tempo seguia</h3>
          <div style={{ ...sub, marginBottom:12 }}>Tempo que a pessoa seguia o perfil quando chegou.</div>
          <SummaryTable label="Tempo" rows={summary.byFollowTime} showRevenue={showRevenue} empty="Ninguém do Instagram registrado no período." />
        </div>
      </div>
      {showRevenue && <div style={{ ...sub, color:C.textSub }}>Receita: valor das consultas, cirurgias e outras entradas ligadas ao paciente até hoje, sem os cancelados, pagos ou não. É a mesma conta do DRE.</div>}

      <CompleteOrigins open={completing} people={summary.missing} onClose={() => { setCompleting(false); load() }} />
    </section>
  )
}

function SummaryTable({ label, rows, showRevenue, empty, note }) {
  if (!rows.length) return <div style={{ color:C.textSub, fontSize:13, padding:'14px 0' }}>{empty}</div>
  const max = Math.max(...rows.map(row => row.people), 1)
  const th = { color:C.textSub, borderBottom:`1px solid ${C.border}` }
  const td = { color:C.text, borderBottom:`1px solid ${C.border}` }
  const cell = (value, total) => <>{value}{value > 0 && <small style={{ color:C.textSub }}>{share(value, total)}</small>}</>
  return (
    <table className="origin-table">
      <thead>
        <tr>
          <th scope="col" style={th}>{label}</th><th scope="col" style={th}>Pessoas</th><th scope="col" style={th}>Consultaram</th><th scope="col" style={th}>Operaram</th>
          {showRevenue && <th scope="col" style={th}>Receita</th>}
        </tr>
      </thead>
      <tbody>
        {rows.map(row => (
          <tr key={row.key || row.label}>
            <th scope="row" style={td}>
              {row.label}{note?.(row) && <small style={{ color:C.textSub }}>{note(row)}</small>}
              <span aria-hidden="true" className="origin-bar" style={{ background:C.surface }}><i style={{ width:`${(row.people / max) * 100}%`, background:C.accent }} /></span>
            </th>
            <td style={{ ...td, fontWeight:800 }}>{row.people}</td>
            <td style={td}>{cell(row.consulted, row.people)}</td>
            <td style={td}>{cell(row.operated, row.people)}</td>
            {showRevenue && <td style={td}>{brl(row.revenue)}</td>}
          </tr>
        ))}
      </tbody>
    </table>
  )
}

// A lista fica parada enquanto a pessoa responde: quem foi completado só sai ao fechar.
function CompleteOrigins({ open, people, onClose }) {
  const [current, setCurrent] = useState('')
  const [done, setDone] = useState(() => new Set())
  const [page, setPage] = useState(1)
  useEffect(() => { if (open) { setCurrent(''); setDone(new Set()); setPage(1) } }, [open])
  const view = paginate(people, page)

  return (
    <Modal open={open} onClose={onClose} title="Completar origens" width={620} trackDirty={false}>
      <div style={{ color:C.textSub, fontSize:13, marginBottom:14 }}>Escolha a pessoa e responda. Cada resposta é gravada na hora.</div>
      <div style={{ display:'flex', flexDirection:'column', gap:8 }}>
        {view.rows.map(person => {
          const isOpen = current === person.id
          return (
            <div key={person.id}>
              <button type="button" aria-expanded={isOpen} onClick={() => setCurrent(isOpen ? '' : person.id)} className="origin-person"
                style={{ background:isOpen ? C.surface : 'transparent', border:`1px solid ${C.border}`, color:C.text }}>
                <span>{person.name}</span>
                <small style={{ color:done.has(person.id) ? C.accent : C.textSub }}>{done.has(person.id) ? 'Origem registrada' : person.firstSurgery ? 'Operou' : person.firstConsultation ? 'Consultou' : person.isPatient ? 'Paciente' : 'Lead'}</small>
              </button>
              {isOpen && (
                <div style={{ marginTop:8 }}>
                  <PatientOriginCard patientId={person.isPatient ? person.id : ''} contactId={person.isPatient ? '' : person.id}
                    fallback={<div role="alert" style={{ color:C.red, fontSize:12, padding:'4px 2px' }}>Não foi possível abrir as perguntas agora. Tente de novo em instantes.</div>}
                    onSaved={row => setDone(previous => { const next = new Set(previous); if (row?.source) next.add(person.id); else next.delete(person.id); return next })} />
                </div>
              )}
            </div>
          )
        })}
      </div>
      <Pager view={view} onPage={setPage} label="pessoas" testId="origin-pager" />
    </Modal>
  )
}

export function OriginPeriodPicker({ period, onChange }) {
  const seg = active => ({ padding:'7px 13px', borderRadius:8, border:'none', background:active ? C.card : 'transparent', color:active ? C.accent : C.textSub, fontSize:12.5, fontWeight:700, cursor:'pointer', fontFamily:'inherit' })
  return (
    <div role="group" aria-label="Período" style={{ display:'inline-flex', background:C.surface, border:`1px solid ${C.border}`, borderRadius:11, padding:4 }}>
      {PERIODS.map(item => <button key={item.v} type="button" aria-pressed={period === item.v} className="crm-period-btn" style={seg(period === item.v)} onClick={() => onChange(item.v)}>{item.l}</button>)}
    </div>
  )
}

// Tela da equipe, que não acessa o Painel de CRM.
export function PatientOriginPage({ data }) {
  const [period, setPeriod] = useState(90)
  return (
    <div style={{ display:'flex', flexDirection:'column', gap:16, alignItems:'stretch' }}>
      <div><OriginPeriodPicker period={period} onChange={setPeriod} /></div>
      <PatientOriginInsights data={data} period={period} />
    </div>
  )
}
