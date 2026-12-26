import { test, expect } from '@playwright/test'
import fs from 'fs'
import { buildClinicalBriefing } from '../../src/lib/clinicalBriefing.js'

const patient = { id:'p1', cpf:'12345678909', date_of_birth:'1990-04-10', phone:'51999990000', email:'a@b.test' }
const ids = items => items.map(item => item.id)

test('Íris mostra alergia, uso contínuo, a receita mais recente e o próximo compromisso', () => {
  const items = buildClinicalBriefing({
    patient, profile:{ allergies:'Dipirona', current_medications:'Losartana' },
    documents:[
      { document_type:'simple_prescription', issue_date:'2026-01-02', created_at:'2026-01-02T12:00:00Z', document_data:{ items:[{ medication:'Antiga' }] } },
      { provider:'memed', document_type:'memed_prescription', issue_date:'2026-03-04', created_at:'2026-03-04T12:00:00Z', document_data:{ prescription:{ items:[{ name:'A' }, { name:'B' }, { name:'C' }, { name:'D' }] } } },
      { document_type:'exam_request', issue_date:'2026-05-01', created_at:'2026-05-01T12:00:00Z', document_data:{} },
    ],
    nextAppointment:{ occurredAt:'2026-06-01', label:'Consulta' },
  })
  expect(ids(items)).toEqual(['allergies', 'medications', 'prescription', 'return'])
  expect(items[0]).toMatchObject({ tone:'danger', detail:'Dipirona' })
  expect(items[2]).toMatchObject({ title:'Última receita em 04/03/2026', detail:'A, B, C e mais 1' })
})

test('falha de leitura nunca vira "nenhuma alergia" nem "nenhuma receita"', () => {
  const text = JSON.stringify(buildClinicalBriefing({ patient, profileStatus:'error', incomplete:true }))
  expect(text).toContain('Não consegui ler as alergias')
  expect(text).toContain('Parte do histórico não carregou')
  expect(text).not.toContain('Nenhuma')
})

test('avisa retorno atrasado só do próprio paciente e o que falta no cadastro', () => {
  const pendingItems = [{ patientId:'outro', kind:'return', dueAt:'2026-01-01' }]
  expect(ids(buildClinicalBriefing({ patient, pendingItems }))).not.toContain('return')
  const items = buildClinicalBriefing({ patient:{ ...patient, email:'', cpf:'' }, pendingItems:[{ patientId:'p1', kind:'return', dueAt:'2026-01-10' }] })
  expect(items.find(item => item.id === 'return').title).toContain('10/01/2026')
  expect(items.find(item => item.id === 'registration').title).toBe('Falta no cadastro: CPF e e-mail')
})

test('o resumo da Íris não faz nenhuma chamada: nada do prontuário sai do navegador', () => {
  for (const file of ['src/lib/clinicalBriefing.js', 'src/components/ClinicalIrisBriefing.jsx']) {
    expect(fs.readFileSync(file, 'utf8')).not.toMatch(/fetch\(|supabase|\/api\/|openai|sendBeacon/i)
  }
})
