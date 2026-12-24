import { useState } from 'react'
import { C } from '../theme.js'
import { fmt } from '../utils.js'
import { Btn, Modal } from './UI.jsx'

// Ajuda ao lado de "Registrar cirurgia" na ficha: o cadastro não puxa os pagamentos sozinho.
export function SurgeryRegistrationHelp({ received, canSettle }) {
  const [open, setOpen] = useState(false)
  const steps = [
    ['Registre a cirurgia', 'O botão abre o cadastro com a paciente já preenchida. Informe o valor total da cirurgia.'],
    ['Não lance de novo o que já foi pago', 'Deixe “Sinal já pago” vazio e não marque a cirurgia como paga. O dinheiro já está no sistema e contaria duas vezes.'],
    canSettle
      ? ['Volte aqui e abata o pagamento', 'Na lista de recebimentos desta aba, clique em “Abater de uma cirurgia” e escolha a cirurgia.']
      : ['Peça para a gestão abater o pagamento', 'A gestão faz isso nesta mesma aba, no botão “Abater de uma cirurgia”.'],
  ]
  return <>
    <button type="button" aria-label="Como funciona registrar cirurgia" title="Como funciona" aria-haspopup="dialog" onClick={() => setOpen(true)}
      style={{ width:32, height:32, flexShrink:0, borderRadius:'50%', border:`1px solid ${C.border}`, background:C.surface, color:C.textSub, fontFamily:'inherit', fontSize:14, fontWeight:700, cursor:'pointer' }}>?</button>
    <Modal open={open} onClose={() => setOpen(false)} title="Como registrar a cirurgia" width={500}>
      <div data-testid="surgery-registration-help" style={{ display:'grid', gap:16, color:C.textSub, fontSize:13.5, lineHeight:1.5 }}>
        <div>Os <strong style={{ color:C.text }}>{fmt(received)}</strong> já recebidos <strong style={{ color:C.text }}>não entram sozinhos</strong> na cirurgia. São 3 passos:</div>
        <ol style={{ margin:0, paddingLeft:20, display:'grid', gap:12 }}>
          {steps.map(([title, text]) => <li key={title}><strong style={{ color:C.text }}>{title}</strong><div>{text}</div></li>)}
        </ol>
        <div style={{ background:C.surface, border:`1px solid ${C.border}`, borderRadius:10, padding:'12px 14px' }}>
          <strong style={{ color:C.text }}>O que acontece ao abater</strong>
          <div>O pagamento vira uma parcela já recebida, com a data em que o dinheiro entrou. Exemplo: cirurgia de {fmt(20000)} com {fmt(1000)} abatidos mostra pago {fmt(1000)} e falta {fmt(19000)}.</div>
        </div>
        <div>Se o pagamento for de consulta, ou de prótese ou malha cobrada à parte, não abata.</div>
        <div style={{ display:'flex', justifyContent:'flex-end' }}><Btn onClick={() => setOpen(false)}>Entendi</Btn></div>
      </div>
    </Modal>
  </>
}
