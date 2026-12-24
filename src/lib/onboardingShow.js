// Roteiro do show da Íris: puro, sem React nem banco. As falas são nossas, não geradas por IA.
// "Pronto" nunca é gravado aqui: vem sempre da conferência no sistema (ver useOnboardingChecks).

// Contas criadas a partir daqui veem o show no primeiro acesso; as anteriores só recebem um convite.
export const SHOW_AUTO_FROM = '2026-12-25T00:00:00-03:00'

const area = id => `[data-tour="area-${id}"]`
const nav = id => `[data-tour="nav-${id}"]`
const tab = id => `[data-tour="settings-${id}"]`
const spot = id => `[data-tour="${id}"]`

const SETUP = [
  {
    id:'perfil', ownerOnly:true, page:'settings', path:'/app/settings?tab=perfil', targets:[tab('perfil'), area('config')], workTargets:[spot('perfil')],
    label:'Dados do médico e da clínica',
    title:'Todo espetáculo tem um nome na porta',
    text:'Comece pelo nome, o CRM e a logo da clínica. São eles que identificam as receitas, os pedidos de exame e os documentos.',
    work:'Preencha o nome e o CRM do médico e o nome da clínica, envie a logo e clique em Salvar.',
    done:'Nome na porta e CRM no lugar. Agora sim, temos uma casa.',
  },
  {
    id:'whatsapp', page:'settings', path:'/app/settings?tab=whatsapp', targets:[tab('whatsapp'), area('config')], workTargets:[spot('whatsapp')],
    label:'WhatsApp da clínica',
    title:'O telefone que nunca para de tocar',
    text:'Conecte o WhatsApp Business e as conversas da clínica passam a chegar aqui, em um só lugar para toda a equipe.',
    work:'Dê um nome ao número, gere o QR Code e leia com o celular da clínica, em Dispositivos conectados.',
    done:'WhatsApp conectado. A plateia já pode falar com você.',
  },
  {
    id:'google', page:'calendar', path:'/app/calendar', targets:[spot('google'), nav('calendar'), area('atendimentos')], workTargets:[spot('google')],
    label:'Google Agenda',
    title:'Dois compromissos no mesmo horário? Aqui, não',
    text:'Com o Google Agenda conectado, consultas e cirurgias aparecem também na agenda do seu celular.',
    work:'Clique em Conectar, escolha a conta Google da clínica e autorize. Você sai por um instante e volta direto para cá.',
    done:'Agendas em sincronia. Que afinação!',
  },
  {
    id:'procedimentos', page:'plans', path:'/app/plans', targets:[nav('plans'), area('financeiro')], workTargets:[spot('procedimentos')],
    label:'Procedimentos e valores',
    title:'O repertório da casa',
    text:'Cadastre os procedimentos com os seus valores. Depois, é só escolher na lista ao registrar uma consulta ou cirurgia.',
    work:'Clique em Novo Procedimento, informe o nome e o valor e salve. Um já basta para começar.',
    done:'Repertório aberto. Acrescente os outros quando quiser.',
  },
  {
    id:'equipe', page:'settings', path:'/app/settings?tab=equipe', targets:[tab('equipe'), area('config')], workTargets:[spot('equipe')],
    label:'Equipe e acessos',
    title:'Ninguém faz um show sozinho',
    text:'Traga a sua equipe e escolha o que cada pessoa pode ver. O perfil Equipe, por exemplo, não enxerga o financeiro.',
    work:'Peça para a pessoa criar a conta dela em surgimetrics.com.br. Depois escreva aqui o e-mail, escolha o perfil e clique em Adicionar.',
    done:'Elenco reforçado. Cada pessoa só vê o que o perfil dela permite.',
  },
  {
    id:'memed', optional:true, page:'settings', path:'/app/settings?tab=memed', targets:[tab('memed'), area('config')], workTargets:[spot('memed')],
    label:'Receitas pela Memed',
    title:'Receita que todo mundo consegue ler',
    text:'Vincule a conta Memed e prescreva direto no atendimento. Não usa a Memed? Pode deixar para depois.',
    work:'Informe os dados de quem prescreve e conclua o vínculo com a Memed.',
    done:'Memed vinculada. Nenhum farmacêutico vai precisar de lupa.',
  },
  {
    id:'financeiro', optional:true, page:'financial-import', path:'/app/financial-import', targets:[nav('financial-import'), area('financeiro')], workTargets:[spot('importar')],
    label:'Lançamentos do financeiro',
    title:'Os números! Minha parte favorita',
    text:'Tem planilhas antigas? Importe os lançamentos e confira linha por linha antes de aprovar. O Plano de contas, logo ali no menu, já vem pronto para você revisar.',
    work:'Escolha a planilha, confira as linhas e aprove. Prefere começar do zero? Registre a primeira receita ou despesa no Financeiro.',
    done:'Já temos números no palco. Deles eu cuido com precisão de beija-flor.',
  },
]

