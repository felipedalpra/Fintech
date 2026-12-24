import { useState } from 'react'
import { useToast } from '../context/ToastContext.jsx'
import { Btn } from './UI.jsx'

// Baixa o resultado inteiro da busca e dos filtros da lista, não só a página aberta.
export function ListExportButton({ onExport, disabled }) {
  const { toast } = useToast()
  const [exporting, setExporting] = useState(false)

  async function run() {
    setExporting(true)
    try {
      await onExport()
    } catch {
      toast('Não foi possível gerar o Excel. Atualize a página e tente novamente.', 'error')
    } finally {
      setExporting(false)
    }
  }

  return <Btn variant="ghost" onClick={run} disabled={disabled || exporting} title="Baixa tudo o que está na busca e nos filtros atuais">{exporting ? 'Gerando…' : 'Baixar lista em Excel'}</Btn>
}
