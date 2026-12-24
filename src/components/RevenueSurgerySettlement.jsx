import { useState } from 'react'
import { C } from '../theme.js'
import { fmt, formatDateBR } from '../utils.js'
import { Btn, Modal } from './UI.jsx'
import { useToast } from '../context/ToastContext.jsx'
import { applyReceiptDecision } from '../lib/revenueReceiptMatch.js'
import { canSettleSurgeryWith, saveRevenueDecision, settleRevenueOnSurgery, surgeryMoney } from '../lib/surgeryRevenueSettlement.js'

// Ação da gestão, ou de quem foi liberado em Configurações → Equipe, em uma entrada da ficha: abater de uma cirurgia ou desfazer.
export function RevenueSurgerySettlement({ revenue, surgeries, surgeryName, saveDataNow }) {
  const { toast } = useToast()
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const settled = revenue.receiptMatch?.createdReceipt === true
  const payable = surgeries.filter(item => surgeryMoney(item).open > 0)

  async function run(change, message) {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await saveRevenueDecision(saveDataNow, revenue.id, change)
      setOpen(false)
      toast(message)
    } catch (caught) {
      setError(caught.message)
    } finally {
      setBusy(false)
    }
  }

  const alert = error && <div role="alert" style={{ color:C.red, fontSize:12.5, lineHeight:1.45, marginTop:8 }}>{error}</div>
  if (settled) return <div style={{ marginTop:8 }}>
    <Btn variant="ghost" disabled={busy} onClick={() => run(current => applyReceiptDecision(current, revenue.id, null, null), 'Desfeito: o valor voltou para o que falta pagar.')} style={{ padding:'5px 10px', fontSize:12 }}>Desfazer abatimento</Btn>
    {alert}
  </div>
  if (!payable.length) return null
  return <div style={{ marginTop:8 }}>
    <Btn variant="ghost" onClick={() => { setError(''); setOpen(true) }} style={{ padding:'5px 10px', fontSize:12 }}>Abater de uma cirurgia</Btn>
    <Modal open={open} onClose={() => { if (!busy) setOpen(false) }} title="Abater de uma cirurgia" width={520}>
      <div style={{ display:'grid', gap:12 }}>
        <div style={{ color:C.textSub, fontSize:13, lineHeight:1.5 }}>
          <strong style={{ color:C.text }}>{fmt(revenue.value)}</strong> recebidos em {formatDateBR(revenue.receivedDate || revenue.date)}. Escolha a cirurgia que este pagamento quita. Se for prótese ou malha cobrada à parte, não abata.
        </div>
        {payable.map(surgery => {
          const { open:owed } = surgeryMoney(surgery)
          const fits = canSettleSurgeryWith(surgery, revenue)
          return <div key={surgery.id} data-testid={`settle-surgery-${surgery.id}`} style={{ border:`1px solid ${C.border}`, borderRadius:10, padding:12, display:'flex', justifyContent:'space-between', alignItems:'center', gap:12, flexWrap:'wrap' }}>
            <div style={{ minWidth:0, flex:'1 1 220px' }}>
              <div style={{ color:C.text, fontWeight:700, fontSize:13.5, overflowWrap:'anywhere' }}>{surgeryName(surgery)} · {formatDateBR(surgery.date)}</div>
              <div style={{ color:fits ? C.textSub : C.yellow, fontSize:12.5, marginTop:3 }}>{fits
                ? `Falta ${fmt(owed)}. Depois de abater: ${fmt((Math.round(owed * 100) - Math.round(Number(revenue.value) * 100)) / 100)}`
                : `Falta só ${fmt(owed)}, menos do que esta entrada. Confira o valor da cirurgia.`}</div>
            </div>
            <Btn disabled={busy || !fits} onClick={() => run(current => settleRevenueOnSurgery(current, revenue.id, surgery.id), 'Abatido: o valor saiu do que falta pagar e conta uma vez só.')} style={{ padding:'7px 12px', fontSize:12 }}>Abater</Btn>
          </div>
        })}
        {alert}
      </div>
    </Modal>
  </div>
}
