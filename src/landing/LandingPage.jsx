import { useEffect, useRef, useState } from 'react'
import { Link, Navigate } from 'react-router-dom'
import { BILLING_CYCLES, buildCheckoutUrl } from '../billing/plans.js'
import { CONTACT_LINK } from '../components/LegalPage.jsx'
import { WhatsAppGlyph } from '../components/WhatsAppGlyph.jsx'
import { useAuth } from '../context/AuthContext.jsx'
import { Assistant } from './Assistant.jsx'
import { Journey } from './Journey.jsx'
import { MarginSimulator } from './MarginSimulator.jsx'
import { Modules } from './Modules.jsx'
import { PrecisionGrid } from './PrecisionGrid.jsx'
import './landing.css'

const SALES_LINK = `${CONTACT_LINK}?text=${encodeURIComponent('Oi! Quero conhecer o SurgiMetrics para a minha clínica.')}`
const NAV = [['#jornada', 'Como funciona'], ['#recursos', 'Recursos'], ['#assistente', 'Assistente'], ['#simulador', 'Simulador'], ['#preco', 'Preço']]
const FAQ = [
  ['Serve para uma clínica pequena?', 'Sim. Um consultório com cirurgião e secretária já usa agenda, WhatsApp, prontuário e financeiro no mesmo lugar, e dá para incluir mais pessoas quando a equipe crescer.'],
  ['Como funcionam os 30 dias grátis?', 'Você cria a conta, confirma o e-mail e cadastra o cartão na página segura do Asaas. Nada é cobrado no dia. A primeira mensalidade é cobrada 30 dias depois; se você cancelar antes, dentro do próprio sistema, não paga.'],
  ['Consigo trazer o que já está nas planilhas?', 'Sim. Lançamentos financeiros em Excel podem ser importados. Você revisa cada linha antes de aprovar, e o sistema avisa quando algo parece repetido.'],
  ['A equipe continua usando o WhatsApp da clínica?', 'Sim. O número da clínica é conectado ao SurgiMetrics e a equipe atende pela mesma caixa de entrada, com a conversa ligada à ficha da paciente.'],
  ['A inteligência artificial altera meus dados sozinha?', 'Não. Ela consulta, responde e prepara a ação. Gravar um agendamento, uma tarefa ou um lançamento depende da sua confirmação.'],
  ['Preciso instalar alguma coisa?', 'Não. O SurgiMetrics abre no navegador do computador, do tablet e do celular.'],
]
const SalesLink = ({ children = 'Falar com a gente', className = '' }) => <a className={`lp-btn ${className}`} href={SALES_LINK} target="_blank" rel="noreferrer">{children}</a>

function Header() {
  const [open, setOpen] = useState(false)
  return (
    <header className="lp-header" onKeyDown={event => { if (event.key === 'Escape') setOpen(false) }}>
      <div className="lp-wrap">
        <a href="#topo" aria-label="SurgiMetrics, início"><img src="/assets/brand/surgimetrics-horizontal-off-white.svg" alt="SurgiMetrics" width="949" height="142" /></a>
        <nav id="lp-nav" className={open ? 'is-open' : ''} aria-label="Principal">
          {NAV.map(([href, label]) => <a key={href} href={href} onClick={() => setOpen(false)}>{label}</a>)}
          <Link to="/login">Entrar</Link>
          <SalesLink className="is-lime is-small" />
        </nav>
        <button type="button" className="lp-header__toggle" aria-expanded={open} aria-controls="lp-nav" aria-label={open ? 'Fechar menu' : 'Abrir menu'} onClick={() => setOpen(current => !current)}><i /><i /></button>
      </div>
    </header>
  )
}

