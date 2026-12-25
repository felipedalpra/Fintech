import { expect, test } from '@playwright/test'
import { mockWhatsApp } from '../helpers/whatsappInbox.js'

const NUMBERS = [{ id: 'n1', label: 'Concierge', phone: '5511999990000', active:true }]
const PROFILE_PHOTO = 'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" width="32" height="32"%3E%3Crect width="32" height="32" fill="%2300a884"/%3E%3C/svg%3E'
const MESSAGES = [
  { id: 'm5', phone: '120363019502650977-group', direction: 'inbound', body: 'Confirmado para amanhã', status: 'read', created_at: '2026-10-10T14:05:00Z', patient_id: null, whatsapp_number_id: 'n1', is_group: true, chat_name: 'Equipe Cirúrgica', chat_photo: PROFILE_PHOTO, sender_name: 'João Instrumentador', sender_phone: '5511966665555', sender_photo: PROFILE_PHOTO, patients: null },
  { id: 'm4', phone: '120363019502650977-group', direction: 'inbound', body: 'Materiais separados', status: 'read', created_at: '2026-10-10T14:00:00Z', patient_id: null, whatsapp_number_id: 'n1', is_group: true, chat_name: 'Equipe Cirúrgica', chat_photo: PROFILE_PHOTO, sender_name: 'Maria Enfermeira', sender_phone: '5511955554444', sender_photo: PROFILE_PHOTO, patients: null },
  { id: 'm3', phone: '5511977776666', direction: 'inbound', body: 'Quero fazer rino', status: 'delivered', created_at: '2026-10-10T13:00:00Z', patient_id: null, contact_id: 'c1', whatsapp_number_id: 'n1', patients: null, crm_contacts: { id:'c1', full_name:null, phone:'5511977776666', status:'contact', patient_id:null } },
  { id: 'm6', phone: '5511966665555', direction: 'inbound', body: 'Ainda tenho uma dúvida', status: 'delivered', created_at: '2026-10-10T12:30:00Z', patient_id: null, whatsapp_number_id: 'n1', patients: null },
  { id: 'm2', phone: '5511988887777', direction: 'outbound', body: 'Oi! Como ajudo?\nPode me contar o que procura?', status: 'read', created_at: '2026-10-10T12:05:00Z', patient_id: 'p1', whatsapp_number_id: 'n1', patients: { full_name: 'Ana Silva' } },
  { id: 'm1', phone: '5511988887777', direction: 'inbound', body: 'Oi, doutora', status: 'read', created_at: '2026-10-10T12:00:00Z', patient_id: 'p1', whatsapp_number_id: 'n1', patients: { full_name: 'Ana Silva' } },
]

const LONG_MESSAGES = [
  ...Array.from({ length: 36 }, (_, index) => ({
    id: `long-${index}`,
    phone: '5511988887777',
    direction: index % 3 === 0 ? 'outbound' : 'inbound',
    body: `Mensagem de acompanhamento ${36 - index}\nCom conteúdo suficiente para validar a rolagem do histórico.`,
    status: 'read',
    created_at: new Date(Date.UTC(2026, 9, 10, 18, 0) - index * 60_000).toISOString(),
    patient_id: 'p1',
    whatsapp_number_id: 'n1',
    patients: { full_name: 'Ana Silva' },
  })),
  ...Array.from({ length: 18 }, (_, index) => ({
    id: `contact-${index}`,
    phone: `5511977${String(index).padStart(6, '0')}`,
    direction: 'inbound',
    body: `Nova conversa ${index + 1}`,
    status: 'read',
    created_at: new Date(Date.UTC(2026, 9, 10, 16, 0) - index * 60_000).toISOString(),
    patient_id: `patient-${index}`,
    whatsapp_number_id: 'n1',
    patients: { full_name: `Contato ${String(index + 1).padStart(2, '0')}` },
  })),
]

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    try { window.localStorage.setItem('surgimetrics_onboarded', 'true') } catch { /* ignore */ }
  })
  await mockWhatsApp(page, MESSAGES)
  await page.route('**/rest/v1/whatsapp_numbers*', route => {
    if (route.request().method() === 'GET') return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(NUMBERS) })
    return route.continue()
  })
  await page.route('**/rest/v1/rpc/clinic_team*', route => route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }))
  await page.route('**/rest/v1/whatsapp_conversation_states*', route => route.fulfill({ status: route.request().method() === 'GET' ? 200 : 201, contentType: 'application/json', body: '[]' }))
  await page.route('**/rest/v1/whatsapp_saved_replies*', route => route.fulfill({ status: route.request().method() === 'GET' ? 200 : 201, contentType: 'application/json', body: '[]' }))
})

