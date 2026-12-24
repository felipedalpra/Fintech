import { expect, test } from '@playwright/test'
import XLSX from 'xlsx-js-style'
import { createPatientListWorkbook } from '../../src/lib/patientListExport.js'

const options = { sexOptions:[{ v:'F', l:'Feminino' }], civilOptions:[{ v:'casado', l:'Casado(a)' }] }
const patients = [
  { id:'interno-1', user_id:'interno-2', full_name:'Ana Teste', cpf:'012.345.678-90', date_of_birth:'1990-01-01', sex:'F', civil_status:'casado', phone:'(62) 90000-0000', address_zip:'01000-000', start_date:'2026-12-17', allergies:'dado clínico', chief_complaint:'dado clínico', clinical_notes:'dado clínico', consent_signed:true, active:true },
  { full_name:'=1+1', active:false },
]
// Passa pelo arquivo de verdade: é o que a pessoa abre.
const read = extra => {
  const file = XLSX.write(createPatientListWorkbook(patients, { ...options, ...extra }), { type:'buffer', bookType:'xlsx' })
  return XLSX.read(file, { cellNF:true }).Sheets.Pacientes
}

test('planilha traz os dados cadastrais em português, com zero à esquerda e datas exatas', () => {
  const rows = XLSX.utils.sheet_to_json(read(), { raw:false, dateNF:'dd/mm/yyyy' })
  expect(rows).toHaveLength(2)
  expect(rows[0]).toMatchObject({ Nome:'Ana Teste', CPF:'012.345.678-90', Nascimento:'01/01/1990', Sexo:'Feminino', 'Estado civil':'Casado(a)', CEP:'01000-000', 'Início':'17/12/2026', Status:'Ativo' })
  expect(rows[1].Status).toBe('Arquivado')
})

test('data é data, texto que parece fórmula continua texto', () => {
  const sheet = read()
  expect(sheet.C2.t).toBe('n')
  expect(sheet.A3).toMatchObject({ t:'s', v:'=1+1' })
  expect(sheet.A3.f).toBeUndefined()
})

test('dado clínico e código interno nunca saem; TCLE só para quem tem acesso clínico', () => {
  const plain = JSON.stringify(read())
  expect(plain).not.toContain('dado clínico')
  expect(plain).not.toContain('interno-')
  expect(plain).not.toContain('TCLE')
  expect(JSON.stringify(read({ includeConsent:true }))).toContain('Assinado')
})
