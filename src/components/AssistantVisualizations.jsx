import { useMemo, useState } from 'react'
import { C } from '../theme.js'
import { exportReportWorkbook } from '../lib/reportWorkbook.js'

export function AssistantVisualizations({ visualizations = [] }) {
  if (!Array.isArray(visualizations) || visualizations.length === 0) return null
  return <div style={{ display:'grid', gap:10, marginTop:12 }}>{visualizations.map((visualization, index) => <VisualizationCard key={`${visualization.title || visualization.type}-${index}`} visualization={visualization} />)}</div>
}

function VisualizationCard({ visualization }) {
  const metrics = Array.isArray(visualization.metrics) && visualization.metrics.length ? visualization.metrics : [{ key:'value', label:'Valor' }]
  const [metricKey, setMetricKey] = useState(metrics[0].key)
  const data = Array.isArray(visualization.data)
    ? visualization.data.filter(item => item && (item.label || visualization.type === 'table'))
    : []
  const selectedMetric = metrics.find(item => item.key === metricKey) || metrics[0]
  if (!data.length) return null

  const exportExcel = () => { if (visualization.report) exportReportWorkbook(visualization.report, { clinicName:'SurgiMetrics' }) }
  const printReport = () => {
    if (!visualization.report || typeof window === 'undefined') return
    const report = visualization.report
    const rows = (report.rows || []).map(row => `<tr>${(report.columns || []).map(column => `<td>${escapeHtml(row[column.key])}</td>`).join('')}</tr>`).join('')
    const headers = (report.columns || []).map(column => `<th>${escapeHtml(column.label)}</th>`).join('')
    const popup = window.open('', '_blank', 'noopener,noreferrer,width=960,height=700')
    if (!popup) return
    popup.document.write(`<html><head><title>${escapeHtml(report.title)}</title><style>body{font:14px Arial;padding:28px;color:#111827}table{border-collapse:collapse;width:100%;margin-top:18px}th,td{border:1px solid #d1d5db;padding:8px;text-align:left}th{background:#2563eb;color:white}</style></head><body><h1>${escapeHtml(report.title)}</h1><p>${escapeHtml(report.description || '')}</p><p>Período: ${escapeHtml(report.period?.label || '')}</p><table><thead><tr>${headers}</tr></thead><tbody>${rows}</tbody></table></body></html>`)
    popup.document.close(); popup.focus(); popup.print()
  }
  return <section aria-label={visualization.title || 'Visualização'} style={{ padding:12, borderRadius:12, border:`1px solid ${C.border}`, background:`${C.card}cc` }}>
    <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between', gap:8, flexWrap:'wrap' }}>
      <div style={{ color:C.text, fontSize:12, fontWeight:800 }}>{visualization.title || 'Visualização'}</div>
      {metrics.length > 1 && <div role="group" aria-label="Métrica do gráfico" style={{ display:'flex', gap:4, flexWrap:'wrap' }}>{metrics.map(metric => <button key={metric.key} type="button" aria-pressed={metric.key === metricKey} onClick={() => setMetricKey(metric.key)} style={{ border:`1px solid ${metric.key === metricKey ? C.accent : C.border}`, background:metric.key === metricKey ? `${C.accent}22` : 'transparent', color:metric.key === metricKey ? C.accentLight : C.textSub, borderRadius:999, padding:'4px 8px', fontSize:10, cursor:'pointer' }}>{metric.label}</button>)}</div>}
    </div>
    {visualization.type === 'progress' ? <ProgressChart data={data} /> : visualization.type === 'kpi' ? <KpiGrid data={data} /> : visualization.type === 'table' ? <DataTable data={data} columns={visualization.columns || []} /> : <BarChart data={data} metric={selectedMetric} unit={visualization.unit} />}
    {visualization.report && <div style={{ display:'flex', gap:7, marginTop:10, flexWrap:'wrap' }}><button type="button" onClick={exportExcel} style={exportButtonStyle}>↓ Exportar Excel</button><button type="button" onClick={printReport} style={exportButtonStyle}>⎙ Imprimir / PDF</button></div>}
  </section>
}