test('mantém lista e histórico roláveis com o compositor sempre visível', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  await mockWhatsApp(page, LONG_MESSAGES)

  await page.goto('/app/inbox')
  await page.locator('.wa-conversation').first().click()
  await expect(page.getByPlaceholder('Responder...')).toBeVisible()
  await expect(page.locator('.wa-message-row').first()).toBeAttached()
  await expect(page.locator('.wa-brand-icon [data-testid="whatsapp-brand-logo"]')).toBeVisible()

  const geometry = await page.evaluate(() => {
    const inbox = document.querySelector('.wa-inbox').getBoundingClientRect()
    const composer = document.querySelector('.wa-composer').getBoundingClientRect()
    const messages = document.querySelector('.wa-messages')
    const list = document.querySelector('.wa-conversation-list')
    return {
      inboxBottom: inbox.bottom,
      composerBottom: composer.bottom,
      viewportHeight: window.innerHeight,
      mainOverflow: getComputedStyle(document.querySelector('main[data-page="inbox"]')).overflow,
      messagesOverflow: getComputedStyle(messages).overflowY,
      messagesClientHeight: messages.clientHeight,
      messagesScrollHeight: messages.scrollHeight,
      listClientHeight: list.clientHeight,
      listScrollHeight: list.scrollHeight,
    }
  })

  expect(geometry.mainOverflow).toBe('hidden')
  expect(geometry.messagesOverflow).toBe('auto')
  expect(geometry.composerBottom).toBeLessThanOrEqual(geometry.inboxBottom + 1)
  expect(geometry.inboxBottom).toBeLessThanOrEqual(geometry.viewportHeight + 1)
  expect(geometry.messagesScrollHeight).toBeGreaterThan(geometry.messagesClientHeight)
  expect(geometry.listScrollHeight).toBeGreaterThan(geometry.listClientHeight)

  const messages = page.locator('.wa-messages')
  await messages.evaluate(element => { element.scrollTop = 0 })
  await expect.poll(() => messages.evaluate(element => element.scrollTop)).toBe(0)
  await messages.evaluate(element => { element.scrollTop = 120 })
  await expect.poll(() => messages.evaluate(element => element.scrollTop)).toBeGreaterThan(0)

  const list = page.locator('.wa-conversation-list')
  await list.evaluate(element => { element.scrollTop = 160 })
  await expect.poll(() => list.evaluate(element => element.scrollTop)).toBeGreaterThan(0)
})

test('mantém a inbox legível no modo claro', async ({ page }) => {
  await page.addInitScript(() => {
    try { window.localStorage.setItem('surgimetrics_theme', 'light') } catch { /* ignore */ }
  })
  await page.goto('/app/inbox')
  await page.locator('.wa-conversation').first().click()
  await expect(page.locator('.wa-chat-header')).toBeVisible()
  await expect(page.locator('.wa-chat-person strong')).toBeVisible()
  await expect(page.locator('.wa-queue-tabs button.is-active')).toBeVisible()

  // Mede contraste real (WCAG AA) em vez de fixar RGB, que muda a cada ajuste de marca.
  const result = await page.evaluate(() => {
    const parse = color => (color.match(/[\d.]+/g) || []).map(Number)
    const luminance = rgb => {
      const [r, g, b] = rgb.map(v => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4 })
      return 0.2126 * r + 0.7152 * g + 0.0722 * b
    }
    const background = element => {
      const layers = []
      for (let node = element; node; node = node.parentElement) layers.unshift(parse(getComputedStyle(node).backgroundColor))
      return layers.reduce((base, [r, g, b, a = 1]) => [r, g, b].map((v, i) => v * a + base[i] * (1 - a)), [255, 255, 255])
    }
    const contrast = selector => {
      const element = document.querySelector(selector)
      const bg = background(element)
      const [text, back] = [luminance(parse(getComputedStyle(element).color).slice(0, 3)), luminance(bg)]
      return { ratio:(Math.max(text, back) + 0.05) / (Math.min(text, back) + 0.05), back }
    }
    return {
      theme:document.documentElement.dataset.theme,
      header:contrast('.wa-chat-header'),
      person:contrast('.wa-chat-person strong'),
      activeTab:contrast('.wa-queue-tabs button.is-active'),
    }
  })

  expect(result.theme).toBe('light')
  expect(result.header.back).toBeGreaterThan(0.7)
  expect(result.person.ratio).toBeGreaterThanOrEqual(4.5)
  expect(result.activeTab.ratio).toBeGreaterThanOrEqual(4.5)
})

test('mantém o campo de resposta acessível no celular', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 700 })
  await mockWhatsApp(page, LONG_MESSAGES)

  await page.goto('/app/inbox')
  await page.locator('.wa-conversation').first().click()
  const composer = page.locator('.wa-composer')
  await expect(composer).toBeVisible()
  const box = await composer.boundingBox()
  expect(box.y + box.height).toBeLessThanOrEqual(701)
  await expect(page.locator('.wa-messages')).toHaveCSS('overflow-y', 'auto')
})

test('no celular volta para a lista e permite trocar de conversa repetidamente', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 700 })
  await page.goto('/app/inbox')

  // No celular começa pela lista: abrir uma conversa é escolha da pessoa.
  await expect(page.locator('.wa-chat')).toBeHidden()
  await page.locator('.wa-conversation').first().click()
  await expect(page.locator('.wa-chat')).toBeVisible()
  await page.getByRole('button', { name: 'Voltar para conversas' }).click()
  await expect(page.locator('.wa-sidebar')).toBeVisible()
  await expect(page.locator('.wa-chat')).toBeHidden()

  await page.locator('.wa-conversation').filter({ hasText: 'Ana Silva' }).click()
  await expect(page.locator('.wa-chat-header')).toContainText('Ana Silva')
  await expect(page.getByText('Oi, doutora').first()).toBeVisible()

  await page.getByRole('button', { name: 'Voltar para conversas' }).click()
  await expect(page.locator('.wa-sidebar')).toBeVisible()
  await page.getByRole('button', { name: 'Grupos', exact: true }).click()
  await page.locator('.wa-conversation').filter({ hasText: 'Equipe Cirúrgica' }).click()
  await expect(page.locator('.wa-chat-header')).toContainText('Equipe Cirúrgica')
  await expect(page.locator('.wa-messages').getByText('Confirmado para amanhã', { exact: true })).toBeVisible()
})