function Hero() {
  const stageRef = useRef(null)
  useEffect(() => {
    const stage = stageRef.current
    if (!stage || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return undefined
    let frame = 0
    const update = () => {
      frame = 0
      const box = stage.getBoundingClientRect()
      const progress = Math.max(0, Math.min(1, 1 - (box.top - window.innerHeight * .12) / (window.innerHeight * .5)))
      stage.style.setProperty('--tilt', `${(1 - progress) * 16}deg`)
    }
    const onScroll = () => { if (!frame) frame = requestAnimationFrame(update) }
    update()
    window.addEventListener('scroll', onScroll, { passive:true })
    return () => { cancelAnimationFrame(frame); window.removeEventListener('scroll', onScroll) }
  }, [])
  return (
    <section id="topo" className="lp-hero">
      <PrecisionGrid />
      <div className="lp-wrap lp-hero__copy">
        <h1>A mesma precisão, fora do centro cirúrgico.</h1>
        <div>
          <p>WhatsApp, CRM, agenda, prontuário, financeiro e inteligência artificial em um sistema feito para clínicas de cirurgia plástica.</p>
          <div className="lp-actions"><SalesLink className="is-lime" /><a className="lp-btn is-ghost" href="#jornada">Ver como funciona</a></div>
        </div>
      </div>
      <div className="lp-wrap lp-hero__stage" ref={stageRef}>
        <div className="lp-hero__screen"><img src="/assets/brand/telas/desktop-hoje.jpg" alt="Tela inicial do SurgiMetrics com lucro do mês, caixa, margem por cirurgia e próximos compromissos" width="1920" height="1200" fetchpriority="high" /></div>
        <div className="lp-float is-message" aria-hidden="true"><WhatsAppGlyph size={18} /><p><strong>Aline F.</strong>Terça às 15h fica ótimo!</p></div>
        <div className="lp-float is-event" aria-hidden="true"><small>Terça, 29/12, 15h</small><strong>Avaliação de Aline F.</strong><span>Confirmada</span></div>
        <div className="lp-float is-ai" aria-hidden="true"><img src="/assets/brand/surgimetrics-simbolo-verde.svg" alt="" /><p>Margem média das cirurgias<strong>78,4%</strong></p></div>
      </div>
    </section>
  )
}

function Pricing() {
  const plan = BILLING_CYCLES[0]
  return (
    <section id="preco" className="lp-section lp-price">
      <div className="lp-wrap lp-price__card">
        <div><h2>Um preço para a clínica toda</h2><p>Todas as áreas incluídas, da agenda ao assistente. Sem escolher módulo.</p></div>
        <div>
          <p className="lp-price__value"><strong>{plan.headline}</strong> por mês</p>
          <p>30 dias grátis. O cartão é cadastrado no início e a primeira cobrança só vem depois desse prazo.</p>
          <div className="lp-actions"><Link className="lp-btn is-dark" to={buildCheckoutUrl(plan.id)}>Começar 30 dias grátis</Link><SalesLink className="is-outline" /></div>
        </div>
      </div>
    </section>
  )
}

export function LandingPage() {
  const { user, loading } = useAuth()
  if (!loading && user) return <Navigate to="/app" replace />
  return (
    <div className="lp">
      <Header />
      <main>
        <Hero />
        <Journey />
        <Modules />
        <Assistant />
        <MarginSimulator />
        <Pricing />
        <section id="duvidas" className="lp-section lp-faq">
          <div className="lp-wrap lp-faq__layout">
            <h2>Perguntas de quem está decidindo</h2>
            <div>{FAQ.map(([question, answer]) => <details key={question} name="lp-faq"><summary>{question}</summary><p>{answer}</p></details>)}</div>
          </div>
        </section>
        <section className="lp-final">
          <div className="lp-wrap"><h2>Veja o SurgiMetrics com a rotina da sua clínica</h2><p>Conte como vocês trabalham hoje. A gente mostra como fica.</p><SalesLink className="is-lime" /></div>
        </section>
      </main>
      <footer className="lp-footer">
        <div className="lp-wrap">
          <img src="/assets/brand/surgimetrics-horizontal-off-white.svg" alt="SurgiMetrics" width="949" height="142" loading="lazy" />
          <nav aria-label="Rodapé"><a href="#duvidas">Dúvidas</a><Link to="/privacidade">Privacidade</Link><Link to="/termos">Termos de uso</Link><Link to="/login">Entrar</Link></nav>
          <p>Um produto com assinatura <a className="lp-footer__signature" href="https://zentritechoficial.com.br" target="_blank" rel="noreferrer">Zentri Tech</a></p>
        </div>
      </footer>
    </div>
  )
}
