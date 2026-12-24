import { useState } from 'react'
import { C } from '../theme.js'
import { fmt, formatDateBR } from '../utils.js'
import { Btn, Card } from './UI.jsx'
import { useToast } from '../context/ToastContext.jsx'
import { applyReceiptDecision } from '../lib/revenueReceiptMatch.js'

const receiptName = receipt => `${receipt.isSignal ? 'Sinal da' : 'Pagamento da'} ${receipt.label}`.replace('da procedimento', 'do procedimento')

// Mesmo dinheiro registrado na cirurgia/consulta e vindo do extrato. Só a decisão é gravada; os dois
// registros continuam existindo e os totais são recalculados pelo razão.
export function RevenueReceiptReview({ review, saveDataNow }) {
  const { toast } = useToast()
  const [busyId, setBusyId] = useState('')
  const [error, setError] = useState('')
  const muted = { color:C.textSub, fontSize:12.5, lineHeight:1.5 }
  const box = { border:`1px solid ${C.border}`, borderRadius:12, padding:14, background:C.surface }

  async function decide(revenue, receipt, status, message) {
    if (busyId) return
    setBusyId(revenue.id)
    setError('')
    try {
      await saveDataNow(current => applyReceiptDecision(current, revenue.id, receipt, status))
      toast(message)
    } catch (caught) {
      // A tela já mostrava a escolha. Voltar ao que estava salvo evita que uma recusa do banco
      // continue pendente e derrube os próximos salvamentos.
      await Promise.resolve(saveDataNow(current => ({
        ...current,
        extraRevenues:(current.extraRevenues || []).map(item => (item.id === revenue.id ? { ...item, patientId:revenue.patientId || null, receiptMatch:revenue.receiptMatch || null } : item)),
      }))).catch(() => {})
      setError(`A escolha não foi confirmada no banco. ${caught?.message || 'Tente novamente.'}`)
    } finally {
      setBusyId('')
    }
  }

  const line = (title, description, date) => (
    <div style={{ flex:'1 1 240px', minWidth:0 }}>
      <div style={{ ...muted, fontSize:11.5, fontWeight:800 }}>{title}</div>
      <div style={{ color:C.text, fontWeight:700, fontSize:13.5, overflowWrap:'anywhere', marginTop:2 }}>{description}</div>
      <div style={muted}>{formatDateBR(date)}</div>
    </div>
  )
  const pair = ({ revenue, receipt }, actions) => (
    <div key={revenue.id} data-testid={`revenue-receipt-${revenue.id}`} style={box}>
      <div style={{ display:'flex', gap:14, flexWrap:'wrap' }}>
        {line('No extrato', revenue.description || 'Sem descrição', revenue.receivedDate || revenue.date)}
        {line(receiptName(receipt), receipt.patient || 'Paciente não informado', receipt.date)}
        <strong style={{ color:C.green, fontSize:15 }}>{fmt(revenue.value)}</strong>
      </div>
      <div style={{ display:'flex', gap:8, flexWrap:'wrap', marginTop:12 }}>{actions}</div>
    </div>
  )

  return (
    <Card data-testid="revenue-receipt-review">
      <div style={{ color:C.text, fontSize:18, fontWeight:900 }}>Pagamentos repetidos</div>
      <div style={{ ...muted, marginTop:5, maxWidth:760 }}>Pagamentos com o mesmo valor e até 3 dias de diferença, registrados no atendimento e também vindos do extrato. Ao confirmar, o valor passa a contar uma vez só. Nada é apagado, e você pode desfazer.</div>
      {error && <div role="alert" style={{ color:C.red, fontSize:12.5, marginTop:12 }}>{error}</div>}
      {review.pending.length > 0 && <div style={{ color:C.yellow, fontSize:13, fontWeight:700, marginTop:14 }}>{fmt(review.pendingAmount)} pode estar contando duas vezes.</div>}
      <div style={{ display:'grid', gap:10, marginTop:12 }}>
        {review.pending.map(item => pair(item, <>
          <Btn disabled={Boolean(busyId)} onClick={() => decide(item.revenue, item.receipt, 'same', 'Confirmado: o valor conta uma vez só.')} style={{ padding:'7px 12px', fontSize:12 }}>É o mesmo pagamento</Btn>
          <Btn variant="ghost" disabled={Boolean(busyId)} onClick={() => decide(item.revenue, item.receipt, 'different', 'Certo: os dois valores continuam contando.')} style={{ padding:'7px 12px', fontSize:12 }}>São pagamentos diferentes</Btn>
        </>))}
        {review.pending.length === 0 && <div style={{ ...muted, padding:'14px 0', textAlign:'center' }}>Nenhum pagamento repetido para conferir.</div>}
      </div>
      {review.stale.length > 0 && <div data-testid="revenue-receipt-stale" style={{ marginTop:20 }}>
        <div style={{ color:C.yellow, fontWeight:800, fontSize:14 }}>Voltaram a contar</div>
        <div style={{ ...muted, marginTop:4 }}>O pagamento do atendimento foi alterado, cancelado ou estornado depois da confirmação.</div>
        <div style={{ display:'grid', gap:8, marginTop:10 }}>{review.stale.map(revenue => (
          <div key={revenue.id} style={{ ...box, display:'flex', justifyContent:'space-between', alignItems:'center', gap:12, flexWrap:'wrap' }}>
            <span style={{ color:C.text, fontSize:13, overflowWrap:'anywhere' }}>{revenue.description} · {formatDateBR(revenue.receivedDate || revenue.date)} · {fmt(revenue.value)}</span>
            <Btn variant="ghost" disabled={Boolean(busyId)} onClick={() => decide(revenue, null, null, 'Certo: a entrada continua contando.')} style={{ padding:'6px 12px', fontSize:12 }}>Entendi</Btn>
          </div>
        ))}</div>
      </div>}
      {review.confirmed.length > 0 && <div data-testid="revenue-receipt-confirmed" style={{ marginTop:20 }}>
        <div style={{ color:C.text, fontWeight:800, fontSize:14 }}>Confirmados: contam uma vez só ({review.confirmed.length})</div>
        <div style={{ display:'grid', gap:10, marginTop:10 }}>
          {review.confirmed.map(item => pair(item, <Btn variant="ghost" disabled={Boolean(busyId)} onClick={() => decide(item.revenue, item.receipt, null, 'Desfeito: a entrada voltou a contar.')} style={{ padding:'6px 12px', fontSize:12 }}>Desfazer</Btn>))}
        </div>
      </div>}
    </Card>
  )
}
