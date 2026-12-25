import { expect, test } from '@playwright/test'

const VISUALIZATIONS = [
  {
    type: 'kpi',
    title: 'Resumo financeiro',
    data: [
      { label: 'Receita', value: 12000, unit: 'currency' },
      { label: 'Despesas', value: 4500, unit: 'currency' },
      { label: 'Lucro líquido', value: 7500, unit: 'currency' },
      { label: 'Margem líquida', value: 62.5, unit: 'percent' },
    ],
  },
  {
    type: 'bar',
    title: 'Desempenho por procedimento',
    unit: 'currency',
    metrics: [
      { key: 'revenue', label: 'Receita' },
      { key: 'profit', label: 'Lucro' },
    ],
    data: [
      { label: 'Mastopexia', revenue: 12000, profit: 4500 },
      { label: 'Abdominoplastia', revenue: 9000, profit: 3200 },
    ],
  },
  {
    type: 'progress',
    title: 'Progresso das metas',
    data: [{ label: 'Receita mensal', value: 75, current: 15000, target: 20000 }],
  },
  {
    type: 'table',
    title: 'Contas a receber em aberto',
    columns: [
      { key: 'source', label: 'Origem' },
      { key: 'value', label: 'Valor', unit: 'currency' },
      { key: 'dueDate', label: 'Vencimento' },
      { key: 'status', label: 'Status' },
    ],
    data: [{ source: 'Ana Costa', value: 3500, dueDate: '15/12/2026', status: 'Pendente' }],
    report: {
      title: 'Contas a receber em atraso',
      description: 'Títulos vencidos ainda não recebidos.',
      period: { start:'2026-12-01', end:'2026-12-20', label:'01/12/2026 a 20/12/2026' },
      generatedAt:'2026-12-20T12:00:00.000Z',
      columns: [{ key:'source', label:'Origem' }, { key:'value', label:'Valor', type:'currency' }],
      rows: [{ source:'Ana Costa', value:3500 }],
      summary: [['Total em atraso', 3500, 'currency']],
      methodology:'Teste controlado.',
    },
  },
]

async function mockCopilotVisualizations(page, { withVisualizations = true } = {}) {
  await page.addInitScript(() => window.localStorage.setItem('surgimetrics_onboarded', 'true'))

  await page.route('**/rest/v1/**', route => route.fulfill({ json: [] }))
  await page.route('**/api/google/calendar?action=status', route => route.fulfill({ json: { configured: false, connected: false, links: {} } }))
  await page.route('**/api/financial-assistant**', async route => {
    const request = route.request()
    const body = request.method() === 'POST' ? request.postDataJSON() || {} : {}

    if (body.action === 'create-conversation') {
      return route.fulfill({ status: 201, json: { conversation: { id: '99999999-9999-4999-8999-999999999999', title: 'Nova conversa', is_pinned: false } } })
    }

    if (body.question) {
      return route.fulfill({
        json: {
          answer: withVisualizations ? 'Aqui está o resumo financeiro visual da sua clínica.' : 'Sua consulta foi encontrada e está confirmada.',
          source: 'openai',
          mode: 'tool_assisted',
          evidence: withVisualizations ? [{ toolName: 'get_financial_summary', summary: 'Dados financeiros consultados.', visualizations: VISUALIZATIONS }] : [],
          conversationId: '99999999-9999-4999-8999-999999999999',
          assistantMessageId: '77777777-7777-4777-8777-777777777777',
        },
      })
    }

    return route.fulfill({ json: { conversations: [] } })
  })
}

async function askCopilot(page, question) {
  await page.goto('/app/calendar')
  await page.getByTitle('Falar com a Íris').click()
  await page.getByPlaceholder('Pergunte ou peça algo à Íris').fill(question)
  await page.getByRole('button', { name: 'Enviar', exact: true }).click()
}

test('renderiza KPIs, gráfico de barras, progresso e tabela na resposta do Copilot', async ({ page }) => {
  await mockCopilotVisualizations(page)
  await askCopilot(page, 'Mostre um resumo financeiro com gráficos')

  await expect(page.getByRole('region', { name: 'Resumo financeiro' })).toBeVisible()
  await expect(page.getByRole('region', { name: 'Resumo financeiro' })).toContainText('Receita')
  await expect(page.getByRole('region', { name: 'Resumo financeiro' })).toContainText('R$ 12.000')
  await expect(page.getByRole('region', { name: 'Resumo financeiro' })).toContainText('62,5%')

  await expect(page.getByRole('region', { name: 'Desempenho por procedimento' })).toBeVisible()
  await expect(page.getByRole('region', { name: 'Desempenho por procedimento' })).toContainText('Mastopexia')
  await expect(page.getByRole('region', { name: 'Progresso das metas' })).toContainText('75,0%')
  await expect(page.getByRole('region', { name: 'Contas a receber em aberto' })).toContainText('Ana Costa')
  await expect(page.getByRole('region', { name: 'Contas a receber em aberto' })).toContainText('R$ 3.500')
  await expect(page.getByRole('region', { name: 'Contas a receber em aberto' }).getByRole('button', { name:'Baixar em Excel' })).toBeVisible()
  await expect(page.getByRole('region', { name: 'Contas a receber em aberto' }).getByRole('button', { name:'Imprimir ou salvar em PDF' })).toBeVisible()
})

