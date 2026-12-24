import { useState } from 'react'
import { useUserRole } from '../context/UserRoleContext.jsx'
import { FInput } from './UI.jsx'

const OTHER = '__outro__'

// Cirurgião cadastrado na clínica, com saída para um profissional de fora. Um nome já gravado
// diferente do cadastro continua aparecendo como está: abrir o registro nunca o reescreve.
export function SurgeonField({ value, onChange }) {
  const { surgeonName } = useUserRole()
  const [typing, setTyping] = useState(false)
  const current = value || ''

  if (!surgeonName) {
    return <FInput label="Cirurgião" value={current} onChange={onChange} placeholder="Nome do cirurgião responsável" />
  }

  const options = [
    { v:'', l:'Não informado' },
    { v:surgeonName, l:surgeonName },
    ...(!typing && current && current !== surgeonName ? [{ v:current, l:current }] : []),
    { v:OTHER, l:'Outro cirurgião (digitar)' },
  ]
  const select = next => {
    setTyping(next === OTHER)
    onChange(next === OTHER ? '' : next)
  }

  return (
    <>
      <FInput label="Cirurgião" value={typing ? OTHER : current} onChange={select} options={options} />
      {typing && <FInput label="Nome do cirurgião" value={current} onChange={onChange} placeholder="Nome completo" />}
    </>
  )
}