test('inbox separa contatos de pacientes e abre os threads', async ({ page }) => {
  await page.goto('/app/inbox')
  await expect(page).toHaveURL(/\/app\/inbox$/)
  await expect(page.locator('.wa-sidebar-title').getByText('Conversas', { exact:true })).toBeVisible()

  // Paciente confirmado (Ana) e contato ainda não convertido aparecem na lista.
  const sidebar = page.locator('.wa-sidebar')
  await expect(sidebar.getByText('Ana Silva')).toBeVisible()
  await expect(sidebar.getByText('+55 (11) 97777-6666')).toBeVisible()
  await expect(sidebar.getByText('Equipe Cirúrgica')).toBeHidden()
  await expect(sidebar.locator('.wa-conversation').filter({ hasText:'+55 (11) 97777-6666' })).toContainText('Contato')

  // Abrir a conversa da Ana → thread com as duas mensagens + caixa de resposta.
  await sidebar.getByText('Ana Silva').click()
  await expect(page.getByText('Oi, doutora').first()).toBeVisible()
  const multiline = page.locator('.wa-message-text').filter({ hasText: /Oi! Como ajudo\?\s+Pode me contar o que procura\?/ })
  await expect(multiline).toBeVisible()
  await expect(multiline).toHaveCSS('white-space', 'pre-wrap')
  await expect(page.locator('[title="Lida"]')).toBeVisible()
  await expect(page.getByPlaceholder('Responder...')).toBeVisible()
  const inboundRow = page.locator('.wa-message-row').filter({ hasText: 'Oi, doutora' })
  const outboundRow = page.locator('.wa-message-row').filter({ hasText: /Oi! Como ajudo/ })
  await expect(inboundRow).toHaveClass(/inbound/)
  await expect(outboundRow).toHaveClass(/outbound/)
  const [inboundBox, outboundBox] = await Promise.all([
    inboundRow.locator('.wa-bubble').boundingBox(),
    outboundRow.locator('.wa-bubble').boundingBox(),
  ])
  expect(outboundBox.x).toBeGreaterThan(inboundBox.x)

  // Abrir o contato → dá pra responder e classificar sem criar paciente automaticamente.
  await sidebar.getByText('+55 (11) 97777-6666').click()
  await expect(page.getByText('Quero fazer rino').first()).toBeVisible()
  await expect(page.getByPlaceholder('Responder...')).toBeVisible()
  await expect(page.getByRole('button', { name:'Registrar oportunidade' })).toBeVisible()
  await expect(page.getByRole('button', { name:'Registrar como paciente' })).toBeVisible()
})

test('fila separa atendimentos, grupos e não lidas', async ({ page }) => {
  await page.goto('/app/inbox')
  const sidebar = page.locator('.wa-sidebar')
  await expect(sidebar.getByText('Ana Silva')).toBeVisible()
  await expect(sidebar.getByText('Equipe Cirúrgica')).toBeHidden()
  await page.getByRole('button', { name:'Grupos', exact:true }).click()
  await expect(sidebar.getByText('Equipe Cirúrgica')).toBeVisible()
  await expect(sidebar.getByText('Ana Silva')).toBeHidden()
  await page.locator('main').getByRole('button', { name:'Atendimentos', exact:true }).click()
  await sidebar.getByText('Ana Silva').click()
  await page.getByRole('button', { name:'Não lidas', exact:true }).click()
  await expect(sidebar.locator('.wa-unread-badge').first()).toBeVisible()
})

test('adiciona contato ao funil sem inserir paciente', async ({ page }) => {
  let rpcPayload = null
  let patientWrites = 0
  await page.route('**/rest/v1/rpc/create_whatsapp_contact_lead*', async route => {
    rpcPayload = JSON.parse(route.request().postData() || '{}')
    await route.fulfill({ status:200, contentType:'application/json', body:JSON.stringify({ id:'opp-contact', contact_id:'c1', patient_id:null, stage:'primeiro_contato', status:'aberto' }) })
  })
  await page.route('**/rest/v1/patients*', async route => {
    if (route.request().method() !== 'GET') patientWrites += 1
    await route.fulfill({ status:200, contentType:'application/json', body:'[]' })
  })

  await page.goto('/app/inbox')
  await page.locator('.wa-sidebar').getByText('+55 (11) 97777-6666').click()
  await page.getByRole('button', { name:'Registrar oportunidade' }).click()
  await expect(page.getByText('Isso não cadastra a pessoa como paciente.')).toBeVisible()
  await page.getByPlaceholder('Ex.: Rinoplastia').fill('Rinoplastia')
  await page.getByRole('button', { name:'Registrar oportunidade', exact:true }).last().click()

  await expect.poll(() => rpcPayload).toEqual({ p_contact:'c1', p_title:'Rinoplastia' })
  expect(patientWrites).toBe(0)
  await expect(page.getByRole('heading', { name:'Registrar oportunidade' })).toBeHidden()
  await expect(page.locator('.wa-chat-header')).toContainText('+55 (11) 97777-6666')
  await expect(page.locator('.wa-messages')).toContainText('Quero fazer rino')
})

