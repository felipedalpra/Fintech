import { useMemo, useState } from 'react'
import { C } from '../theme.js'
import { fmt, formatDateBR } from '../utils.js'
import { Btn, Card, Pager } from './UI.jsx'
import { paginate } from '../lib/listPagination.js'
import { useToast } from '../context/ToastContext.jsx'
import { revenuesWithoutPatient } from '../lib/revenuePatientMatch.js'
import { RevenuePatientPicker } from './RevenuePatientPicker.jsx'

const FILTERS = [
  ['suggested', 'Com sugestão'],
  ['none', 'Sem sugestão'],
  ['all', 'Todas'],
]

// Entradas que já estão no financeiro e ainda não têm paciente. Só muda o vínculo: valor, datas,
// categoria e totais da clínica continuam iguais.
export function RevenuePatientReview({ data, saveDataNow, patients }) {
  const { toast } = useToast()
  const [filter, setFilter] = useState('suggested')
  const [page, setPage] = useState(1)
  const [busyId, setBusyId] = useState('')
  const [error, setError] = useState('')

  const rows = useMemo(() => revenuesWithoutPatient(data.extraRevenues || [], patients), [data.extraRevenues, patients])
  const suggested = rows.filter(item => item.suggestion.status !== 'none')
  const visible = filter === 'all' ? rows : filter === 'suggested' ? suggested : rows.filter(item => item.suggestion.status === 'none')
  const paged = paginate(visible, page, 20)
  const muted = { color:C.textSub, fontSize:12.5, lineHeight:1.5 }

  async function link(revenue, patientId) {
    if (busyId || !patientId) return false
    const name = patients.find(patient => patient.id === patientId)?.full_name || 'paciente'
    setBusyId(revenue.id)
    setError('')
    try {
      await saveDataNow(current => ({
        ...current,
        extraRevenues:(current.extraRevenues || []).map(item => (item.id === revenue.id ? { ...item, patientId } : item)),
      }))
      toast(`Entrada ligada a ${name}.`)
      return true
    } catch (caught) {
      setError(`O vínculo com ${name} não foi confirmado no banco. ${caught?.message || 'Tente novamente.'}`)
      return false
    } finally {
      setBusyId('')
    }
  }

  return (
    <Card data-testid="revenue-patient-review">
      <div style={{ color:C.text, fontSize:18, fontWeight:900 }}>Entradas sem paciente</div>
      <div style={{ ...muted, marginTop:5, maxWidth:760 }}>Confirme de quem é cada pagamento já lançado para ele aparecer na ficha do paciente. O valor e os totais da clínica não mudam. Rendimentos e ajustes de saldo ficam de fora.</div>
      {error && <div role="alert" style={{ color:C.red, fontSize:12.5, marginTop:12 }}>{error}</div>}
      <div style={{ display:'flex', gap:8, flexWrap:'wrap', marginTop:14 }}>
        {FILTERS.map(([key, label]) => {
          const count = key === 'all' ? rows.length : key === 'suggested' ? suggested.length : rows.length - suggested.length
          return <Btn key={key} variant={filter === key ? 'primary' : 'ghost'} onClick={() => { setFilter(key); setPage(1) }} style={{ padding:'6px 12px', fontSize:12 }}>{label} ({count})</Btn>
        })}
      </div>
      <div style={{ display:'grid', gap:10, marginTop:14 }}>
        {paged.rows.map(({ revenue, suggestion }) => (
          <div key={revenue.id} data-testid={`revenue-patient-${revenue.id}`} style={{ border:`1px solid ${C.border}`, borderRadius:12, padding:14, background:C.surface }}>
            <div style={{ display:'flex', justifyContent:'space-between', gap:12, flexWrap:'wrap' }}>
              <div style={{ minWidth:0, flex:'1 1 260px' }}>
                <div style={{ color:C.text, fontWeight:800, overflowWrap:'anywhere' }}>{revenue.description || 'Sem descrição'}</div>
                <div style={{ ...muted, marginTop:3 }}>{formatDateBR(revenue.receivedDate || revenue.date)}{revenue.originLabel ? ` · ${revenue.originLabel}` : ''}</div>
              </div>
              <strong style={{ color:C.green, fontSize:15 }}>{fmt(revenue.value)}</strong>
            </div>
            <RevenuePatientPicker suggestion={suggestion} patients={patients} disabled={Boolean(busyId)} rowLabel={revenue.description} onPick={id => link(revenue, id)} />
          </div>
        ))}
        {visible.length === 0 && <div style={{ ...muted, padding:'18px 0', textAlign:'center' }}>{rows.length === 0 ? 'Todas as entradas de pacientes já estão ligadas.' : 'Nenhuma entrada neste filtro.'}</div>}
      </div>
      <Pager view={paged} onPage={setPage} label="entradas" testId="revenue-patient-pager" />
    </Card>
  )
}
