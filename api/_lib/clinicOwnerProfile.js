// Perfil profissional da clínica: todos os membros com acesso clínico emitem com a
// identidade configurada na conta owner. Só sai daqui o que é impresso no documento;
// CPF, data de nascimento e sexo do profissional nunca chegam à equipe.
const DOCTOR_FIELDS = ['fullName', 'professionalTitle', 'specialty', 'registrationId', 'rqe', 'phone', 'email']
const CLINIC_FIELDS = ['legalName', 'tradeName', 'phone', 'email', 'website', 'addressLine', 'city', 'state', 'logoDataUrl']

const pick = (source, fields) => Object.fromEntries(fields.map(field => [field, source?.[field] || '']))

export function sharedClinicProfile(profile) {
  if (!profile) return null
  return { doctor:pick(profile.doctor, DOCTOR_FIELDS), clinic:pick(profile.clinic, CLINIC_FIELDS) }
}

// Mesma ordem de resolução de data_owner_id(): clínica própria primeiro, depois o vínculo mais antigo.
export async function resolveClinicOwner(admin, userId) {
  const { data:owned, error:ownedError } = await admin.from('clinics')
    .select('name, owner_id').eq('owner_id', userId).order('created_at', { ascending:true }).limit(1)
  if (ownedError) throw ownedError
  if (owned?.[0]) return { ownerId:owned[0].owner_id, clinicName:owned[0].name || '' }

  const { data:members, error:memberError } = await admin.from('clinic_members')
    .select('clinical_access, clinics!inner(name, owner_id)').eq('user_id', userId).order('created_at', { ascending:true }).limit(1)
  if (memberError) throw memberError
  const member = members?.[0]
  if (!member?.clinics?.owner_id || member.clinical_access !== true) {
    throw Object.assign(new Error('Profissional sem permissão clínica.'), { statusCode:403, publicCode:'CLINICAL_ACCESS_REQUIRED' })
  }
  return { ownerId:member.clinics.owner_id, clinicName:member.clinics.name || '' }
}
