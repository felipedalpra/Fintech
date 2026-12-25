import { expect, test } from '@playwright/test'
import { mockWhatsApp } from '../helpers/whatsappInbox.js'

// Uma conversa com texto + imagem + áudio + documento recebidos.
const MESSAGES = [
  { id: 'd1', phone: '5551900000001', direction: 'inbound', body: 'exames.pdf', status: 'read', created_at: '2026-10-13T10:03:00Z', patient_id: 'p1', whatsapp_number_id: 'N1', msg_type: 'document', media_url: 'https://ex/exames.pdf', media_mime: 'application/pdf', patients: { full_name: 'Ana Paula' } },
  { id: 'a1', phone: '5551900000001', direction: 'inbound', body: '', status: 'read', created_at: '2026-10-13T10:02:00Z', patient_id: 'p1', whatsapp_number_id: 'N1', msg_type: 'audio', media_url: 'https://ex/audio.ogg', media_mime: 'audio/ogg', patients: { full_name: 'Ana Paula' } },
  { id: 'i1', phone: '5551900000001', direction: 'inbound', body: 'minha foto', status: 'read', created_at: '2026-10-13T10:01:00Z', patient_id: 'p1', whatsapp_number_id: 'N1', msg_type: 'image', media_url: 'https://ex/foto.jpg', media_mime: 'image/jpeg', patients: { full_name: 'Ana Paula' } },
  { id: 't1', phone: '5551900000001', direction: 'inbound', body: 'Oi, tudo bem?', status: 'read', created_at: '2026-10-13T10:00:00Z', patient_id: 'p1', whatsapp_number_id: 'N1', msg_type: 'text', media_url: null, media_mime: null, patients: { full_name: 'Ana Paula' } },
]
const NUMBERS = [{ id: 'N1', label: 'Secretária', phone: '5551', assigned_user_id: null, active:true, provider:'evolution', connection_state:'open', archived_at:null }]
const json = body => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })

// Endereços de exemplo: a foto precisa abrir de verdade, senão a tela diz que está indisponível.
const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64')

