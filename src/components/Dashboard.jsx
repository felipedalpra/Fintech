import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { C } from '../theme.js'
import { fmt, fmtN, today, getPeriodRange, formatDateInput } from '../utils.js'
import { buildMetrics } from '../useMetrics.js'
import { computeSurgeryPaymentAlerts } from '../lib/surgeryPaymentAlerts.js'
import { fetchPatientNames } from '../lib/patientNames.js'
import { useAuth } from '../context/AuthContext.jsx'
import { useUserRole } from '../context/UserRoleContext.jsx'
import { Card, Progress } from './UI.jsx'
import { maskFinancialValue, useFinancialPrivacy } from '../context/FinancialPrivacyContext.jsx'
import { CompareModal } from './CompareModal.jsx'
import { InsuranceBreakdown } from './InsuranceBreakdown.jsx'
import { FinancialDrilldownModal, useFinancialDrilldown } from './FinancialDrilldownModal.jsx'
import { EyeIcon } from './EyeIcon.jsx'
import { maskMoney } from '../lib/privacyMask.js'
import './Dashboard.css'

const PERIOD_OPTIONS = [
  { value:'day', label:'Hoje' },
  { value:'month', label:'Este mês' },
  { value:'quarter', label:'Trimestre' },
  { value:'semester', label:'Semestre' },
  { value:'year', label:'Este ano' },
  { value:'custom', label:'Personalizado' },
]

function getDashboardPeriodRange(period, customRange = { start:'', end:'' }) {
  if (period === 'custom') return { start:customRange.start || '', end:customRange.end || '' }

  const base = new Date(`${today()}T00:00:00`)
  const end = new Date(base.getFullYear(), base.getMonth(), base.getDate())

  if (period === 'day') {
    const date = formatDateInput(end)
    return { start:date, end:date }
  }

  if (period === 'month') {
    const start = new Date(end.getFullYear(), end.getMonth(), 1)
    return { start:formatDateInput(start), end:formatDateInput(end) }
  }

  if (period === 'quarter') {
    const start = new Date(end.getFullYear(), end.getMonth() - 2, 1)
    return { start:formatDateInput(start), end:formatDateInput(end) }
  }

  if (period === 'semester') {
    const start = new Date(end.getFullYear(), end.getMonth() - 5, 1)
    return { start:formatDateInput(start), end:formatDateInput(end) }
  }

  if (period === 'year') {
    const start = new Date(end.getFullYear(), end.getMonth() - 11, 1)
    return { start:formatDateInput(start), end:formatDateInput(end) }
  }

  return { start:'', end:'' }
}

function formatPeriodLabel(period, range) {
  if (!range.start) return ''
  const locale = 'pt-BR'
  const start = new Date(`${range.start}T00:00:00`)
  if (period === 'day') return start.toLocaleDateString(locale, { day:'numeric', month:'long', year:'numeric' })
  if (period === 'month') return start.toLocaleDateString(locale, { month:'long', year:'numeric' })
  if (!range.end) return start.toLocaleDateString(locale, { day:'numeric', month:'short', year:'numeric' })
  const end = new Date(`${range.end}T00:00:00`)
  const fmtShort = d => d.toLocaleDateString(locale, { day:'numeric', month:'short' })
  return `${fmtShort(start)} – ${fmtShort(end)} ${end.getFullYear()}`
}

function getPreviousPeriodRange(period, range) {
  if (!range.start || !range.end) return { start:'', end:'' }
  if (period === 'custom') {
    const startD = new Date(`${range.start}T00:00:00`)
    const endD = new Date(`${range.end}T00:00:00`)
    const diff = endD.getTime() - startD.getTime()
    const prevEnd = new Date(startD.getTime() - 24 * 60 * 60 * 1000)
    const prevStart = new Date(prevEnd.getTime() - diff)
    const f = d => d.toISOString().split('T')[0]
    return { start:f(prevStart), end:f(prevEnd) }
  }
  const start = new Date(`${range.start}T00:00:00`)
  const prevEnd = new Date(start.getTime() - 24 * 60 * 60 * 1000)

  if (period === 'day') {
    const date = formatDateInput(prevEnd)
    return { start:date, end:date }
  }

  if (period === 'month') {
    const prevStart = new Date(prevEnd.getFullYear(), prevEnd.getMonth(), 1)
    return { start:formatDateInput(prevStart), end:formatDateInput(prevEnd) }
  }

  if (period === 'quarter') {
    const prevStart = new Date(prevEnd.getFullYear(), prevEnd.getMonth() - 2, 1)
    return { start:formatDateInput(prevStart), end:formatDateInput(prevEnd) }
  }

  if (period === 'semester') {
    const prevStart = new Date(prevEnd.getFullYear(), prevEnd.getMonth() - 5, 1)
    return { start:formatDateInput(prevStart), end:formatDateInput(prevEnd) }
  }

  if (period === 'year') {
    const prevStart = new Date(prevEnd.getFullYear(), prevEnd.getMonth() - 11, 1)
    return { start:formatDateInput(prevStart), end:formatDateInput(prevEnd) }
  }

  return { start:'', end:'' }
}