const TOUR = [
  { id:'hoje', pages:['dashboard', 'meu-dia'], targets:[area('inicio')], title:'Hoje: o que pede a sua atenção',
    text:({ page }) => page === 'dashboard'
      ? 'Os números da clínica e os alertas ficam nesta tela. Ao lado, em Meu dia, estão as suas tarefas e as conversas esperando resposta.'
      : 'Seu dia começa aqui: tarefas, agenda e conversas esperando resposta.' },
  { id:'crm', pages:['funnel'], targets:[nav('funnel'), area('relacionamento')], title:'CRM: ninguém fica esquecido na plateia',
    text:'Cada pessoa interessada vira um cartão, que anda de etapa em etapa da primeira conversa até a cirurgia.' },
  { id:'painel', pages:['crm-painel'], targets:[nav('crm-painel'), area('relacionamento')], title:'Painel: o que traz pacientes',
    text:'De onde as pessoas chegam, quantas consultam, quantas operam e quem consultou e ainda não operou.' },
  { id:'pacientes', pages:['patients'], targets:[nav('patients'), area('relacionamento')], title:'Pacientes: a história de cada um',
    text:'Cadastro, histórico e documentos em uma ficha só. Cada perfil vê a parte que lhe cabe.' },
  { id:'conversas', pages:['inbox'], targets:[nav('inbox'), area('relacionamento')], title:'WhatsApp: a conversa em um só lugar',
    text:'As mensagens da clínica chegam aqui. Você responde vendo quem é a pessoa do outro lado.' },
  { id:'agenda', pages:['calendar'], targets:[nav('calendar'), area('atendimentos')], title:'Agenda: a ordem das apresentações',
    text:'Consultas e cirurgias no mesmo calendário, para ninguém entrar em cena na hora errada.' },
  { id:'atendimentos', pages:['sales', 'consultations'], targets:[nav('sales'), nav('consultations'), area('atendimentos')], title:'Consultas e cirurgias: o ponto alto da noite',
    text:'Registre o atendimento com o valor e a situação do pagamento. O financeiro acompanha sozinho.' },
  { id:'clinico', pages:['clinical-records'], targets:[area('clinico'), nav('clinical-records')], title:'Clínico: silêncio, por favor',
    text:'O espaço do cuidado: atendimentos, anamnese, pedidos de exame, documentos e retornos pendentes.' },
  { id:'numeros', pages:['finance'], targets:[nav('finance'), area('financeiro')], title:'Financeiro: aqui eu paro no ar para olhar',
    text:'Caixa, contas a pagar e a receber e o resultado do mês, sempre calculados a partir dos seus registros.' },
  { id:'metas', pages:['goals', 'reports'], targets:[nav('goals'), nav('reports'), area('financeiro')], title:'Metas e relatórios: a crítica do espetáculo',
    text:'Defina aonde quer chegar, acompanhe o caminho e leve os relatórios para o Excel.' },
  { id:'iris', needs:'ai', pages:['dashboard', 'meu-dia'], targets:[spot('iris')], title:'E esta aqui... sou eu',
    text:'Quer um número ou uma explicação? Clique em mim e pergunte. Respondo com os dados da sua clínica.' },
]

/**
 * Cenas que a pessoa vê, na ordem. `pages` = telas que o perfil dela abre.
 * Só dono e administradores preparam a clínica; o tour segue o acesso de cada um.
 */
export function buildScenes({ role, isOwner = false, pages = [], canUseAi = false, googleAvailable = true } = {}) {
  const allowed = new Set(pages)
  const manager = isOwner || role === 'admin'
  const setup = manager
    ? SETUP.filter(step => allowed.has(step.page) && (!step.ownerOnly || isOwner) && (step.id !== 'google' || googleAvailable))
      .map(step => ({ ...step, act:'setup' }))
    : []
  const tour = TOUR.flatMap(scene => {
    if (scene.needs === 'ai' && !canUseAi) return []
    const page = scene.pages.find(id => allowed.has(id))
    if (!page) return []
    return [{ ...scene, act:'tour', page, path:`/app/${page}`, text:typeof scene.text === 'function' ? scene.text({ page }) : scene.text }]
  })
  return [
    { id:'abertura', act:'opening', title:'Senhoras e senhores... a sua clínica!',
      text:`Eu sou a Íris. Bato as asas 80 vezes por segundo e ainda sobra tempo para conferir os seus números. ${setup.length
        ? 'Primeiro deixamos a casa pronta, depois eu mostro tudo o que acontece aqui dentro.'
        : 'Em poucos minutos eu mostro onde fica cada coisa.'} Vamos acender as luzes?` },
    ...setup,
    ...(setup.length ? [{ id:'intervalo', act:'interval', title:'Fim do primeiro ato' }] : []),
    ...tour,
    { id:'final', act:'closing', title:'E agora o palco é seu' },
  ]
}

