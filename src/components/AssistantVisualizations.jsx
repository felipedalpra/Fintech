import { useState } from 'react'
import { exportReportWorkbook } from '../lib/reportWorkbook.js'

export function AssistantVisualizations({ visualizations = [] }) {
  if (!Array.isArray(visualizations) || visualizations.length === 0) return null
  return <div className="iris-visuals">{visualizations.map((visualization, index) => <VisualizationCard key={`${visualization.title || visualization.type}-${index}`} visualization={visualization} />)}</div>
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
    popup.document.write(`<html><head><title>${escapeHtml(report.title)}</title><style>body{font:14px Arial;padding:28px;color:#04231A}table{border-collapse:collapse;width:100%;margin-top:18px}th,td{border:1px solid #d1d5db;padding:8px;text-align:left}th{background:#2563eb;color:white}</style></head><body><h1>${escapeHtml(report.title)}</h1><p>${escapeHtml(report.description || '')}</p><p>Período: ${escapeHtml(report.period?.label || '')}</p><table><thead><tr>${headers}</tr></thead><tbody>${rows}</tbody></table></body></html>`)
    popup.document.close(); popup.focus(); popup.print()
  }
  return <section className="iris-visual" aria-label={visualization.title || 'Visualização'}>
    <div className="iris-visual__head">
      <h3>{visualization.title || 'Visualização'}</h3>
      {metrics.length > 1 && <div className="iris-visual__metrics" role="group" aria-label="Métrica do gráfico">{metrics.map(metric => <button key={metric.key} type="button" aria-pressed={metric.key === metricKey} onClick={() => setMetricKey(metric.key)}>{metric.label}</button>)}</div>}
    </div>
    {visualization.type === 'progress' ? <ProgressChart data={data} /> : visualization.type === 'kpi' ? <KpiGrid data={data} /> : visualization.type === 'table' ? <DataTable data={data} columns={visualization.columns || []} /> : <BarChart data={data} metric={selectedMetric} unit={visualization.unit} />}
    {visualization.report && <div className="iris-visual__export"><button type="button" onClick={exportExcel}>Baixar em Excel</button><button type="button" onClick={printReport}>Imprimir ou salvar em PDF</button></div>}
  </section>
}

function escapeHtml(value) { return String(value ?? '—').replace(/[&<>"']/g, char => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[char])) }

function BarChart({ data, metric, unit }) {
  const max = Math.max(...data.map(item => Math.abs(Number(item[metric.key] || 0))), 1)
  return <div className="iris-bars">{data.map((item, index) => {
    const value = Number(item[metric.key] || 0)
    const width = value === 0 ? 0 : Math.max(2, Math.abs(value) / max * 100)
    return <div key={`${item.label}-${index}`} className={value < 0 ? 'is-negative' : undefined}>
      <div className="iris-bars__line"><span title={item.label}>{item.label}</span><strong>{formatChartValue(value, unit)}</strong></div>
      <div className="iris-bars__track"><i style={{ width:`${width}%` }} /></div>
    </div>
  })}</div>
}

function ProgressChart({ data }) {
  return <div className="iris-bars">{data.map((item, index) => {
    const progress = Math.max(0, Math.min(100, Number(item.value || 0)))
    return <div key={`${item.label}-${index}`}>
      <div className="iris-bars__line"><span title={item.label}>{item.label}</span><strong>{formatChartValue(progress, 'percent')}</strong></div>
      <div className="iris-bars__track"><i style={{ width:`${progress}%` }} /></div>
      <small>{formatChartValue(item.current, 'currency')} de {formatChartValue(item.target, 'currency')}</small>
    </div>
  })}</div>
}

function KpiGrid({ data }) {
  return <dl className="iris-kpis">{data.map((item, index) => <div key={`${item.label}-${index}`}><dt>{item.label}</dt><dd>{formatChartValue(item.value, item.unit)}</dd></div>)}</dl>
}

function DataTable({ data, columns }) {
  if (!columns.length) return null
  const align = column => column.unit === 'currency' ? 'is-number' : undefined
  return <div className="iris-table"><table>
    <thead><tr>{columns.map(column => <th key={column.key} className={align(column)}>{column.label}</th>)}</tr></thead>
    <tbody>{data.map((item, index) => <tr key={`${item.label || item.action || index}-${index}`}>{columns.map(column => <td key={column.key} className={align(column)}>{formatTableValue(item[column.key], column.unit)}</td>)}</tr>)}</tbody>
  </table></div>
}

function formatChartValue(value, unit) {
  const numeric = Number(value || 0)
  if (unit === 'percent') return `${numeric.toFixed(1).replace('.', ',')}%`
  // Valor pequeno (custo por contato) perde o sentido sem os centavos.
  const digits = Math.abs(numeric) < 100 && !Number.isInteger(numeric) ? 2 : 0
  return new Intl.NumberFormat('pt-BR', { style:'currency', currency:'BRL', minimumFractionDigits:digits, maximumFractionDigits:digits }).format(numeric)
}

function formatTableValue(value, unit) {
  if (value == null || value === '') return '—'
  if (unit === 'currency') return formatChartValue(value, unit)
  return String(value)
}