test('converte contato em paciente somente após confirmação explícita', async ({ page }) => {
  let rpcPayload = null
  await page.route('**/rest/v1/rpc/convert_crm_contact_to_patient*', async route => {
    rpcPayload = JSON.parse(route.request().postData() || '{}')
    await route.fulfill({ status:200, contentType:'application/json', body:'"patient-created"' })
  })
  await page.route('**/rest/v1/patients*', route => route.fulfill({ status:200, contentType:'application/json', body:'[]' }))

  await page.goto('/app/inbox')
  await page.locator('.wa-sidebar').getByText('+55 (11) 97777-6666').click()
  await page.getByRole('button', { name:'Registrar como paciente' }).click()
  await page.getByPlaceholder('Nome completo').fill('Maria Confirmada')
  await page.getByRole('button', { name:'Criar novo paciente' }).click()

  await expect.poll(() => rpcPayload).toEqual({ p_contact:'c1', p_name:'Maria Confirmada', p_patient:null })
})

test('reúne telefone e LID no chat correto sem misturar números da clínica', async ({ page }) => {
  const lid = '22093462769770@lid'
  const routedMessages = [
    { id:'lid-out', phone:lid, chat_lid:lid, contact_phone:'555182452361', direction:'outbound', body:'Enviada pelo celular', status:'sent', created_at:'2026-10-14T21:44:00Z', patient_id:'p-sofia', whatsapp_number_id:'n1', patients:{ full_name:'Sofia Vieira' } },
    { id:'phone-in', phone:'555182452361', chat_lid:lid, contact_phone:'555182452361', direction:'inbound', body:'Resposta da Sofia', status:'read', created_at:'2026-10-14T21:43:00Z', patient_id:'p-sofia', whatsapp_number_id:'n1', patients:{ full_name:'Sofia Vieira' } },
    { id:'other-number', phone:lid, chat_lid:lid, contact_phone:'555182452361', direction:'inbound', body:'Conversa da outra instância', status:'read', created_at:'2026-10-14T21:42:00Z', patient_id:'p-sofia', whatsapp_number_id:'n2', patients:{ full_name:'Sofia Vieira' } },
  ]
  await mockWhatsApp(page, routedMessages)
  await page.unroute('**/rest/v1/whatsapp_numbers*')
  await page.route('**/rest/v1/whatsapp_numbers*', route => route.fulfill({ status:200, contentType:'application/json', body:JSON.stringify([
    ...NUMBERS,
    { id:'n2', label:'Pessoal', phone:'555188888888', active:true },
  ]) }))

  await page.goto('/app/inbox')
  await expect(page.locator('.wa-conversation')).toHaveCount(2)
  await page.locator('.wa-conversation').first().click()
  await expect(page.locator('.wa-messages')).toContainText('Enviada pelo celular')
  await expect(page.locator('.wa-messages')).toContainText('Resposta da Sofia')
  await expect(page.locator('.wa-messages')).not.toContainText('Conversa da outra instância')
  const outgoing = page.locator('.wa-message-row').filter({ hasText:'Enviada pelo celular' })
  await expect(outgoing).toHaveClass(/outbound/)
})

test('responde pela instância da conversa quando a clínica possui três números', async ({ page }) => {
  const threeNumbers = [
    { id:'n1', label:'Recepção', phone:'5511999990001', active:true },
    { id:'n2', label:'Comercial', phone:'5511999990002', active:true },
    { id:'n3', label:'Pós-operatório', phone:'5511999990003', active:true },
  ]
  const routedMessages = threeNumbers.map((number, index) => ({
    id:`message-${number.id}`,
    phone:'5511988887777',
    direction:'inbound',
    body:`Mensagem pela ${number.label}`,
    status:'read',
    created_at:new Date(Date.UTC(2026, 9, 14, 20, index)).toISOString(),
    patient_id:'p1',
    whatsapp_number_id:number.id,
    patients:{ full_name:'Ana Silva' },
  }))
  let sentPayload = null
  await mockWhatsApp(page, routedMessages)
  await page.unroute('**/rest/v1/whatsapp_numbers*')
  await page.route('**/rest/v1/whatsapp_numbers*', route => route.fulfill({ status:200, contentType:'application/json', body:JSON.stringify(threeNumbers) }))
  await page.route('**/api/whatsapp?action=message', async route => {
    sentPayload = route.request().postDataJSON()
    await route.fulfill({ status:200, contentType:'application/json', body:JSON.stringify({ ok:true, messageId:'sent-1' }) })
  })

  await page.goto('/app/inbox')
  await page.locator('.wa-conversation').filter({ hasText:'Pós-operatório' }).click()
  await expect(page.locator('.wa-reply-number')).toContainText('Respondendo por')
  await expect(page.locator('.wa-reply-number strong')).toHaveText('Pós-operatório')
  await expect(page.locator('.wa-reply-number select')).toHaveCount(0)
  await page.getByPlaceholder('Responder...').fill('Retorno seguro')
  await page.getByRole('button', { name:'Enviar mensagem' }).click()

  await expect.poll(() => sentPayload?.whatsappNumberId).toBe('n3')
  expect(sentPayload.conversationNumberId).toBe('n3')
  expect(sentPayload.conversationMessageId).toBe('message-n3')
  expect(sentPayload.requestId).toMatch(/^[0-9a-f-]{36}$/i)
  expect(sentPayload.text).toBe('Retorno seguro')
})