function Sparkline({ values, color }) {
  if (!values || values.length < 2) return null
  const W = 80, H = 28, pad = 2
  const min = Math.min(...values)
  const max = Math.max(...values)
  const range = max - min || 1
  const pts = values.map((v, i) => {
    const x = pad + (i / (values.length - 1)) * (W - pad * 2)
    const y = pad + (1 - (v - min) / range) * (H - pad * 2)
    return `${x.toFixed(1)},${y.toFixed(1)}`
  }).join(' ')
  return (
    <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} style={{ display:'block', overflow:'visible' }} aria-hidden="true">
      <polyline
        points={pts}
        fill="none"
        stroke={color}
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        opacity="0.75"
      />
    </svg>
  )
}

// Tons para o banner, que é escuro nos dois temas.
const HERO_TONE = { good:'#B2F5C2', bad:'#FFD2D2' }

function DeltaBadge({ current, previous, isPositiveGood = true, onDark = false }) {
  if (previous === undefined || previous === null || previous === 0) return null
  const delta = ((current - previous) / Math.abs(previous)) * 100
  const isImprovement = isPositiveGood ? delta >= 0 : delta <= 0
  const color = onDark ? HERO_TONE[isImprovement ? 'good' : 'bad'] : isImprovement ? C.green : C.red
  const arrow = delta >= 0 ? '▲' : '▼'
  const abs = Math.abs(delta)
  const label = abs >= 10 ? `${Math.round(abs)}%` : `${abs.toFixed(1)}%`
  return (
    <span style={{ fontSize:11, fontWeight:700, color, marginLeft:6, display:'inline-flex', alignItems:'center', gap:2 }}>
      {arrow}{label}
    </span>
  )
}

function useWindowWidth() {
  const [width, setWidth] = useState(typeof window !== 'undefined' ? window.innerWidth : 1024)
  useEffect(() => {
    function handleResize() { setWidth(window.innerWidth) }
    window.addEventListener('resize', handleResize)
    return () => window.removeEventListener('resize', handleResize)
  }, [])
  return width
}

function formatChartMonth(key) {
  return new Date(`${key}-01T00:00:00`).toLocaleDateString('pt-BR', { month:'short' }).replace('.', '')
}

function getChartMonthKeys(range, revenueByMonth = {}, expenseByMonth = {}) {
  if (!range?.start || !range?.end) {
    return Object.keys({ ...revenueByMonth, ...expenseByMonth }).sort().slice(-12)
  }

  const start = new Date(`${range.start}T00:00:00`)
  const end = new Date(`${range.end}T00:00:00`)
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || start > end) return []

  const keys = []
  const cursor = new Date(start.getFullYear(), start.getMonth(), 1)
  const lastMonth = new Date(end.getFullYear(), end.getMonth(), 1)
  while (cursor <= lastMonth) {
    keys.push(`${cursor.getFullYear()}-${String(cursor.getMonth() + 1).padStart(2, '0')}`)
    cursor.setMonth(cursor.getMonth() + 1)
  }
  return keys
}

