import { expect, test } from '@playwright/test'
import { resolveClinicOwner, sharedClinicProfile } from '../../api/_lib/clinicOwnerProfile.js'
import handler from '../../api/secure-profile.js'

const fakeAdmin = tables => ({
  from(table) {
    const query = { select:() => query, eq:() => query, order:() => query, limit:async () => tables[table] || { data:[] } }
    return query
  },
})

test('a equipe recebe a identidade profissional e a clínica, sem dados pessoais', () => {
  const shared = sharedClinicProfile({
    doctor:{ fullName:'Augusto Ribeiro', registrationId:'CRM-GO 1', cpf:'11111111111', birthDate:'1980-01-01', sex:'M' },
    clinic:{ city:'Goiânia', documentId:'00', notes:'interno' },
  })
  expect(shared.doctor.fullName).toBe('Augusto Ribeiro')
  expect(shared.doctor.registrationId).toBe('CRM-GO 1')
  expect(shared.clinic.city).toBe('Goiânia')
  for (const key of ['cpf', 'birthDate', 'sex']) expect(shared.doctor).not.toHaveProperty(key)
  for (const key of ['documentId', 'notes']) expect(shared.clinic).not.toHaveProperty(key)
  expect(sharedClinicProfile(null)).toBeNull()
})

test('membro com acesso clínico resolve para a conta owner', async () => {
  const admin = fakeAdmin({ clinic_members:{ data:[{ clinical_access:true, clinics:{ name:'Clínica', owner_id:'owner' } }] } })
  expect(await resolveClinicOwner(admin, 'membro')).toEqual({ ownerId:'owner', clinicName:'Clínica' })
})

test('sem acesso clínico ou sem vínculo, nega; falha do banco não vira permissão', async () => {
  const noAccess = fakeAdmin({ clinic_members:{ data:[{ clinical_access:false, clinics:{ name:'Clínica', owner_id:'owner' } }] } })
  await expect(resolveClinicOwner(noAccess, 'm')).rejects.toMatchObject({ statusCode:403 })
  await expect(resolveClinicOwner(fakeAdmin({}), 'm')).rejects.toMatchObject({ statusCode:403 })
  await expect(resolveClinicOwner(fakeAdmin({ clinics:{ error:new Error('db') } }), 'm')).rejects.toThrow('db')
})

test('owner-profile exige sessão', async () => {
  const res = { setHeader() {}, status(code) { this.code = code; return this }, json(body) { this.body = body; return this } }
  await handler({ method:'POST', headers:{}, query:{ action:'owner-profile' } }, res)
  expect(res.code).toBe(401)
})