test('mostra a central de auditoria do agente', async ({ page }) => {
  await mockCopilotVisualizations(page)
  await page.route('**/api/financial-assistant?action=audit', route => route.fulfill({ json:{ events:[{ id:'a1', entity_type:'action_confirmed', action:'ai_assistant_event', details:{ action:'confirm_appointment' }, created_at:'2026-12-20T12:00:00.000Z' }] } }))
  await page.goto('/app/calendar')
  await page.getByTitle('Falar com a Íris').click()
  const auditResponse = page.waitForResponse(response => response.url().includes('/api/financial-assistant?action=audit'))
  await page.getByRole('button', { name:'Conversas', exact:true }).click()
  await auditResponse
  await page.getByRole('button', { name:'O que a Íris fez' }).click()
  await expect(page.getByText('Ação confirmada', { exact:true })).toBeVisible()
  await expect(page.getByText('Confirmar compromisso', { exact:true })).toBeVisible()
})

test('permite alternar a métrica de um gráfico sem perder os dados da conversa', async ({ page }) => {
  await mockCopilotVisualizations(page)
  await askCopilot(page, 'Compare receita e lucro por procedimento')

  const chart = page.getByRole('region', { name: 'Desempenho por procedimento' })
  await expect(chart).toContainText('R$ 12.000')
  await expect(chart.getByRole('button', { name: 'Receita', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await chart.getByRole('button', { name: 'Lucro', exact: true }).click()
  await expect(chart.getByRole('button', { name: 'Lucro', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await expect(chart).toContainText('R$ 4.500')
  await expect(chart).toContainText('Abdominoplastia')
})

test('mantém resposta textual normal quando não há visualizações', async ({ page }) => {
  await mockCopilotVisualizations(page, { withVisualizations: false })
  await askCopilot(page, 'Qual consulta está agendada para amanhã?')

  await expect(page.getByText('Sua consulta foi encontrada e está confirmada.', { exact: true })).toBeVisible()
  await expect(page.getByRole('region')).toHaveCount(0)
})

test('pedido pronto só preenche a caixa; Esc fecha e devolve o foco', async ({ page }) => {
  await mockCopilotVisualizations(page)
  await page.goto('/app/calendar')
  await page.getByTitle('Falar com a Íris').click()
  await page.getByRole('button', { name:'Registrar um recebimento' }).click()
  await expect(page.getByPlaceholder('Pergunte ou peça algo à Íris')).toHaveValue('Registre o recebimento de ')
  await expect(page.locator('[data-role="user"]')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog', { name:'Conversa com a Íris' })).toHaveCount(0)
  await expect(page.getByTitle('Falar com a Íris')).toBeFocused()
})

test('no celular o chat cobre a tela e nada da plataforma fica por cima', async ({ page }) => {
  await page.setViewportSize({ width:390, height:844 })
  await mockCopilotVisualizations(page)
  await page.goto('/app/dashboard')
  await page.getByTitle('Falar com a Íris').click()
  const covered = () => page.evaluate(() => {
    const spots = []
    for (let x = 10; x < 390; x += 20) for (let y = 10; y < 844; y += 20) spots.push(document.elementFromPoint(x, y)?.closest('.iris-chat') ? 0 : 1)
    return spots.reduce((sum, item) => sum + item, 0)
  })
  await expect.poll(covered).toBe(0)
})

test('excluir conversa pede confirmação e falha não some com ela', async ({ page }) => {
  await mockCopilotVisualizations(page)
  let deletes = 0
  await page.route('**/api/financial-assistant**', route => {
    const request = route.request()
    if (request.method() === 'GET') return route.fulfill({ json:{ conversations:[{ id:'c1', title:'Conversa de teste', updated_at:'2026-12-20T12:00:00Z' }], events:[] } })
    deletes += 1
    return route.fulfill({ status:500, json:{} })
  })
  await page.goto('/app/calendar')
  await page.getByTitle('Falar com a Íris').click()
  await page.getByRole('button', { name:'Conversas', exact:true }).click()
  await page.getByRole('button', { name:'Opções da conversa Conversa de teste' }).click()
  await page.getByRole('button', { name:'Excluir', exact:true }).click()
  expect(deletes).toBe(0)
  await page.getByRole('button', { name:'Excluir conversa' }).click()
  await expect(page.getByRole('alert')).toContainText('Ela continua na lista')
  await expect(page.getByText('Conversa de teste')).toBeVisible()
  expect(deletes).toBe(1)
})