function FlowLineChart({ monthKeys, revenueByMonth, expenseByMonth, formatMoney, isMobile }) {
  const [hovered, setHovered] = useState(null)
  if (!monthKeys.length) return <div className="dashboard-chart-empty">Ainda não há movimentações suficientes para montar o fluxo.</div>

  const width = 760
  const height = isMobile ? 250 : 290
  const pad = { top:24, right:20, bottom:42, left:12 }
  const plotW = width - pad.left - pad.right
  const plotH = height - pad.top - pad.bottom
  const points = monthKeys.map((key, index) => ({
    key,
    label:formatChartMonth(key),
    revenue:Number(revenueByMonth[key] || 0),
    expense:Number(expenseByMonth[key] || 0),
    x:pad.left + (monthKeys.length === 1 ? plotW / 2 : (index / (monthKeys.length - 1)) * plotW),
  }))
  const max = Math.max(...points.flatMap(point => [point.revenue, point.expense]), 1)
  const y = value => pad.top + plotH - (value / max) * plotH
  const line = key => points.map(point => `${point.x},${y(point[key])}`).join(' ')
  const area = key => `${points[0].x},${pad.top + plotH} ${line(key)} ${points[points.length - 1].x},${pad.top + plotH}`
  const active = hovered == null ? null : points[hovered]
  const gridValues = [0, 0.25, 0.5, 0.75, 1]

  return (
    <div className="dashboard-line-chart" onMouseLeave={() => setHovered(null)}>
      <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label="Evolução de entradas e saídas no período">
        <defs>
          <linearGradient id="dashboard-revenue-fill" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor={C.cyan} stopOpacity=".28" />
            <stop offset="100%" stopColor={C.cyan} stopOpacity="0" />
          </linearGradient>
          <linearGradient id="dashboard-expense-fill" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor={C.red} stopOpacity=".2" />
            <stop offset="100%" stopColor={C.red} stopOpacity="0" />
          </linearGradient>
          <filter id="dashboard-line-glow" x="-30%" y="-30%" width="160%" height="160%">
            <feGaussianBlur stdDeviation="4" result="blur" />
            <feMerge><feMergeNode in="blur" /><feMergeNode in="SourceGraphic" /></feMerge>
          </filter>
        </defs>
        {gridValues.map(value => {
          const lineY = pad.top + plotH - value * plotH
          return <line key={value} x1={pad.left} x2={width - pad.right} y1={lineY} y2={lineY} className="dashboard-chart-grid" />
        })}
        <polygon points={area('revenue')} fill="url(#dashboard-revenue-fill)" />
        <polygon points={area('expense')} fill="url(#dashboard-expense-fill)" />
        <polyline points={line('revenue')} className="dashboard-chart-line revenue" filter="url(#dashboard-line-glow)" />
        <polyline points={line('expense')} className="dashboard-chart-line expense" />
        {points.map((point, index) => (
          <g key={point.key} onMouseEnter={() => setHovered(index)}>
            <rect x={point.x - Math.max(plotW / monthKeys.length / 2, 24)} y={pad.top} width={Math.max(plotW / monthKeys.length, 48)} height={plotH} fill="transparent" />
            <circle cx={point.x} cy={y(point.revenue)} r={active?.key === point.key ? 6 : 3.5} className="dashboard-chart-dot revenue-dot" />
            <circle cx={point.x} cy={y(point.expense)} r={active?.key === point.key ? 6 : 3.5} className="dashboard-chart-dot expense-dot" />
            <text x={point.x} y={height - 15} textAnchor="middle" className="dashboard-chart-label">{point.label}</text>
          </g>
        ))}
        {active && (
          <>
            <line x1={active.x} x2={active.x} y1={pad.top} y2={pad.top + plotH} className="dashboard-chart-guide" />
            <foreignObject x={Math.min(Math.max(active.x - 105, 8), width - 218)} y={10} width="210" height="78">
              <div className="dashboard-chart-tooltip">
                <strong>{active.label}</strong>
                <span><i className="dashboard-tooltip-dot revenue" />Entradas: {formatMoney(active.revenue)}</span>
                <span><i className="dashboard-tooltip-dot expense" />Saídas: {formatMoney(active.expense)}</span>
              </div>
            </foreignObject>
          </>
        )}
      </svg>
    </div>
  )
}