test.beforeEach(async ({ page }) => {
  await page.route(/https:\/\/(ex|signed\.example)\//, route => /jpg$/.test(route.request().url()) ? route.fulfill({ contentType:'image/png', body:PIXEL }) : /ogg$/.test(route.request().url()) ? new Promise(() => {}) : route.fulfill({ body:'' }))
  await page.addInitScript(() => { try { window.localStorage.setItem('surgimetrics_onboarded', 'true') } catch { /* ignore */ } })
  await mockWhatsApp(page, MESSAGES)
  await page.route('**/rest/v1/whatsapp_numbers*', r => r.request().method() === 'GET' ? r.fulfill(json(NUMBERS)) : r.continue())
  await page.route('**/rest/v1/rpc/clinic_team*', r => r.fulfill(json([])))
  await page.route('**/rest/v1/opportunities*', r => r.request().method() === 'GET' ? r.fulfill(json([])) : r.continue())
})

test('inbox renderiza imagem, áudio e documento recebidos', async ({ page }) => {
  await page.goto('/app/inbox')
  await page.getByText('Ana Paula').first().click()
  await expect(page.locator('img[src="https://ex/foto.jpg"]')).toBeVisible()
  await expect(page.locator('audio')).toHaveCount(1)
  await expect(page.getByRole('link', { name: /exames\.pdf/ })).toBeVisible()
  await expect(page.getByText('Oi, tudo bem?')).toBeVisible()
})

test('áudio recebido sem URL mostra estado de processamento até a recuperação', async ({ page }) => {
  const pendingAudio = [{ ...MESSAGES[1], id:'audio-pending', media_url:null, created_at:new Date().toISOString() }, { ...MESSAGES[1], id:'audio-lost', media_url:null }]
  await mockWhatsApp(page, pendingAudio)
  await page.goto('/app/inbox')
  await page.getByText('Ana Paula').first().click()
  await expect(page.getByText('Áudio recebido — processando…')).toBeVisible()
  await expect(page.getByText('Áudio não disponível aqui. Veja no celular.')).toBeVisible()
  await expect(page.locator('audio')).toHaveCount(0)
})

test('mídia clínica privada só é aberta por URL assinada autenticada', async ({ page }) => {
  const privateMessage = [{ ...MESSAGES[2], id:'private-1', media_url:'storage://wa-media-inbound/owner/incoming/N1/foto.jpg' }, { ...MESSAGES[2], id:'private-2', created_at:'2026-10-13T10:00:30Z', media_url:'storage://wa-media-inbound/owner/incoming/N1/2.jpg' }]
  const requested = []
  await mockWhatsApp(page, privateMessage)
  await page.route('**/api/whatsapp?action=media-url', async route => {
    requested.push(route.request().postDataJSON())
    await route.fulfill(json({ urls:{ 'private-1':'https://signed.example/foto.jpg', 'private-2':'https://signed.example/2.jpg' }, expiresIn:300 }))
  })
  await page.goto('/app/inbox')
  await page.getByText('Ana Paula').first().click()
  await expect(page.locator('img[src="https://signed.example/foto.jpg"]')).toBeVisible()
  expect(requested).toHaveLength(1)
  expect(requested[0].messageIds.sort()).toEqual(['private-1', 'private-2'])
  await page.getByRole('button', { name:'Ampliar foto' }).first().click()
  await expect(page.locator('.wa-viewer img')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('.wa-viewer img')).toHaveCount(0)
})

test('lista mostra rótulo de mídia no preview da conversa', async ({ page }) => {
  await page.goto('/app/inbox')
  // última mensagem é o documento → preview mostra o rótulo de mídia
  await expect(page.getByText(/^Documento: exames\.pdf$/)).toBeVisible()
})

test('mostra reação sobre a mensagem reagida, sem criar um balão separado', async ({ page }) => {
  const rows = [
    { ...MESSAGES[3], id:'original-1', provider_message_id:'ORIGINAL-1', body:'Mensagem original' },
    { id:'reaction-1', phone:'5551900000001', direction:'outbound', body:'Reação: 👍', status:'sent', created_at:'2026-10-13T10:04:00Z', patient_id:'p1', whatsapp_number_id:'N1', msg_type:'text', media_url:null, media_mime:null, reaction_emoji:'👍', reaction_target_provider_message_id:'ORIGINAL-1', patients:{ full_name:'Ana Paula' } },
  ]
  await mockWhatsApp(page, rows)
  await page.goto('/app/inbox')
  await page.getByText('Ana Paula').first().click()
  await expect(page.getByText('Mensagem original')).toBeVisible()
  await expect(page.locator('.wa-reaction')).toHaveText('👍')
  await expect(page.locator('.wa-messages').getByText('Reação: 👍')).toHaveCount(0)
})

test('composer tem seletor de emoji que insere no texto', async ({ page }) => {
  await page.goto('/app/inbox')
  await page.getByText('Ana Paula').first().click()
  await page.getByRole('button', { name: 'Inserir emoji' }).click()
  await page.getByRole('button', { name: '🎉' }).click()
  await expect(page.locator('textarea[placeholder="Responder..."]')).toHaveValue(/🎉/)
})

test('composer oferece anexo e gravação de áudio', async ({ page }) => {
  await page.goto('/app/inbox')
  await page.getByText('Ana Paula').first().click()
  await expect(page.getByRole('button', { name: 'Anexar arquivo' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Gravar áudio' })).toBeVisible()
})

test('upload de vídeo envia somente referência privada ao backend', async ({ page }) => {
  let payload = null
  await page.route('**/storage/v1/object/wa-media/**', route => route.fulfill(json({ Key:'owner/video.mp4' })))
  await page.route('**/api/whatsapp?action=message', async route => {
    payload = route.request().postDataJSON()
    await route.fulfill(json({ ok:true, messageId:'sent-video' }))
  })
  await page.goto('/app/inbox')
  await page.getByText('Ana Paula').first().click()
  await page.locator('input[type="file"]').setInputFiles({ name:'video.mp4', mimeType:'video/mp4', buffer:Buffer.from('video') })
  await expect(page.locator('.wa-attachments')).toContainText('video.mp4')
  expect(payload).toBeNull()
  await page.getByLabel('Mensagem', { exact:true }).fill('Veja o vídeo')
  await page.getByRole('button', { name:'Enviar mensagem' }).click()
  await expect.poll(() => payload).not.toBeNull()
  expect(payload.type).toBe('video')
  expect(payload.caption).toBe('Veja o vídeo')
  expect(payload.mediaUrl).toMatch(/^storage:\/\/wa-media\//)
  expect(payload.mediaUrl).not.toContain('https://')
})