test('preserva o histórico, mas remove números inativos ou desconectados dos seletores', async ({ page }) => {
  await page.unroute('**/rest/v1/whatsapp_numbers*')
  await page.route('**/rest/v1/whatsapp_numbers*', route => route.fulfill({
    status:200,
    contentType:'application/json',
    body:JSON.stringify([
      { ...NUMBERS[0], active:false, provider:'evolution', connection_state:'close' },
      { id:'n2', label:'Atendimento ativo', phone:'5511999990002', active:true, provider:'evolution', connection_state:'open' },
      { id:'n3', label:'Atendimento desconectado', phone:'5511999990003', active:true, provider:'evolution', connection_state:'close' },
    ]),
  }))

  await page.goto('/app/inbox')
  await expect(page.locator('.wa-conversation').filter({ hasText:'Ana Silva' })).toBeVisible()
  await page.locator('.wa-conversation').filter({ hasText:'Ana Silva' }).click()
  await expect(page.locator('.wa-messages')).toContainText('Oi, doutora')
  await expect(page.locator('.wa-reply-unavailable')).toContainText('número desta conversa está indisponível')
  await page.getByRole('button', { name:'Filtrar conversas' }).click()
  await expect(page.locator('.wa-filters select').first().locator('option')).toHaveText(['Todos os números', 'Atendimento ativo'])
  await expect(page.locator('.wa-composer textarea')).toHaveCount(0)
  await expect(page.locator('.wa-reply-number select')).toHaveCount(0)
})

test('grupo mostra identidade coletiva e identifica cada participante', async ({ page }) => {
  await page.goto('/app/inbox')
  await page.getByRole('button', { name:'Grupos', exact:true }).click()
  const sidebar = page.locator('.wa-sidebar')
  const groupConversation = sidebar.locator('.wa-conversation').filter({ hasText:'Equipe Cirúrgica' })
  await expect(groupConversation).toContainText('Grupo')
  await expect(groupConversation).toContainText('João Instrumentador: Confirmado para amanhã')
  await expect(groupConversation.locator('.wa-avatar img')).toBeVisible()

  await groupConversation.click()
  await expect(page.locator('.wa-chat-header')).toContainText('Conversa em grupo')
  await expect(page.locator('.wa-participant-name').filter({ hasText:'Maria Enfermeira' })).toContainText('+55 (11) 95555-4444')
  await expect(page.locator('.wa-participant-name').filter({ hasText:'João Instrumentador' })).toContainText('+55 (11) 96666-5555')
  await expect(page.locator('.wa-participant-avatar img')).toHaveCount(2)
  await expect(page.locator('.wa-chat-tags')).not.toContainText('não atribuída')
})

test('grupo distingue participante por Linked ID quando nome e telefone estão ocultos', async ({ page }) => {
  await mockWhatsApp(page, [{
    id:'private-participant', phone:'120363019502650977-group', direction:'inbound', body:'Mensagem identificada', status:'read',
    created_at:'2026-10-14T21:00:00Z', patient_id:null, whatsapp_number_id:'n1', is_group:true,
    chat_name:'Grupo privado', sender_name:null, sender_phone:null, sender_lid:'184305754083376@lid', patients:null,
  }])

  await page.goto('/app/inbox')
  await page.getByRole('button', { name:'Grupos', exact:true }).click()
  await page.locator('.wa-conversation').first().click()
  await expect(page.locator('.wa-participant-name')).toContainText('Participante • ID 083376')
  await expect(page.locator('.wa-preview')).toContainText('Participante • ID 083376: Mensagem identificada')
})

test('carrega páginas anteriores somente da conversa aberta e mantém o lugar da leitura', async ({ page }) => {
  const requests = []
  const long = Array.from({ length:150 }, (_, index) => ({ ...LONG_MESSAGES[0], id:`h${index}`, direction:'inbound', body:`Linha ${index}`, created_at:new Date(Date.UTC(2026, 9, 10, 18) - index * 60_000).toISOString() }))
  await mockWhatsApp(page, long, { requests })
  await page.goto('/app/inbox')
  await page.locator('.wa-sidebar').getByText('Ana Silva').click()
  await expect(page.getByText('Linha 0', { exact:true }).last()).toBeInViewport()
  await expect(page.getByText('Linha 140', { exact:true })).toHaveCount(0)
  // Rolar para cima já traz o que é mais antigo, sem a tela pular.
  const box = page.locator('.wa-messages')
  const seen = await box.evaluate(element => { element.scrollTop = 300; const top = element.getBoundingClientRect().top; const row = [...element.querySelectorAll('[data-message]')].find(item => item.getBoundingClientRect().top > top + 20); return { id:row.dataset.message, top:row.getBoundingClientRect().top } })
  await expect(page.locator('[data-message="h100"]')).toBeAttached()
  const after = await page.locator(`[data-message="${seen.id}"]`).evaluate(element => element.getBoundingClientRect().top)
  expect(Math.abs(after - seen.top)).toBeLessThan(30)
  await box.evaluate(element => { element.scrollTop = 0 })
  await expect(page.getByText('Início do histórico salvo')).toBeVisible()
  await expect(page.locator('.wa-message-row')).toHaveCount(150)
  expect(requests.filter(request => request.includes('lte.')).length).toBeLessThanOrEqual(3)
})