function escapeHtml(value) { return String(value ?? '—').replace(/[&<>"']/g, char => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[char])) }

function BarChart({ data, metric, unit }) {
  const values = data.map(item => Number(item[metric.key] || 0))
  const max = Math.max(...values.map(value => Math.abs(value)), 1)
  const formatter = useMemo(() => value => formatChartValue(value, unit), [unit])
  return <div style={{ display:'grid', gap:7, marginTop:10 }}>
    {data.map((item, index) => {
      const value = Number(item[metric.key] || 0)
      const width = Math.max(3, Math.round(Math.abs(value) / max * 100))
      const color = value < 0 ? C.red : C.accent
      return <div key={`${item.label}-${index}`} style={{ display:'grid', gridTemplateColumns:'minmax(90px, 1fr) minmax(90px, 2fr) auto', alignItems:'center', gap:8 }}>
        <div title={item.label} style={{ color:C.textSub, fontSize:10, overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>{item.label}</div>
        <div style={{ height:9, borderRadius:999, background:`${C.border}88`, overflow:'hidden' }}><div style={{ width:`${width}%`, height:'100%', borderRadius:999, background:color, transition:'width .25s ease' }} /></div>
        <div style={{ color:value < 0 ? C.red : C.text, fontSize:10, fontVariantNumeric:'tabular-nums', textAlign:'right', whiteSpace:'nowrap' }}>{formatter(value)}</div>
      </div>
    })}
  </div>
}

function ProgressChart({ data }) {
  return <div style={{ display:'grid', gap:8, marginTop:10 }}>{data.map((item, index) => {
    const progress = Math.max(0, Math.min(100, Number(item.value || 0)))
    return <div key={`${item.label}-${index}`}>
      <div style={{ display:'flex', justifyContent:'space-between', gap:8, color:C.textSub, fontSize:10 }}><span style={{ overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>{item.label}</span><strong style={{ color:C.text }}>{progress.toFixed(1)}%</strong></div>
      <div style={{ height:9, marginTop:4, borderRadius:999, background:`${C.border}88`, overflow:'hidden' }}><div style={{ width:`${progress}%`, height:'100%', borderRadius:999, background:C.accent, transition:'width .25s ease' }} /></div>
      <div style={{ marginTop:3, color:C.textDim, fontSize:9 }}>{formatChartValue(item.current, 'currency')} de {formatChartValue(item.target, 'currency')}</div>
    </div>
  })}</div>
}

function KpiGrid({ data }) {
  return <div style={{ display:'grid', gridTemplateColumns:'repeat(auto-fit, minmax(115px, 1fr))', gap:7, marginTop:10 }}>{data.map((item, index) => <div key={`${item.label}-${index}`} style={{ padding:'9px 10px', borderRadius:9, background:`${C.surface}aa`, border:`1px solid ${C.border}` }}><div style={{ color:C.textDim, fontSize:9, textTransform:'uppercase', letterSpacing:'.04em' }}>{item.label}</div><div style={{ color:C.text, fontWeight:800, fontSize:14, marginTop:4 }}>{formatChartValue(item.value, item.unit)}</div></div>)}</div>
}

function DataTable({ data, columns }) {
  if (!columns.length) return null
  return <div style={{ overflowX:'auto', marginTop:10 }}><table style={{ width:'100%', borderCollapse:'collapse', fontSize:10 }}><thead><tr>{columns.map(column => <th key={column.key} style={{ color:C.textDim, fontWeight:700, textAlign:'left', padding:'5px 6px', borderBottom:`1px solid ${C.border}`, whiteSpace:'nowrap' }}>{column.label}</th>)}</tr></thead><tbody>{data.map((item, index) => <tr key={`${item.label || item.action || index}-${index}`}>{columns.map(column => <td key={column.key} style={{ color:C.textSub, padding:'6px', borderBottom:`1px solid ${C.border}55`, verticalAlign:'top' }}>{formatTableValue(item[column.key], column.unit)}</td>)}</tr>)}</tbody></table></div>
}

function formatChartValue(value, unit) {
  const numeric = Number(value || 0)
  if (unit === 'percent') return `${numeric.toFixed(1)}%`
  return new Intl.NumberFormat('pt-BR', { style:'currency', currency:'BRL', maximumFractionDigits:0 }).format(numeric)
}

function formatTableValue(value, unit) {
  if (value == null || value === '') return '—'
  if (unit === 'currency') return formatChartValue(value, unit)
  return String(value)
}

const exportButtonStyle = { border:`1px solid ${C.borderBright}`, background:C.surface, color:C.textSub, borderRadius:8, padding:'6px 9px', fontSize:10, cursor:'pointer', fontWeight:700 }