export function Dashboard({ data, saveError }) {
  const navigate = useNavigate()
  const { user } = useAuth()
  const { ownerId } = useUserRole()
  const effectiveUserId = ownerId || user?.id
  // `data` (src/dataModel.js) não carrega pacientes — Patients.jsx busca a lista por conta
  // própria. Aqui só precisamos do nome, então buscamos à parte em vez de duplicar aquele load.
  const [patients, setPatients] = useState([])
  useEffect(() => {
    if (!effectiveUserId) return
    fetchPatientNames(effectiveUserId).then(setPatients)
  }, [effectiveUserId])
  const surgeryPaymentAlerts = useMemo(() => computeSurgeryPaymentAlerts({ ...data, patients }), [data, patients])
  const windowWidth = useWindowWidth()
  const isMobile = windowWidth < 900
  const { financialPrivacyMode, toggleFinancialPrivacy, presentationMode } = useFinancialPrivacy()
  const [showCompareModal, setShowCompareModal] = useState(false)
  const [period, setPeriod] = useState('month')
  const [customRange, setCustomRange] = useState({ start:'', end:'' })
  const { detail, openDrilldown, closeDrilldown } = useFinancialDrilldown()

  const periodRange = useMemo(() => getDashboardPeriodRange(period, customRange), [period, customRange])
  const prevRange = useMemo(() => getPreviousPeriodRange(period, periodRange), [period, periodRange])
  const periodLabel = useMemo(() => formatPeriodLabel(period, periodRange), [period, periodRange])

  const m = useMemo(
    () => buildMetrics(data, { startDate: periodRange.start, endDate: periodRange.end, balanceDate: periodRange.end }),
    [data, periodRange]
  )
  const pm = useMemo(
    () => buildMetrics(data, { startDate: prevRange.start, endDate: prevRange.end, balanceDate: prevRange.end }),
    [data, prevRange]
  )
  const allTimeM = useMemo(() => buildMetrics(data), [data])
  const prevAllTimeM = useMemo(() => buildMetrics(data, { endDate: prevRange.end }), [data, prevRange])

  const monthKeys = getChartMonthKeys(periodRange, m.revenueByMonth, m.expenseByMonth)
  const topProcedure = m.byProcedure[0]
  const topProduct = m.productsByPerformance[0]
  const formatMoney = value => maskFinancialValue(value, financialPrivacyMode, fmt)

  const revenueSparkValues = monthKeys.map(k => m.revenueByMonth[k] || 0)
  const cashSparkValues = monthKeys.map(k => (m.revenueByMonth[k] || 0) - (m.expenseByMonth[k] || 0))

  const totalExpenses = m.totalExpenses ?? (m.surgeryCostTotal + m.consultationCostTotal + m.productPurchaseTotal + m.operationalExpenses + m.taxExpenses)
  const prevTotalExpenses = pm.totalExpenses ?? (pm.surgeryCostTotal + pm.consultationCostTotal + pm.productPurchaseTotal + pm.operationalExpenses + pm.taxExpenses)
  const netMargin = m.grossRevenue > 0 ? ((m.netProfit / m.grossRevenue) * 100).toFixed(1) + '%' : '—'
  const netProfitColor = m.netProfit >= 0 ? C.green : C.red
  const cashColor = allTimeM.cashBalance >= 0 ? C.green : C.red

  const kpis = [
    {
      label: 'Faturamento bruto',
      value: m.grossRevenue,
      prevValue: pm.grossRevenue,
      isPositiveGood: true,
      isCurrency: true,
      subLabel: 'Margem líquida',
      subValue: null,
      subCustom: netMargin,
      color: C.green,
      glow: C.green + '22',
      sparkline: revenueSparkValues,
      sparkColor: C.green,
      detailsKey:'grossRevenue',
    },
    {
      label: 'Lucro líquido',
      value: m.netProfit,
      prevValue: pm.netProfit,
      isPositiveGood: true,
      isCurrency: true,
      subLabel: 'Impostos',
      subValue: m.taxExpenses,
      subIsCurrency: true,
      color: netProfitColor,
      glow: netProfitColor + '22',
      sparkline: null,
      sparkColor: netProfitColor,
      detailsKey:'netProfit',
    },
    {
      label: 'Total de despesas',
      value: totalExpenses,
      prevValue: prevTotalExpenses,
      isPositiveGood: false,
      isCurrency: true,
      subLabel: 'Operacional',
      subValue: m.operationalExpenses,
      subIsCurrency: true,
      color: C.red,
      glow: C.red + '22',
      sparkline: null,
      sparkColor: C.red,
      detailsKey:'totalExpenses',
    },
    {
      label: 'Caixa atual',
      value: allTimeM.cashBalance,
      prevValue: prevAllTimeM.cashBalance,
      isPositiveGood: true,
      isCurrency: true,
      subLabel: 'Previsão',
      subValue: m.prediction,
      subIsCurrency: true,
      color: cashColor,
      glow: cashColor + '22',
      sparkline: cashSparkValues,
      sparkColor: cashColor,
      detailsKey:'cashBalance',
      detailsSource:'allTime',
    },
  ]

  const computedGoals = useMemo(() => (data.goals || []).map(goal => {
    if (goal.metric === 'reducao_custo') {
      const currentRange = getPeriodRange('month')
      const nowDate = new Date()
      const prevMonthDate = new Date(nowDate.getFullYear(), nowDate.getMonth() - 1, 1)
      const prevYear = prevMonthDate.getFullYear()
      const prevMonth = String(prevMonthDate.getMonth() + 1).padStart(2, '0')
      const prevStart = `${prevYear}-${prevMonth}-01`
      const lastDay = new Date(prevYear, prevMonthDate.getMonth() + 1, 0).getDate()
      const prevEnd = `${prevYear}-${prevMonth}-${String(lastDay).padStart(2, '0')}`
      const curM = buildMetrics(data, { startDate:currentRange.start, endDate:currentRange.end, balanceDate:currentRange.end })
      const preM = buildMetrics(data, { startDate:prevStart, endDate:prevEnd, balanceDate:prevEnd })
      const reduction = (preM.totalExpenses ?? (preM.operationalExpenses + preM.taxExpenses + preM.surgeryCostTotal + preM.productPurchaseTotal)) - (curM.totalExpenses ?? (curM.operationalExpenses + curM.taxExpenses + curM.surgeryCostTotal + curM.productPurchaseTotal))
      return {
        ...goal,
        current:reduction,
        detailRows:[
          ...(preM.drilldowns?.totalExpenses || []),
          ...(curM.drilldowns?.totalExpenses || []).map(item => ({ ...item, value:-Number(item.value || 0) })),
        ],
      }
    }
    const range = getPeriodRange(
      goal.period === 'mensal' ? 'month' : goal.period === 'trimestral' ? 'quarter' : goal.period === 'anual' ? 'year' : 'custom',
      goal.period === 'personalizado' ? { start:today().slice(0, 7) + '-01', end:goal.dueDate } : {}
    )
    const metrics = buildMetrics(data, { startDate:range.start, endDate:range.end || goal.dueDate, balanceDate:goal.dueDate })
    const current = { faturamento:metrics.grossRevenue, cirurgias:metrics.surgeriesCompleted, consultas:metrics.consultationsCompleted, lucro:metrics.netProfit, ticket_medio:metrics.averageTicket, fluxo_caixa:metrics.cashBalance }[goal.metric] || 0
    const detailsKey = { faturamento:'grossRevenue', lucro:'netProfit', fluxo_caixa:'cashBalance' }[goal.metric]
    return { ...goal, current, detailRows:detailsKey ? metrics.drilldowns?.[detailsKey] || [] : null }
  }), [data])

  const topGoals = useMemo(() => [...computedGoals].sort((a, b) => {
    const pctA = a.target > 0 ? a.current / a.target : 0
    const pctB = b.target > 0 ? b.current / b.target : 0
    return pctB - pctA
  }).slice(0, 4), [computedGoals])

  return (
    <>
    {showCompareModal && <CompareModal data={data} onClose={() => setShowCompareModal(false)} />}
    <FinancialDrilldownModal detail={detail} onClose={closeDrilldown} />
    <div className="dashboard-shell" style={{ display:'flex', flexDirection:'column', gap:24 }}>

      <div className="dashboard-hero">
        <div className="dashboard-hero-media" aria-hidden="true">
          <img src="/assets/brand/fotos/foto-maos.jpg" alt="" />
        </div>
        <div>
          <span className="dashboard-eyebrow">Radar financeiro · {periodLabel || 'período selecionado'}</span>
          <h2>Visão geral da operação</h2>
          <p>Os indicadores mais importantes da clínica, organizados para uma decisão rápida.</p>
        </div>
        <div className="dashboard-hero-number">
          <span>Resultado do período</span>
          <strong style={{ color:HERO_TONE[m.netProfit >= 0 ? 'good' : 'bad'] }}>{formatMoney(m.netProfit)}</strong>
          <small><DeltaBadge current={m.netProfit} previous={pm.netProfit} onDark /> margem {netMargin}</small>
        </div>
      </div>

      {/* Seletor de período */}
      <div style={{ background:`linear-gradient(180deg, ${C.bg}FA, ${C.bg}EB)`, border:`1px solid ${C.border}66`, borderRadius:18, padding:isMobile ? 14 : 18, backdropFilter:'blur(12px)' }}>
        <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', gap:8, flexWrap:'wrap', marginBottom:12 }}>
          <div>
            <div style={{ fontSize:13, fontWeight:700, color:C.text }}>Período analisado</div>
            {periodLabel && <div style={{ fontSize:12, color:C.textSub, marginTop:2 }}>{periodLabel}</div>}
          </div>
          <div style={{ display:'flex', gap:8, alignItems:'center', flexWrap:'wrap' }}>
            {/* Comparison button */}
            <button
              onClick={() => setShowCompareModal(true)}
              title="Abrir análise comparativa"
              style={{
                display:'inline-flex', alignItems:'center', gap:6,
                padding:'8px 12px', borderRadius:999,
                border:`1px solid ${C.border}`,
                background: 'transparent',
                color: C.textSub,
                cursor:'pointer', fontFamily:'inherit', fontSize:12, fontWeight:700,
              }}
            >
              ↕ Comparar períodos
            </button>
            {/* Privacy toggle */}
            <button
              onClick={toggleFinancialPrivacy}
              disabled={presentationMode}
              aria-label={presentationMode
                ? 'Valores ocultos pelo modo apresentação; desligue no olho do cabeçalho'
                : (financialPrivacyMode ? 'Mostrar valores financeiros' : 'Ocultar valores financeiros')}
              /* Com o modo apresentacao ligado este botao nao consegue revelar nada, porque
                 aquele modo e mais forte. Em vez de recusar em silencio -- clicar e nada
                 acontecer --, ele se desabilita e diz onde esta o controle. */
              title={presentationMode
                ? 'O modo apresentação está ligado e esconde todos os dados. Desligue no olho do cabeçalho para voltar a ver os valores.'
                : (financialPrivacyMode ? 'Mostrar valores financeiros' : 'Ocultar valores financeiros')}
              style={{
                display:'inline-flex', alignItems:'center', gap:6,
                padding:'8px 12px', borderRadius:999,
                border:`1px solid ${financialPrivacyMode ? C.accent + '55' : C.border}`,
                background: financialPrivacyMode ? C.accent + '14' : 'transparent',
                color: financialPrivacyMode ? C.accentLight : C.textSub,
                cursor:presentationMode ? 'not-allowed' : 'pointer', fontFamily:'inherit', fontSize:12, fontWeight:700,
                opacity:presentationMode ? 0.55 : 1,
              }}
            >
              <EyeIcon off={financialPrivacyMode} />
              {presentationMode ? 'Oculto na apresentação' : (financialPrivacyMode ? 'Mostrar' : 'Ocultar')}
            </button>
            {/* Sync status */}
            <span style={{
              display:'inline-flex', alignItems:'center', gap:5,
              padding:'6px 10px', borderRadius:999, fontSize:11, fontWeight:700,
              background: saveError ? C.red + '18' : C.green + '18',
              color: saveError ? C.red : C.green,
              border: `1px solid ${saveError ? C.red + '44' : C.green + '44'}`,
              userSelect:'none',
            }}>
              {saveError ? '⚠ Erro' : '● Atualizado'}
            </span>
          </div>
        </div>

        {/* Period pills */}
        <div style={{ display:'flex', gap:6, flexWrap:'wrap' }}>
          {PERIOD_OPTIONS.map(option => {
            const active = period === option.value
            return (
              <button
                key={option.value}
                onClick={() => setPeriod(option.value)}
                style={{
                  padding:'8px 14px', borderRadius:999, cursor:'pointer',
                  fontFamily:'inherit', fontSize:12, fontWeight:active ? 700 : 600,
                  border: active ? `1px solid ${C.accent}66` : `1px solid ${C.border}`,
                  background: active ? C.accent + '20' : 'transparent',
                  color: active ? C.accentLight : C.textSub,
                  transition:'all 0.15s',
                }}
              >
                {option.label}
              </button>
            )
          })}
        </div>

        {/* Custom date range inputs */}
        {period === 'custom' && (
          <div style={{ display:'flex', gap:10, marginTop:12, flexWrap:'wrap', alignItems:'center' }}>
            <div style={{ display:'flex', flexDirection:'column', gap:4 }}>
              <label style={{ fontSize:11, color:C.textDim, fontWeight:600 }}>Data inicial</label>
              <input
                type="date"
                value={customRange.start}
                onChange={e => setCustomRange(current => ({ ...current, start:e.target.value }))}
                style={{ padding:'8px 12px', borderRadius:8, border:`1px solid ${C.border}`, background:'transparent', color:C.text, fontFamily:'inherit', fontSize:13 }}
              />
            </div>
            <div style={{ display:'flex', flexDirection:'column', gap:4 }}>
              <label style={{ fontSize:11, color:C.textDim, fontWeight:600 }}>Data final</label>
              <input
                type="date"
                value={customRange.end}
                onChange={e => setCustomRange(current => ({ ...current, end:e.target.value }))}
                style={{ padding:'8px 12px', borderRadius:8, border:`1px solid ${C.border}`, background:'transparent', color:C.text, fontFamily:'inherit', fontSize:13 }}
              />
            </div>
          </div>
        )}
      </div>

      {/* Cirurgias com pagamento pendente perto da data. Oculto em modo apresentação: expõe
          nome de paciente + valor em texto puro, o que quebraria o propósito do modo. */}
      {surgeryPaymentAlerts.length > 0 && !presentationMode && (
        <Card style={{ border:`1px solid ${(surgeryPaymentAlerts[0].tier === 'alarm' ? C.red : C.yellow)}55` }}>
          <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', marginBottom:14 }}>
            <h3 style={{ margin:0, fontSize:13, color:C.textSub, fontWeight:700, letterSpacing:'0.08em', textTransform:'uppercase' }}>Cirurgias com pagamento pendente</h3>
            <span style={{ fontSize:11, color:C.textDim }}>{surgeryPaymentAlerts.length} paciente{surgeryPaymentAlerts.length !== 1 ? 's' : ''}</span>
          </div>
          <div style={{ display:'grid', gap:10 }}>
            {surgeryPaymentAlerts.map(alert => {
              const color = alert.tier === 'alarm' ? C.red : C.yellow
              const dayLabel = alert.daysUntil < 0 ? 'cirurgia atrasada' : alert.daysUntil === 0 ? 'cirurgia hoje' : `cirurgia em ${alert.daysUntil}d`
              const target = alert.patientId ? `/app/patients?patient=${alert.patientId}&tab=financeiro` : '/app/patients'
              return (
                <div key={alert.key} role="button" tabIndex={0} onClick={() => navigate(target)} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') navigate(target) }}
                  style={{ display:'flex', justifyContent:'space-between', alignItems:'center', gap:12, padding:'12px 14px', borderRadius:10, background:color+'0d', border:`1px solid ${color}33`, cursor:'pointer' }}>
                  <div>
                    <div style={{ fontSize:13.5, fontWeight:700, color:C.text }}>{alert.patientName}</div>
                    <div style={{ fontSize:11.5, color, fontWeight:700, marginTop:2 }}>{dayLabel}</div>
                  </div>
                  <div style={{ fontSize:14, fontWeight:800, color }}>{formatMoney(alert.openAmount)}</div>
                </div>
              )
            })}
          </div>
        </Card>
      )}

      {/* KPI cards */}
      <div className="dashboard-kpi-grid" style={{ gap:isMobile ? 10 : 16 }}>
        {kpis.map(item => (
          <Card
            key={item.label}
            glow={item.glow}
            onClick={() => {
              const source = item.detailsSource === 'allTime' ? allTimeM : m
              openDrilldown(item.label, source.drilldowns?.[item.detailsKey] || [], item.value, `Lançamentos que compõem ${item.label.toLowerCase()} no período selecionado.`)
            }}
            title="Clique para ver os lançamentos"
            ariaLabel={`Ver lançamentos de ${item.label}`}
            style={{ padding:isMobile ? 14 : 20, minHeight:isMobile ? 132 : 158 }}
          >
            <div className="dashboard-kpi-top" style={{ display:'flex', justifyContent:'space-between', alignItems:'flex-start' }}>
              <div style={{ fontSize:isMobile ? 10 : 11, color:C.textSub, fontWeight:700, letterSpacing:'0.1em', textTransform:'uppercase', marginBottom:8, lineHeight:1.35 }}>{item.label}</div>
              {item.sparkline && item.sparkline.length >= 2 && (
                <Sparkline values={item.sparkline} color={item.sparkColor} />
              )}
            </div>
            <div className="dashboard-kpi-value" style={{ fontSize:isMobile ? 20 : 26, fontWeight:800, color:item.color, letterSpacing:'-0.04em', display:'flex', alignItems:'baseline', flexWrap:'wrap', lineHeight:1.2 }}>
              {item.isCurrency ? formatMoney(item.value) : fmtN(item.value)}
            </div>
            <div style={{ fontSize:isMobile ? 11 : 12, color:C.textDim, marginTop:4, lineHeight:1.4 }}>
              {item.subLabel}: {item.subCustom != null ? item.subCustom : item.subIsCurrency ? formatMoney(item.subValue) : fmtN(item.subValue)}
            </div>
            <div style={{ fontSize:10, color:C.accentLight, marginTop:8, fontWeight:700 }}>Ver lançamentos →</div>
          </Card>
        ))}
      </div>

      {/* Goals widget */}
      {topGoals.length > 0 && (
        <Card>
          <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', marginBottom:16 }}>
            <h3 style={{ margin:0, fontSize:13, color:C.textSub, fontWeight:700, letterSpacing:'0.08em', textTransform:'uppercase' }}>Progresso das metas</h3>
            <span style={{ fontSize:11, color:C.textDim }}>{topGoals.length} de {computedGoals.length} meta{computedGoals.length !== 1 ? 's' : ''}</span>
          </div>
          <div style={{ display:'grid', gridTemplateColumns:isMobile ? '1fr' : 'repeat(auto-fill, minmax(260px, 1fr))', gap:16 }}>
            {topGoals.map(goal => {
              const pct = goal.target > 0 ? Math.min(100, (goal.current / goal.target) * 100) : 0
              const done = goal.current >= goal.target
              const color = done ? C.green : pct >= 70 ? C.cyan : pct >= 40 ? C.accent : C.yellow
              const isCountMetric = goal.metric === 'cirurgias' || goal.metric === 'consultas'
              const displayVal = v => maskFinancialValue(v, financialPrivacyMode, isCountMetric ? fmtN : fmt)
              const dueDate = goal.dueDate ? new Date(`${goal.dueDate}T00:00:00`) : null
              const nowMidnight = new Date(); nowMidnight.setHours(0,0,0,0)
              const daysLeft = dueDate ? Math.floor((dueDate.getTime() - nowMidnight.getTime()) / (1000*60*60*24)) : null
              const daysColor = daysLeft === null ? C.textDim : daysLeft < 0 ? C.red : daysLeft <= 7 ? C.yellow : C.textDim
              const daysLabel = daysLeft === null ? '' : daysLeft < 0 ? 'Vencida' : daysLeft === 0 ? 'Vence hoje' : `${daysLeft}d restantes`
              return (
                <div key={goal.id} role={goal.detailRows ? 'button' : undefined} tabIndex={goal.detailRows ? 0 : undefined} onClick={goal.detailRows ? () => openDrilldown(`Meta — ${goal.name}`, goal.detailRows, goal.current, 'Lançamentos que formam o valor atual desta meta.') : undefined} onKeyDown={goal.detailRows ? event => { if (event.key === 'Enter' || event.key === ' ') event.currentTarget.click() } : undefined} title={goal.detailRows ? 'Clique para ver os lançamentos' : undefined} style={{ padding:'14px 16px', borderRadius:12, background:color+'0d', border:`1px solid ${color}33`, cursor:goal.detailRows ? 'pointer' : undefined }}>
                  <div style={{ display:'flex', justifyContent:'space-between', alignItems:'flex-start', marginBottom:8 }}>
                    <div style={{ fontSize:13, fontWeight:700, color:C.text, flex:1, paddingRight:8, lineHeight:1.35 }}>{goal.name}</div>
                    {done && <span style={{ fontSize:11, fontWeight:700, color:C.green, whiteSpace:'nowrap' }}>🎯 Atingida</span>}
                  </div>
                  <Progress val={pct} max={100} color={color} h={8} />
                  <div style={{ display:'flex', justifyContent:'space-between', marginTop:8, alignItems:'center' }}>
                    <div>
                      <span style={{ fontSize:13, fontWeight:800, color }}>{displayVal(goal.current)}</span>
                      <span style={{ fontSize:11, color:C.textDim }}> / {displayVal(goal.target)}</span>
                    </div>
                    <div style={{ textAlign:'right' }}>
                      <span style={{ fontSize:12, fontWeight:700, color }}>{pct.toFixed(0)}%</span>
                      {daysLabel && <div style={{ fontSize:10, color:daysColor, fontWeight:600 }}>{daysLabel}</div>}
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        </Card>
      )}

      <div className="dashboard-main-grid" style={{ display:'grid', gridTemplateColumns:isMobile ? '1fr' : '1.35fr 1fr', gap:16 }}>
        <Card style={{ minWidth:0 }}>
          <div className="dashboard-card-heading">
            <div><span className="dashboard-eyebrow">Fluxo operacional</span><h3>Entradas x saídas</h3></div>
            <span className="dashboard-live-pill"><i /> ao vivo</span>
          </div>
          <FlowLineChart monthKeys={monthKeys} revenueByMonth={m.revenueByMonth} expenseByMonth={m.expenseByMonth} formatMoney={formatMoney} isMobile={isMobile} />
          <div className="dashboard-chart-legend"><span><i className="revenue" />Entradas</span><span><i className="expense" />Saídas</span><span className="dashboard-chart-hint">Passe o cursor sobre a linha</span></div>
        </Card>

        <Card>
          <div className="dashboard-card-heading"><div><span className="dashboard-eyebrow">Performance</span><h3>Ranking de rentabilidade</h3></div><span className="dashboard-card-icon">↗</span></div>
          <div style={{ display:'flex', flexDirection:'column', gap:18 }}>
            <div>
              <div style={{ display:'flex', justifyContent:'space-between', marginBottom:6 }}><span style={{ fontSize:13, color:C.text, fontWeight:600 }}>Procedimento líder</span><span style={{ fontSize:13, color:C.textSub }}>{topProcedure ? formatMoney(topProcedure.profit) : 'Sem dados'}</span></div>
              <Progress val={topProcedure?.profit || 0} max={Math.max(topProcedure?.profit || 1, 1)} color={C.accent} h={8} />
              <span style={{ fontSize:11, color:C.textDim, marginTop:3, display:'block' }}>{topProcedure ? topProcedure.name : 'Cadastre cirurgias para ranquear procedimentos.'}</span>
            </div>
            <div>
              <div style={{ display:'flex', justifyContent:'space-between', marginBottom:6 }}><span style={{ fontSize:13, color:C.text, fontWeight:600 }}>Produto líder</span><span style={{ fontSize:13, color:C.textSub }}>{topProduct ? formatMoney(topProduct.profit) : 'Sem dados'}</span></div>
              <Progress val={topProduct?.profit || 0} max={Math.max(topProduct?.profit || 1, 1)} color={C.yellow} h={8} />
              <span style={{ fontSize:11, color:C.textDim, marginTop:3, display:'block' }}>{topProduct ? `${topProduct.name} · ${fmtN(topProduct.soldQty)} vendido(s)` : 'Cadastre produtos e registre vendas.'}</span>
            </div>
            <div style={{ padding:'14px 0', borderTop:`1px solid ${C.border}22` }}>
              <div style={{ fontSize:11, color:C.textSub, fontWeight:700, letterSpacing:'0.08em', textTransform:'uppercase', marginBottom:8 }}>Composição do faturamento</div>
              <Stack label="Cirurgias" value={m.surgeryRevenue} total={m.grossRevenue} color={C.accent} hidden={financialPrivacyMode} onClick={() => openDrilldown('Receita de cirurgias', m.drilldowns?.surgeryRevenue, m.surgeryRevenue)} />
              <Stack label="Consultas" value={m.consultationRevenue} total={m.grossRevenue} color={C.cyan} hidden={financialPrivacyMode} onClick={() => openDrilldown('Receita de consultas', m.drilldowns?.consultationRevenue, m.consultationRevenue)} />
              <Stack label="Produtos" value={m.productSalesRevenue} total={m.grossRevenue} color={C.yellow} hidden={financialPrivacyMode} onClick={() => openDrilldown('Receita de produtos', m.drilldowns?.productSalesRevenue, m.productSalesRevenue)} />
              <Stack label="Outras receitas" value={m.extraRevenueTotal} total={m.grossRevenue} color={C.green} hidden={financialPrivacyMode} onClick={() => openDrilldown('Outras receitas', m.drilldowns?.extraRevenueTotal, m.extraRevenueTotal)} />
            </div>
          </div>
        </Card>
      </div>

      {/* Rentabilidade por convênio */}
      {Object.keys(m.consultationsByInsurance).length > 0 && (
        <Card>
          <h3 style={{ margin:'0 0 16px', fontSize:13, color:C.textSub, fontWeight:700, letterSpacing:'0.08em', textTransform:'uppercase' }}>Rentabilidade por convênio</h3>
          <div style={{ overflowX:'auto' }}>
            <InsuranceBreakdown consultationsByInsurance={m.consultationsByInsurance} />
          </div>
        </Card>
      )}

    </div>
    </>
  )
}

function Stack({ label, value, total, color, hidden, onClick }) {
  return <div role="button" tabIndex={0} onClick={onClick} onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') onClick?.() }} title="Clique para ver os lançamentos" style={{ marginBottom:10, cursor:'pointer', padding:'3px 0' }}><div style={{ display:'flex', justifyContent:'space-between', marginBottom:4 }}><span style={{ color:C.textSub, fontSize:12 }}>{label}</span><span style={{ color, fontSize:12, fontWeight:700 }}>{hidden ? maskMoney() : fmt(value)}</span></div><Progress val={value} max={Math.max(total || 1, 1)} color={color} h={7} /></div>
}