test('no celular, a lista não marca nada como lido e a conversa aberta cobre a barra do app', async ({ page }) => {
  const writes = []
  page.on('request', request => { if (request.url().includes('whatsapp_conversation_states') && request.method() !== 'GET') writes.push(request.url()) })
  await page.setViewportSize({ width:390, height:844 })
  await page.goto('/app/inbox')
  await expect(page.locator('.wa-conversation').first()).toBeVisible()
  await page.waitForTimeout(800)
  expect(writes).toHaveLength(0)

  await page.locator('.wa-conversation').first().click()
  await expect.poll(() => writes.length).toBeGreaterThan(0)
  const covered = await page.evaluate(() => [[20, 20], [195, innerHeight - 6], [370, innerHeight - 40]].every(([x, y]) => document.elementFromPoint(x, y)?.closest('.wa-chat')))
  expect(covered).toBe(true)
})

test('pede ao banco o código da mensagem, sem o qual a reação não aparece', async ({ page }) => {
  const selects = []
  page.on('request', request => { if (request.url().includes('/whatsapp_messages')) selects.push(new URL(request.url()).searchParams.get('select') || '') })
  await page.goto('/app/inbox')
  await page.locator('.wa-conversation').first().click()
  await expect.poll(() => selects.some(select => select.split(',').map(column => column.trim()).includes('provider_message_id'))).toBe(true)
})

test('salva como resposta rápida o texto que está escrito', async ({ page }) => {
  let saved = null
  await page.unroute('**/rest/v1/whatsapp_saved_replies*')
  await page.route('**/rest/v1/whatsapp_saved_replies*', route => {
    if (route.request().method() === 'GET') return route.fulfill({ json:[] })
    saved = route.request().postDataJSON()
    return route.fulfill({ status:201, json:{ id:'r1', ...(Array.isArray(saved) ? saved[0] : saved) } })
  })
  await page.goto('/app/inbox')
  await page.locator('.wa-conversation').first().click()
  await page.getByRole('button', { name:'Respostas rápidas' }).click()
  await expect(page.getByRole('button', { name:'Salvar o texto que está escrito' })).toBeDisabled()
  await page.keyboard.press('Escape')
  await page.getByPlaceholder('Responder...').fill('Sua consulta está confirmada.')
  await page.getByRole('button', { name:'Respostas rápidas' }).click()
  await page.getByRole('button', { name:'Salvar o texto que está escrito' }).click()
  await page.getByPlaceholder('Ex.: Endereço da clínica').fill('Confirmação')
  await page.getByRole('button', { name:'Salvar resposta' }).click()
  await expect.poll(() => JSON.stringify(saved)).toContain('Sua consulta está confirmada.')
  await page.getByRole('button', { name:'Respostas rápidas' }).click()
  await expect(page.locator('.wa-replies')).toContainText('Confirmação')
})

test('mostra o nome verdadeiro e a foto do grupo, buscados no WhatsApp', async ({ page }) => {
  const polluted = MESSAGES.map(message => message.is_group ? { ...message, chat_name:message.sender_name, chat_photo:null, sender_photo:null } : message)
  const asked = []
  await mockWhatsApp(page, polluted)
  await page.route('**/rest/v1/whatsapp_chat_profiles*', route => route.fulfill({ json:[] }))
  let release
  const gate = new Promise(resolve => { release = resolve })
  await page.route('**/api/whatsapp?action=chat-profiles', async route => {
    const body = route.request().postDataJSON()
    asked.push(...body.addresses)
    await gate
    await route.fulfill({ json:{ profiles:body.addresses.map(address => ({ whatsapp_number_id:body.whatsappNumberId, address, name:/-group$/.test(address) ? 'Centro cirúrgico' : null, photo_url:PROFILE_PHOTO, checked_at:new Date().toISOString() })) } })
  })
  await page.goto('/app/inbox')
  await page.getByRole('button', { name:'Grupos', exact:true }).click()
  const row = page.locator('.wa-conversation').first()
  await expect(row.locator('strong')).toHaveText('Grupo com João e Maria')
  await row.click()
  await expect.poll(() => asked.length).toBeGreaterThan(0)
  release()
  await expect(row.locator('strong')).toHaveText('Centro cirúrgico')
  await expect(row.locator('.wa-avatar img')).toBeVisible()
  await expect(page.locator('.wa-chat-person strong')).toHaveText('Centro cirúrgico')
  await expect(page.locator('.wa-participant-avatar img')).toHaveCount(2)
  expect(new Set(asked).size).toBe(asked.length)
})

