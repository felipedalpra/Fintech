import { useState } from 'react'
import { C, base } from '../theme.js'
import { fmt, today, uid } from '../utils.js'
import { useMetrics } from '../useMetrics.js'
import { Card, Btn, FInput, Modal, ConfirmModal } from './UI.jsx'
import { FilterBar } from './FilterBar.jsx'
import { ListExportButton } from './ListExportButton.jsx'
import { findChartAccount, postingAccountOptions } from '../lib/chartOfAccounts.js'

const COLORS = ['#0EA5E9', '#3FB585', '#F97316', '#EC4899', '#A97BD0', '#B08A14', '#22C55E', '#D0683A']

export function Plans({ data, setData }) {
  const defaultRevenueAccount = findChartAccount(data?.chartAccounts || [], { systemKey:'revenue_surgery_default', direction:'receivable' })
  const empty = { name:'', procedureType:'surgery', price:0, durationHours:3, color:C.accent, desc:'', checklist:'', chartAccountId:defaultRevenueAccount?.id || '' }
  const [form, setForm] = useState(empty)
  const [editing, setEditing] = useState(null)
  const [showModal, setShowModal] = useState(false)
  const [confirmId, setConfirmId] = useState(null)
  const [search, setSearch] = useState('')
  const [sortBy, setSortBy] = useState('nome') // 'nome' | 'preco_maior' | 'preco_menor'
  const [typeFilter, setTypeFilter] = useState('all')
  const m = useMetrics(data)
  const procedureMap = new Map(m.byProcedure.map(item => [item.id, item]))
  const revenueAccounts = postingAccountOptions(data?.chartAccounts || [], 'receivable').filter(option => option.account.nature === 'revenue')

  const filtered = data.procedures
    .filter(p => p.name.toLowerCase().includes(search.toLowerCase()))
    .filter(p => typeFilter === 'all' || (p.procedureType || 'surgery') === typeFilter)
    .sort((a, b) => {
      if (sortBy === 'preco_maior') return (b.price || 0) - (a.price || 0)
      if (sortBy === 'preco_menor') return (a.price || 0) - (b.price || 0)
      return (a.name || '').localeCompare(b.name || '')
    })

  const exportExcel = async () => {
    const { exportProcedureList } = await import('../lib/attendanceListExport.js')
    exportProcedureList(filtered, { date:today(), stats:procedureMap, accounts:data.chartAccounts || [] })
  }

  const openAdd = () => {
    setForm({ ...empty, id:uid() })
    setEditing(null)
    setShowModal(true)
  }

  const openEdit = procedure => {
    setForm({
      ...procedure,
      checklist:Array.isArray(procedure.checklist) ? procedure.checklist.join('\n') : '',
    })
    setEditing(procedure.id)
    setShowModal(true)
  }

  const save = () => {
    if (!form.name) return
    const checklist = form.checklist ? form.checklist.split('\n').map(item => item.trim()).filter(Boolean) : []
    const nextRecord = { ...form, checklist }

    setData(current => ({
      ...current,
      procedures: editing
        ? current.procedures.map(item => item.id === editing ? { ...nextRecord, id:editing } : item)
        : [...current.procedures, { ...nextRecord, id:form.id || uid() }],
    }))
    setShowModal(false)
  }

  return (
    <div style={{ display:'flex', flexDirection:'column', gap:16 }}>
      <FilterBar
        search={search}
        onSearch={setSearch}
        searchPlaceholder="Buscar procedimento…"
        selects={[
          { label:'Ordenar', value:sortBy, onChange:setSortBy, options:[
            { v:'nome', l:'Nome (A→Z)' }, { v:'preco_maior', l:'Maior preço' }, { v:'preco_menor', l:'Menor preço' },
          ] },
        ]}
        count={filtered.length}
        countLabel="procedimento"
        onClear={() => { setSearch(''); setSortBy('nome'); setTypeFilter('all') }}
        right={<><ListExportButton onExport={exportExcel} disabled={filtered.length === 0} /><span data-tour="procedimentos"><Btn onClick={openAdd}>+ Novo Procedimento</Btn></span></>}
      />

      <div style={{ display:'flex', gap:8, flexWrap:'wrap', borderBottom:`1px solid ${C.border}`, paddingBottom:10 }}>
        {[['all','Todos'], ['surgery','Cirúrgicos'], ['procedure','Estéticos e ambulatoriais']].map(([value, label]) => (
          <button key={value} type="button" onClick={() => setTypeFilter(value)} style={{ border:`1px solid ${typeFilter === value ? C.accent : C.border}`, borderRadius:999, padding:'7px 12px', background:typeFilter === value ? `${C.accent}22` : 'transparent', color:typeFilter === value ? C.accentLight : C.textSub, cursor:'pointer', fontWeight:700, fontSize:12 }}>{label}</button>
        ))}
      </div>

      {data.procedures.length === 0 && (
        <Card>
          <p style={{ color:C.textDim, textAlign:'center', padding:'32px 0', fontSize:14 }}>
            Nenhum procedimento cadastrado. Clique em "+ Novo Procedimento".
          </p>
        </Card>
      )}

      {data.procedures.length > 0 && filtered.length === 0 && (
        <p style={{ color:C.textDim, fontSize:13, textAlign:'center', padding:'24px 0' }}>Nenhum procedimento encontrado para "{search}".</p>
      )}

      <div style={{ display:'grid', gridTemplateColumns:'repeat(auto-fill,minmax(220px,1fr))', gap:12 }}>
        {filtered.map(procedure => {
          const procedureStats = procedureMap.get(procedure.id)
          const count = procedureStats?.count || 0
          const revenue = procedureStats?.revenue || 0
          const revenueAccount = (data.chartAccounts || []).find(account => account.id === procedure.chartAccountId)

          return (
            <div key={procedure.id} style={{ borderRadius:16, border:`1px solid ${C.border}`, borderTop:`3px solid ${procedure.color}`, background:C.surface, padding:'14px 16px', display:'flex', flexDirection:'column', gap:8 }}>
              <div style={{ fontSize:13, fontWeight:800, color:procedure.color, lineHeight:1.3, wordBreak:'break-word' }}>{procedure.name}</div>
              <div style={{ display:'flex', gap:6 }}>
                <Btn variant="ghost" onClick={() => openEdit(procedure)} style={{ padding:'3px 8px', fontSize:11 }}>Editar</Btn>
                <Btn variant="danger" onClick={() => setConfirmId(procedure.id)} style={{ padding:'3px 8px', fontSize:11 }}>Excluir</Btn>
              </div>
              <div style={{ fontSize:22, fontWeight:800, color:C.text }}>{fmt(procedure.price)}</div>
              <div style={{ fontSize:11, color:C.textDim }}>{procedure.procedureType === 'procedure' ? 'Estético / ambulatorial' : 'Cirúrgico'} · {procedure.durationHours || 0}h estimadas</div>
              {revenueAccount && <div style={{ fontSize:11, color:C.textSub }}>{revenueAccount.code} · {revenueAccount.name}</div>}
              <div style={{ borderTop:`1px solid ${C.border}`, paddingTop:10, display:'flex', gap:20, marginTop:2 }}>
                <div>
                  <div style={{ fontSize:10, color:C.textDim, textTransform:'uppercase', letterSpacing:'0.08em', marginBottom:2 }}>Cirurgias</div>
                  <div style={{ fontSize:16, fontWeight:700, color:C.text }}>{count}</div>
                </div>
                <div>
                  <div style={{ fontSize:10, color:C.textDim, textTransform:'uppercase', letterSpacing:'0.08em', marginBottom:2 }}>Valor projetado</div>
                  <div style={{ fontSize:16, fontWeight:700, color:procedure.color }}>{fmt(revenue)}</div>
                </div>
              </div>
            </div>
          )
        })}
      </div>

      <Modal open={showModal} onClose={() => setShowModal(false)} title={editing ? 'Editar Procedimento' : 'Novo Procedimento'}>
        <div style={{ display:'flex', flexDirection:'column', gap:16 }}>
          <FInput label="Nome do procedimento" required value={form.name} onChange={value => setForm(current => ({ ...current, name:value }))} placeholder="Ex: Mamoplastia" />
          <FInput label="Tipo de procedimento" value={form.procedureType || 'surgery'} onChange={value => setForm(current => ({ ...current, procedureType:value }))} options={[{ v:'surgery', l:'Cirúrgico' }, { v:'procedure', l:'Estético / ambulatorial' }]} />
          <FInput label="Preço base (R$)" value={form.price} onChange={value => setForm(current => ({ ...current, price:value }))} type="number" placeholder="0" />
          <FInput label="Duração estimada (horas)" value={form.durationHours} onChange={value => setForm(current => ({ ...current, durationHours:value }))} type="number" placeholder="3" />
          <FInput label="Descrição" value={form.desc} onChange={value => setForm(current => ({ ...current, desc:value }))} placeholder="Indicação, pacote ou observações" />
          {revenueAccounts.length > 0 && <FInput label="Categoria de receita" value={form.chartAccountId || ''} onChange={value => setForm(current => ({ ...current, chartAccountId:value }))} options={[{ v:'', l:'Outras cirurgias (padrão)' }, ...revenueAccounts.map(option => ({ v:option.value, l:option.label }))]} />}
          <div>
            <label style={base.label}>Checklist / Itens inclusos</label>
            <textarea
              value={form.checklist}
              onChange={event => setForm(current => ({ ...current, checklist:event.target.value }))}
              placeholder={'Anestesia\nHospital\nRetornos'}
              rows={4}
              style={{ ...base.input, resize:'vertical', lineHeight:1.6 }}
            />
          </div>
          <div>
            <label style={base.label}>Cor do procedimento</label>
            <div style={{ display:'flex', gap:8, flexWrap:'wrap', alignItems:'center' }}>
              {COLORS.map(color => (
                <button
                  key={color}
                  onClick={() => setForm(current => ({ ...current, color }))}
                  style={{ width:32, height:32, borderRadius:8, background:color, border:form.color === color ? '3px solid #fff' : '3px solid transparent', cursor:'pointer' }}
                />
              ))}
              <input
                type="color"
                value={form.color}
                onChange={event => setForm(current => ({ ...current, color:event.target.value }))}
                style={{ width:32, height:32, borderRadius:8, border:'none', cursor:'pointer', padding:2, background:'transparent' }}
                title="Cor personalizada"
              />
            </div>
          </div>
          <div style={{ display:'flex', gap:10, justifyContent:'flex-end', marginTop:8 }}>
            <Btn variant="ghost" onClick={() => setShowModal(false)}>Cancelar</Btn>
            <Btn onClick={save} disabled={!form.name}>{editing ? 'Salvar' : 'Criar procedimento'}</Btn>
          </div>
        </div>
      </Modal>

      <ConfirmModal open={!!confirmId} onClose={() => setConfirmId(null)} onConfirm={() => setData(current => ({ ...current, procedures:current.procedures.filter(item => item.id !== confirmId) }))} />
    </div>
  )
}