export const sceneById = (scenes, id) => scenes.find(scene => scene.id === id) || null

/** Vizinha da cena atual. Indo em frente, pula a preparação que o sistema já confirmou. */
export function neighborScene(scenes, currentId, direction = 1, checks = {}) {
  const from = scenes.findIndex(scene => scene.id === currentId)
  if (from < 0) return scenes[0] || null
  for (let index = from + direction; index >= 0 && index < scenes.length; index += direction) {
    const scene = scenes[index]
    if (scene.act === 'setup' && checks[scene.id] === true) continue
    return scene
  }
  return null
}

/** Preparação ainda não confirmada pelo sistema. `null` = não deu para conferir. */
export function pendingSteps(scenes, checks = {}) {
  return scenes.filter(scene => scene.act === 'setup' && checks[scene.id] !== true)
}

export function sceneProgress(scenes, scene) {
  if (scene?.act !== 'setup' && scene?.act !== 'tour') return null
  const siblings = scenes.filter(item => item.act === scene.act)
  const hasSetup = scenes.some(item => item.act === 'setup')
  return {
    position:siblings.findIndex(item => item.id === scene.id) + 1,
    total:siblings.length,
    act:!hasSetup ? 'Apresentação' : scene.act === 'setup' ? 'Primeiro ato' : 'Segundo ato',
  }
}

const names = list => list.length < 2 ? list.join('') : `${list.slice(0, -1).join(', ')} e ${list.at(-1)}`

export function intervalText(scenes, checks) {
  const pending = pendingSteps(scenes, checks)
  if (!pending.length) return 'Casa pronta, luzes testadas. Agora sente na primeira fila: vou mostrar a plataforma.'
  return `Ficou para depois: ${names(pending.map(step => step.label))}. Guardei a lista na tela Hoje. Agora sente na primeira fila: vou mostrar a plataforma.`
}

export function closingText(scenes, checks) {
  const pending = scenes.some(scene => scene.act === 'setup') && pendingSteps(scenes, checks).length > 0
  return `${pending ? 'O que falta configurar está na tela Hoje. ' : ''}Para me ver de novo, vá em Configurações. Foi uma honra. Bom espetáculo!`
}

const STATUSES = ['running', 'finished', 'skipped']

/** Estado gravado por pessoa. Descarta o que não reconhece, para um dado estranho nunca travar a tela. */
export function normalizeShowState(raw) {
  const value = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
  return {
    status:STATUSES.includes(value.status) ? value.status : null,
    // 'coruja' é o nome antigo da cena em que a assistente se apresenta.
    scene:typeof value.scene === 'string' ? (value.scene === 'coruja' ? 'iris' : value.scene) : null,
    mode:value.mode === 'work' ? 'work' : 'show',
    // Um passo só, aberto pelo cartão da tela Hoje: ao concluir, volta para lá em vez de seguir o show.
    solo:value.solo === true,
    invite_dismissed:value.invite_dismissed === true,
    pending_hidden:value.pending_hidden === true,
    updated_at:typeof value.updated_at === 'string' ? value.updated_at : null,
  }
}

export function isNewAccount(createdAt, from = SHOW_AUTO_FROM) {
  const created = Date.parse(createdAt || '')
  return Number.isFinite(created) && created >= Date.parse(from)
}

/**
 * O que fazer ao entrar: abrir o show, continuar na mesma cena, oferecer a volta ou nada.
 * Sem conseguir ler o que já foi visto, não abre sozinho: repetir o show seria pior.
 */
export function entryDecision({ state, createdAt, loaded, scenes, page }) {
  if (!loaded) return 'none'
  if (state.status === 'running') {
    const scene = sceneById(scenes, state.scene)
    return scene && (scene.act === 'opening' || scene.page === page) ? 'continue' : 'interlude'
  }
  if (state.status) return 'none'
  return isNewAccount(createdAt) ? 'open' : 'none'
}

/** Cartão da tela Hoje, quando o show não está aberto. */
export function homeCard({ state, loaded, createdAt, scenes, checks }) {
  if (!loaded) return null
  if (state.status === 'running') return 'resume'
  if (!state.status) return state.invite_dismissed || isNewAccount(createdAt) ? null : 'invite'
  if (state.pending_hidden) return null
  // Só mostra o que o sistema confirmou que falta; "não sei" não vira cobrança.
  return scenes.some(scene => scene.act === 'setup' && !scene.optional && checks[scene.id] === false) ? 'pending' : null
}