test('fotos aparecem para quem está à vista, inclusive ao rolar uma lista longa', async ({ page }) => {
  const phone = index => `55619${String(index).padStart(7, '0')}`
  const many = Array.from({ length:90 }, (_, index) => ({ ...MESSAGES[2], id:`h${index}`, phone:phone(index), contact_phone:phone(index), body:`Mensagem ${index}`, contact_id:null, crm_contacts:null, created_at:new Date(Date.UTC(2026, 9, 10, 18) - index * 60_000).toISOString() }))
  await mockWhatsApp(page, many)
  await page.route('**/rest/v1/whatsapp_chat_profiles*', route => route.fulfill({ json:[] }))
  await page.route('**/api/whatsapp?action=chat-profiles', route => {
    const body = route.request().postDataJSON()
    return route.fulfill({ json:{ profiles:body.addresses.map(address => ({ whatsapp_number_id:body.whatsappNumberId, address, name:null, photo_url:PROFILE_PHOTO, checked_at:new Date().toISOString() })) } })
  })
  await page.goto('/app/inbox')
  await expect(page.locator('.wa-conversation').first().locator('.wa-avatar img')).toBeVisible()
  await expect(page.locator('.wa-sidebar-title small')).toHaveText('90 conversas')
  await expect(page.locator('.wa-conversation')).toHaveCount(30)
  const list = page.locator('.wa-conversation-list')
  await expect.poll(async () => { await list.evaluate(element => { element.scrollTop = element.scrollHeight }); return page.locator('.wa-conversation').count() }).toBe(90)
  await expect(page.locator('.wa-conversation').last().locator('.wa-avatar img')).toBeVisible()
})

const anaRow = page => page.locator('.wa-conversation').filter({ hasText:'Ana Silva' })

test('não abre nem marca como lida uma conversa que ninguém escolheu', async ({ page }) => {
  const writes = []
  page.on('request', request => { if (request.url().includes('whatsapp_conversation_states') && request.method() !== 'GET') writes.push(request.postDataJSON()) })
  await page.goto('/app/inbox')
  await expect(page.locator('.wa-conversation').first()).toBeVisible()
  await expect(page.getByRole('heading', { name:'Escolha uma conversa' })).toBeVisible()
  await page.waitForTimeout(500)
  expect(writes).toHaveLength(0)
  const row = page.locator('.wa-conversation').filter({ hasText:'97777-6666' })
  await expect(row.locator('.wa-unread-badge')).toHaveText('1')
  await row.click()
  await expect(page.locator('.wa-unread-divider')).toHaveText('1 mensagem não lida')
  await expect(row.locator('.wa-unread-badge')).toHaveCount(0)
  await expect.poll(() => writes[0]?.last_read_at).toBe('2026-10-10T13:00:00Z')
  await page.getByRole('button', { name:'Marcar como não lida' }).click()
  await expect(row.locator('.wa-unread-badge')).toHaveText('1')
  await expect.poll(() => writes.at(-1)?.marked_unread_at).toBe('2026-10-10T12:59:59.999Z')
})

test('a mensagem enviada aparece na hora e falha permite tentar de novo com o mesmo código', async ({ page }) => {
  const rows = [...MESSAGES], bodies = []
  let release, answer = 'fail'
  const gate = new Promise(resolve => { release = resolve })
  await mockWhatsApp(page, () => rows)
  await page.route('**/api/whatsapp?action=message', async route => {
    const body = route.request().postDataJSON(); bodies.push(body)
    if (bodies.length === 1) await gate
    if (answer === 'fail') return route.fulfill({ status:502, json:{ error:'O WhatsApp recusou o envio.' } })
    rows.push({ ...rows.find(row => row.patients?.full_name === 'Ana Silva'), id:`saved-${bodies.length}`, client_request_id:body.requestId, provider_message_id:`S${bodies.length}`, direction:'outbound', status:'sent', body:body.text, created_at:new Date().toISOString() })
    return route.fulfill({ json:{ ok:true, messageId:`saved-${bodies.length}` } })
  })
  await page.goto('/app/inbox')
  await anaRow(page).click()
  const field = page.getByPlaceholder('Responder...')
  await field.fill('Primeira'); await field.press('Enter')
  await expect(field).toHaveValue('')
  const sent = page.locator('.wa-message-row').filter({ hasText:'Primeira' })
  await expect(sent.getByTitle('Enviando')).toBeVisible()
  release()
  await expect(sent).toContainText('O WhatsApp recusou o envio.')
  answer = 'ok'
  await sent.getByRole('button', { name:'Tentar novamente' }).click()
  await expect(sent.getByTitle('Enviada')).toBeVisible()
  await expect(sent).toHaveCount(1)
  expect(bodies[1].requestId).toBe(bodies[0].requestId)
})

test('envio sem confirmação pede conferência antes de repetir', async ({ page }) => {
  let released = null, count = 0
  const rows = [...MESSAGES]
  await mockWhatsApp(page, () => rows)
  await page.route('**/api/whatsapp?action=message', route => {
    count += 1
    if (count === 1) return route.fulfill({ status:202, json:{ pending:true } })
    rows.push({ ...rows.find(row => row.patients?.full_name === 'Ana Silva'), id:'ok', client_request_id:route.request().postDataJSON().requestId, direction:'outbound', status:'sent', body:'Oi', created_at:new Date().toISOString() })
    return route.fulfill({ json:{ ok:true, messageId:'ok' } })
  })
  await page.route('**/api/whatsapp?action=resolve-send-request', route => { released = route.request().postDataJSON(); return route.fulfill({ json:{ ok:true } }) })
  await page.goto('/app/inbox')
  await anaRow(page).click()
  await page.getByPlaceholder('Responder...').fill('Oi'); await page.keyboard.press('Enter')
  await expect(page.getByText('O WhatsApp não confirmou o envio. Confira no celular.')).toBeVisible()
  await page.getByRole('button', { name:'Não chegou, enviar de novo' }).click()
  await expect.poll(() => count).toBe(2)
  await expect(page.locator('.wa-retry')).toHaveCount(0)
  expect(released.resolution).toBe('not_sent')
})

