import {
  decryptPayload,
  encryptPayload,
  fetchEncryptedProfile,
  getAdminSupabase,
  getAuthenticatedUser,
  insertProfileAuditLog,
  profileMeta,
  sanitizeProfilePayload,
  saveEncryptedProfile,
} from './_lib/secureProfile.js'
import { resolveClinicOwner, sharedClinicProfile } from './_lib/clinicOwnerProfile.js'
import { memedPrescriberAction } from './_lib/memed.js'

// Endpoint consolidado do perfil seguro e da integração Memed.
// Uma unica funcao serverless porque o projeto opera no limite de 12 funcoes do
// plano Hobby da Vercel (ver api/whatsapp.js, que segue o mesmo padrao).
//
// Roteado por ?action=
//   get | save                        -> perfil seguro (autenticado)
//   owner-profile                     -> identidade da clínica, sem dados pessoais (acesso clínico)
//   memed                             -> integração Memed autenticada
export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return res.status(405).json({ error: 'Method not allowed' })
  }

  const action = req.query.action || 'get'

  try {
    if (action === 'save') {
      const user = await getAuthenticatedUser(req)
      const sanitized = sanitizeProfilePayload(req.body?.profile)
      const encrypted = encryptPayload(sanitized)
      const meta = profileMeta(sanitized)
      await saveEncryptedProfile(user.id, encrypted, meta)
      await insertProfileAuditLog(user.id, 'update_secure_profile', meta)
      return res.status(200).json({ ok: true })
    }

    if (action === 'get') {
      const user = await getAuthenticatedUser(req)
      const record = await fetchEncryptedProfile(user.id)
      const profile = record?.encrypted_payload ? decryptPayload(record.encrypted_payload) : null
      return res.status(200).json({ profile })
    }

    if (action === 'owner-profile') {
      const user = await getAuthenticatedUser(req)
      const { ownerId, clinicName } = await resolveClinicOwner(getAdminSupabase(), user.id)
      const record = await fetchEncryptedProfile(ownerId)
      const profile = record?.encrypted_payload ? decryptPayload(record.encrypted_payload) : null
      return res.status(200).json({ profile:sharedClinicProfile(profile), clinicName })
    }

    if (action === 'memed') {
      return res.status(200).json(await memedPrescriberAction(req))
    }

    res.setHeader('Allow', 'POST')
    return res.status(400).json({ error: 'Ação inválida.' })
  } catch (error) {
    const statusCode = Number(error?.statusCode) || 500
    const diagnosticCode = secureProfileDiagnosticCode(error)
    console.error('[secure-profile] request failed', {
      action,
      diagnosticCode,
      errorCode: String(error?.code || '').slice(0, 80),
      errorName: String(error?.name || '').slice(0, 80),
      errorMessage: String(error?.message || '').slice(0, 240),
    })
    // Mensagem sanitizada: nenhuma credencial, link de assinatura ou detalhe de
    // schema chega ao navegador.
    const message = statusCode === 500
      ? 'Não foi possível processar a solicitação.'
      : (error?.message || 'Não foi possível processar a solicitação.')
    return res.status(statusCode).json({ error: message, code: error?.publicCode || diagnosticCode })
  }
}

function secureProfileDiagnosticCode(error) {
  const code = String(error?.code || '').toUpperCase()
  const message = String(error?.message || '').toLowerCase()

  if (message.includes('app_data_encryption_key')) return 'ENCRYPTION_KEY_NOT_CONFIGURED'
  if (message.includes('supabase_service_role_key') || message.includes('invalid api key') || message.includes('jwt')) {
    return 'SUPABASE_ADMIN_AUTH_ERROR'
  }
  if (code === '42P01' || code.startsWith('PGRST')) return 'PROFILE_SCHEMA_ERROR'
  if (code === '42501' || message.includes('permission denied')) return 'PROFILE_PERMISSION_ERROR'
  return 'SECURE_PROFILE_INTERNAL_ERROR'
}