test('o rascunho fica na conversa em que foi escrito', async ({ page }) => {
  await page.goto('/app/inbox')
  await anaRow(page).click()
  await page.getByPlaceholder('Responder...').fill('Texto só da Ana')
  await page.locator('.wa-conversation').filter({ hasText:'97777-6666' }).click()
  await expect(page.getByPlaceholder('Responder...')).toHaveValue('')
  await expect(anaRow(page)).toContainText('Rascunho: Texto só da Ana')
  await anaRow(page).click()
  await expect(page.getByPlaceholder('Responder...')).toHaveValue('Texto só da Ana')
})

test('responde citando, reage e mostra apagada, editada e formatação', async ({ page }) => {
  const base = MESSAGES.find(row => row.patients?.full_name === 'Ana Silva'), at = minute => new Date(Date.UTC(2026, 9, 11, 12, minute)).toISOString()
  const rows = [
    { ...base, id:'q1', provider_message_id:'Q1', body:'Posso *dirigir* amanhã?', direction:'inbound', created_at:at(1) },
    { ...base, id:'q2', provider_message_id:'Q2', body:'Pode sim', direction:'outbound', quoted_provider_message_id:'Q1', quoted_text:'Posso *dirigir* amanhã?', edited_at:at(3), created_at:at(2) },
    { ...base, id:'q3', provider_message_id:'Q3', body:'segredo', direction:'inbound', deleted_at:at(4), created_at:at(3) },
  ]
  let reacted = null, sent = null
  await mockWhatsApp(page, () => rows)
  await page.route('**/api/whatsapp?action=react', route => {
    reacted = route.request().postDataJSON()
    rows.push({ ...base, id:'r1', body:'Reação: 🙏', direction:'outbound', reaction_emoji:'🙏', reaction_target_provider_message_id:'Q1', created_at:at(5) })
    return route.fulfill({ json:{ ok:true, messageId:'r1' } })
  })
  await page.route('**/api/whatsapp?action=message', route => { sent = route.request().postDataJSON(); return route.fulfill({ json:{ ok:true, messageId:'none' } }) })
  await page.goto('/app/inbox')
  await anaRow(page).click()
  const question = page.locator('[data-message="q1"]')
  await expect(question.locator('strong')).toHaveText('dirigir')
  await expect(page.locator('.wa-messages')).toContainText('Mensagem apagada por quem enviou')
  await expect(page.locator('.wa-messages')).not.toContainText('segredo')
  await expect(page.locator('[data-message="q2"]')).toContainText('Editada no celular')
  await page.locator('[data-message="q2"] .wa-quote').click()
  await expect(question).toHaveClass(/is-marked/)
  await question.hover()
  await question.getByRole('button', { name:'Opções da mensagem' }).click()
  await page.getByRole('button', { name:'Reagir com 🙏' }).click()
  await expect(question.locator('.wa-reaction')).toHaveText('🙏')
  expect(reacted).toEqual({ messageId:'q1', emoji:'🙏' })
  await question.hover()
  await question.getByRole('button', { name:'Opções da mensagem' }).click()
  await page.getByRole('button', { name:'Responder', exact:true }).click()
  await expect(page.locator('.wa-quote-bar')).toContainText('Posso *dirigir* amanhã?')
  await page.getByPlaceholder('Responder...').fill('Combinado'); await page.keyboard.press('Enter')
  await expect.poll(() => sent?.quotedMessageId).toBe('q1')
  await expect(page.locator('.wa-quote-bar')).toHaveCount(0)
})

test('busca encontra texto antigo e leva até a mensagem', async ({ page }) => {
  const long = Array.from({ length:140 }, (_, index) => ({ ...LONG_MESSAGES[0], id:`s${index}`, direction:'inbound', body:index === 130 ? 'Alergia a dipirona' : `Linha ${index}`, created_at:new Date(Date.UTC(2026, 9, 10, 18) - index * 60_000).toISOString() }))
  await mockWhatsApp(page, long)
  await page.goto('/app/inbox')
  await page.getByPlaceholder('Buscar conversa ou mensagem').fill('dipirona')
  await page.locator('.wa-found button').click()
  await expect(page.locator('[data-message="s130"]')).toBeInViewport()
  await expect(page.locator('[data-message="s130"]')).toHaveClass(/is-marked/)
})

test('no celular, o botão Voltar do aparelho retorna à lista', async ({ page }) => {
  await page.setViewportSize({ width:390, height:844 })
  await page.goto('/app/inbox')
  await anaRow(page).click()
  await expect(page.locator('.wa-chat')).toBeVisible()
  await page.goBack()
  await expect(page.locator('.wa-sidebar')).toBeVisible()
  await expect(page).toHaveURL(/\/app\/inbox$/)
})
