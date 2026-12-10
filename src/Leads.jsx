import { useRef, useState } from 'react'
import { api, useApi, useMeta, useAction, formData, fmt, fmtParts, go, download, downloadBlob, phone, toIso, CUR } from './api.js'
import { parseCsv, parseLeadText } from '../server/lib.js'
import { MLeadCard, MPipeline } from './Mobile.jsx'
import Icon, { Skeleton } from './Icon.jsx'
import * as XLSX from 'xlsx'

export const When = ({ d, className }) => {
  const [day, time] = fmtParts(d)
  return <td className={['when', className].filter(Boolean).join(' ')}><span>{day}</span><small>{time}</small></td>
}

export const Select = ({ name, options, value, onChange, blank = '', required, defaultValue, disabled, 'aria-label': ariaLabel }) => (
  <select name={name} value={value} onChange={onChange} required={required} defaultValue={defaultValue} disabled={disabled} aria-label={ariaLabel}>
    {blank !== null && <option value="">{blank || 'Select…'}</option>}
    {options.map(o => (Array.isArray(o) ? <option key={o[0]} value={o[0]}>{o[1]}</option> : <option key={o}>{o}</option>))}
  </select>
)
export const Status = ({ s }) => <span className={'status s-' + s.toLowerCase().replace(/\s/g, '-')}>{s}</span>

const FILTERS = [['', 'All'], ['overdue', 'Overdue follow-ups'], ['untouched', 'Untouched (stale)'], ['pending', 'Pending approval'], ['unassigned', 'Unassigned'], ['recycle', 'Recycle pool']]

export default function Leads({ query, pipeline }) {
  const m = useMeta()
  const params = new URLSearchParams(query)
  const [f, setF] = useState({ filter: params.get('filter') || '', q: params.get('q') || '', status: params.get('status') || '', project: '', source: '', agent_id: '', page: 0 })
  const [view, setView] = useState(() => { try { return params.get('view') || localStorage.leadsView || 'board' } catch { return 'board' } })
  const narrow = typeof matchMedia !== 'undefined' && matchMedia('(max-width: 900px)').matches // phone: list first
  const [mview, setMview] = useState('board')
  const [showF, setShowF] = useState(false)
  const board = pipeline || (!narrow && view === 'board')
  const pick = v => { setView(v); try { localStorage.leadsView = v } catch { /* private mode */ } }
  const qs = new URLSearchParams(Object.entries(board ? { ...f, status: '', page: '', size: 500 } : f).filter(([, v]) => v !== '')).toString()
  const [data, reload] = useApi('/leads?' + qs)
  const [adding, setAdding] = useState(params.has('new'))
  const set = k => e => setF({ ...f, [k]: e.target.value, page: 0 })
  const agents = m.users.filter(u => u.role === 'agent' && u.active).map(u => [u.id, u.name])
  const hasFilters = !!(f.q || f.filter || (!board && f.status) || f.source || f.project || f.agent_id)
  const clearFilters = () => setF({ filter: '', q: '', status: '', project: '', source: '', agent_id: '', page: 0 })

  const label = FILTERS.find(x => x[0] === f.filter)?.[1] || 'All'
  return (
    <section>
      <div className="m-only mpage">
        <div className="mhead">
          <div><h1>{pipeline ? 'Pipeline' : 'Leads'}</h1><small>{data ? `${data.total} ${pipeline ? 'leads · ' + (m.me.role === 'agent' ? 'mine' : 'team') : label === 'All' ? 'leads · newest first' : label.toLowerCase()}` : <span className="skel-line skel-inline" />}</small></div>
          {pipeline
            ? <div className="mtoggle"><button className={mview === 'list' ? 'on' : ''} onClick={() => setMview('list')} aria-label="List"><Icon name="list" size={18} /></button><button className={mview === 'board' ? 'on' : ''} onClick={() => setMview('board')} aria-label="Board"><Icon name="columns" size={18} /></button></div>
            : <button className="mround" onClick={() => setAdding(!adding)} aria-label="New lead"><Icon name="plus" size={22} /></button>}
        </div>
        <div className="msearch">
          <label><Icon name="search" size={18} /><input placeholder="Name, phone or project" value={f.q} onChange={set('q')} /></label>
          <button className={'msq big' + (showF ? ' on' : '')} onClick={() => setShowF(!showF)} aria-label="Filters"><Icon name="settings" size={18} /></button>
        </div>
        {showF && <div className="mcard mfilters">
          {!board && <Select value={f.status} onChange={set('status')} options={m.settings.statuses} blank="Any status" />}
          <Select value={f.source} onChange={set('source')} options={m.settings.sources} blank="Any source" />
          {m.settings.projects.length > 0 && <Select value={f.project} onChange={set('project')} options={m.settings.projects} blank="Any project" />}
          {m.me.role !== 'agent' && <Select value={f.agent_id} onChange={set('agent_id')} options={agents} blank="Any agent" />}
          {hasFilters && <button type="button" className="ghost" onClick={clearFilters}>Reset filters</button>}
        </div>}
        {adding && narrow && <NewLead onDone={() => { setAdding(false); reload() }} />}
        {pipeline ? (mview === 'list' ? <MPipeline data={data} /> : <Board data={data} reload={reload} />) : <>
          <div className="chips">{FILTERS.map(([k, l]) => <button key={k} className={f.filter === k ? 'on' : ''} onClick={() => setF({ ...f, filter: k, page: 0 })}>{l}{f.filter === k && data ? ' ' + data.total : ''}</button>)}</div>
          <div className="row between mgroup"><b>{f.filter ? label : 'Newest first'}</b><span className="muted">{data?.rows.length || 0} shown</span></div>
          <div className="mlist">{data?.rows.map(l => <MLeadCard key={l.id} l={l} />)}</div>
          {!data && [0, 1, 2, 3].map(i => <Skeleton key={i} className="mcard" rows={2} />)}
          {data?.rows.length === 0 && <p className="muted">No leads match.</p>}
          {!board && data?.total > 50 && <div className="row between mgroup">
            <button className="ghost" disabled={!f.page} onClick={() => setF({ ...f, page: f.page - 1 })}>← Prev</button>
            <span className="muted">Page {f.page + 1} of {Math.ceil(data.total / 50)}</span>
            <button className="ghost" disabled={(f.page + 1) * 50 >= data.total} onClick={() => setF({ ...f, page: f.page + 1 })}>Next →</button>
          </div>}
        </>}
      </div>
      <div className="d-only">
      <div className="row between">
        <h2>{pipeline ? 'Pipeline' : 'All leads'} {data && <span className="count">{data.total}</span>}</h2>
        <div className="row">
          {!pipeline && <div className="seg small">{[['board', 'Board'], ['table', 'Table']].map(([k, l]) => <button key={k} className={view === k ? 'on' : ''} onClick={() => pick(k)}>{l}</button>)}</div>}
          {m.can('import') && <button className="ghost" onClick={() => go('/import')}>Import leads</button>}
          {m.can('export') && <><button className="ghost" onClick={() => download('/leads/export?' + qs, 'leads.csv')}>Export CSV</button><button className="ghost" onClick={() => downloadBlob('/leads/export.xlsx?' + qs, 'leads.xlsx')}>Export XLSX</button></>}
          {!m.can('export') && m.can('request_export') && <RequestExport query={Object.fromEntries(new URLSearchParams(qs))} />}
          <button className={adding ? 'ghost' : ''} onClick={() => setAdding(!adding)}>{adding ? 'Close form' : '+ New lead'}</button>
        </div>
      </div>
      {(m.can('export') || m.can('request_export')) && <ExportRequests />}
      {adding && !narrow && <NewLead onDone={() => { setAdding(false); reload() }} />}
      <div className="filters">
        <input placeholder="Search name, phone, email, project…" value={f.q} onChange={set('q')} />
        <Select value={f.filter} onChange={set('filter')} options={FILTERS} blank={null} />
        {!board && <Select value={f.status} onChange={set('status')} options={m.settings.statuses} blank="Any status" />}
        <Select value={f.source} onChange={set('source')} options={m.settings.sources} blank="Any source" />
        {m.settings.projects.length > 0 && <Select value={f.project} onChange={set('project')} options={m.settings.projects} blank="Any project" />}
        {m.me.role !== 'agent' && <Select value={f.agent_id} onChange={set('agent_id')} options={agents} blank="Any agent" />}
        {hasFilters && <button type="button" className="ghost" onClick={clearFilters} title="Clear all filters">✕ Reset filters</button>}
      </div>
      {board ? <Board data={data} reload={reload} /> : <>
      <div className="card scroll">
        <table>
          <thead><tr><th>Name</th><th>Phone</th><th>Source</th><th>Project</th><th>Status</th><th>Score</th><th>Owner / assign</th><th>Next follow-up</th><th>Created</th></tr></thead>
          <tbody>
            {data?.rows.map(l => (
              <tr key={l.id} onClick={() => go('/leads/' + l.id)} className="link">
                <td><div className="who"><span className="avatar sm">{l.name.split(' ').map(w => w[0]).join('').slice(0, 2)}</span><div><b>{l.name}</b><small className="muted">{l.city || '—'}</small></div></div></td>
                <td className="nowrap">{phone(l.phone)}</td>
                <td>{l.source}{l.campaign && <small><br />{l.campaign}</small>}</td>
                <td>{l.project || '—'}</td>
                <td><Status s={l.status} />{l.pending_status && <small className="warn"> → {l.pending_status}?</small>}</td>
                <td>{l.score}</td>
                <td onClick={e => e.stopPropagation()}>{m.can('reassign') ? <AssignLeadCell lead={l} reload={reload} /> : l.agent_name || <span className="warn">Unassigned</span>}</td>
                <When d={l.next_action_at} className={l.next_action_at && l.next_action_at < new Date().toISOString() ? 'warn' : ''} />
                <When d={l.created_at} />
              </tr>
            ))}
            {data?.rows.length === 0 && <tr><td colSpan="9" className="muted">No leads match.</td></tr>}
          </tbody>
        </table>
      </div>
      {data?.total > 50 && (
        <div className="row">
          <button className="ghost" disabled={!f.page} onClick={() => setF({ ...f, page: f.page - 1 })}>← Prev</button>
          <span className="muted">Page {f.page + 1} of {Math.ceil(data.total / 50)}</span>
          <button className="ghost" disabled={(f.page + 1) * 50 >= data.total} onClick={() => setF({ ...f, page: f.page + 1 })}>Next →</button>
        </div>
      )}
      </>}
      </div>
    </section>
  )
}

function AssignLeadCell({ lead, reload }) {
  const m = useMeta()
  const { run, error, busy } = useAction()
  const users = m.users.filter(u => u.active && ['agent', 'team_lead'].includes(u.role)
    && (m.me.role !== 'team_lead' || u.team_id === m.me.team_id)
    && (m.me.role !== 'branch_manager' || u.branch_id === m.me.branch_id))
  const assign = e => {
    const agentId = e.target.value
    if (!agentId) return
    run(async () => {
      await api(`/leads/${lead.id}/assign`, { body: { agent_id: agentId, reason: 'Assigned by admin from the leads list' } })
      reload()
    })
  }
  return <span className="lead-assign-cell">
    <Select value={String(lead.agent_id || '')} onChange={assign} options={users.map(u => [u.id, u.name])} blank="Assign lead…" disabled={busy} aria-label={`Assign ${lead.name}`} />
    {error && <small className="error">{error}</small>}
  </span>
}

const VISIT = 'Visit Scheduled'

// Pipeline board: a column per status; dropping a card changes the status through the same rules as the lead page
function Board({ data, reload }) {
  const m = useMeta()
  const s = m.settings
  const { run, error, busy, setError } = useAction()
  const [over, setOver] = useState(null)
  const [ask, setAsk] = useState(null) // { lead, status } waiting for a reason (Lost/Junk)
  const [msg, setMsg] = useState('')
  const dlg = useRef()
  const cols = useRef()
  if (!data) return <Skeleton />
  const move = (lead, status, extra = {}) => run(async () => {
    const r = await api(`/leads/${lead.id}/status`, { body: { status, ...extra } })
    setMsg(r.pending ? `Sent ${lead.name} → ${status} to your team lead for approval.` : '')
    setAsk(null); dlg.current?.close(); reload()
  })
  const drop = status => e => { e.preventDefault(); land(+e.dataTransfer.getData('text/plain'), status) }
  const land = (id, status) => {
    setOver(null); setError(''); setMsg('')
    const lead = data.rows.find(l => l.id === id)
    if (!lead || lead.status === status) return
    if (s.approval_statuses.includes(status) || status === VISIT) { setAsk({ lead, status }); dlg.current.showModal() } else move(lead, status)
  }
  // Visit Scheduled needs the visit itself: saving it books it on the Visits page and moves the lead
  const scheduleVisit = (lead, b) => run(async () => {
    await api(`/leads/${lead.id}/visits`, { body: { site: b.site, scheduled_at: toIso(b.scheduled_at), transport: !!b.transport } })
    // the server only moves leads forward; a lead dragged back from a later stage is moved here
    if (s.statuses.indexOf(lead.status) >= s.statuses.indexOf(VISIT)) await api(`/leads/${lead.id}/status`, { body: { status: VISIT } })
    setMsg(`Visit booked for ${lead.name}. It's on the Visits page.`)
    setAsk(null); dlg.current?.close(); reload()
  })
  // phones have no HTML drag and drop: hold a card, then drag it; near the screen edge the board scrolls
  const touchDrag = id => e => {
    if (e.touches.length > 1) return
    const card = e.currentTarget, box = cols.current, sx = e.touches[0].clientX, sy = e.touches[0].clientY
    let x = sx, y = sy, ghost, raf, st = null
    const hit = () => { st = document.elementFromPoint(x, y)?.closest('.board-col')?.dataset.status || null; setOver(st) }
    const noMenu = ev => ev.preventDefault()
    const end = () => {
      clearTimeout(timer); cancelAnimationFrame(raf); ghost?.remove(); box.classList.remove('dragging'); setOver(null)
      document.removeEventListener('touchmove', move); document.removeEventListener('touchend', up)
      document.removeEventListener('touchcancel', end); document.removeEventListener('contextmenu', noMenu)
    }
    const move = ev => {
      x = ev.touches[0].clientX; y = ev.touches[0].clientY
      if (!ghost) { if (Math.hypot(x - sx, y - sy) > 10) end(); return } // moved before the hold: it's a scroll
      ev.preventDefault()
      ghost.style.transform = `translate(${x - sx}px, ${y - sy}px) rotate(2deg)`
      hit()
    }
    const up = ev => { if (ghost) { ev.preventDefault(); if (st) land(id, st) } end() } // preventDefault: no click, so no navigation
    const start = () => {
      const r = card.getBoundingClientRect()
      ghost = card.cloneNode(true); ghost.classList.add('board-ghost')
      Object.assign(ghost.style, { left: r.left + 'px', top: r.top + 'px', width: r.width + 'px' })
      document.body.append(ghost); box.classList.add('dragging'); navigator.vibrate?.(15)
      document.addEventListener('contextmenu', noMenu)
      const edge = () => { if (x < 40) box.scrollLeft -= 10; else if (x > innerWidth - 40) box.scrollLeft += 10; hit(); raf = requestAnimationFrame(edge) }
      edge()
    }
    const timer = setTimeout(start, 300)
    document.addEventListener('touchmove', move, { passive: false })
    document.addEventListener('touchend', up); document.addEventListener('touchcancel', end)
  }
  const now = new Date().toISOString()
  const minDate = new Date(Date.now() - new Date().getTimezoneOffset() * 6e4).toISOString().slice(0, 16)
  return (
    <>
      {error && <p className="error">{error}</p>}
      {msg && <p className="ok">{msg}</p>}
      {data.total > data.rows.length && <p className="muted">Showing the newest {data.rows.length} of {data.total} leads. Use the filters to narrow it down.</p>}
      <div ref={cols} className={'board-cols' + (busy ? ' busy' : '')}>
        {s.statuses.map(st => {
          const list = data.rows.filter(l => l.status === st)
          return (
            <div key={st} data-status={st} className={'board-col' + (over === st ? ' over' : '')}
              onDragOver={e => { e.preventDefault(); setOver(st) }} onDragLeave={() => setOver(o => (o === st ? null : o))} onDrop={drop(st)}>
              <div className="row between board-col-header"><Status s={st} /><b className="count dark">{list.length}</b></div>
              {list.length === 0 ? (
                <div className="board-empty-hint">Drop leads here</div>
              ) : (
                list.map(l => (
                  <a key={l.id} href={'#/leads/' + l.id} className="board-card" draggable onDragStart={e => e.dataTransfer.setData('text/plain', l.id)} onTouchStart={touchDrag(l.id)}>
                    <div className="row between">
                      <b>{l.name}</b>
                      {l.score != null && <span className="board-score" title={`Score: ${l.score}`}>⚡{l.score}</span>}
                    </div>
                    {l.phone && <small className="board-phone">{phone(l.phone)}</small>}
                    <small className="muted">{l.project ? <b>{l.project}</b> : 'No project'} · {l.source}{l.city ? ` (${l.city})` : ''}</small>
                    <small>{l.agent_name ? <span className="board-agent">👤 {l.agent_name}</span> : <span className="warn">⚠️ Unassigned</span>}</small>
                    {l.next_action_at && <small className={'board-due ' + (l.next_action_at < now ? 'warn' : 'muted')}>📅 Follow up {fmt(l.next_action_at)}</small>}
                    {l.pending_status && <small className="warn">⏳ Awaiting approval → {l.pending_status}</small>}
                  </a>
                ))
              )}
            </div>
          )
        })}
      </div>
      <dialog ref={dlg} className="modal" onClose={() => setAsk(null)}>
        {ask?.status === VISIT && (
          <form className="grid" onSubmit={e => scheduleVisit(ask.lead, formData(e))}>
            <h3 className="wide">Schedule a site visit for {ask.lead.name}</h3>
            {s.sites.length ? (
              <>
                <label>Site *<Select name="site" options={s.sites.map(x => x.name)} required /></label>
                <label>Date and time *<input name="scheduled_at" type="datetime-local" min={minDate} required autoFocus /></label>
                <label className="check wide"><input name="transport" type="checkbox" /> Transport arranged</label>
              </>
            ) : <p className="warn wide">No visit sites set up yet. Add one under <a href="#/settings?tab=visits">Settings › Site visits</a> first.</p>}
            {error && <p className="error wide">{error}</p>}
            <div className="wide row">
              <button disabled={busy || !s.sites.length}>Schedule visit</button>
              <button type="button" className="ghost" onClick={() => dlg.current.close()}>Cancel</button>
            </div>
          </form>
        )}
        {ask && ask.status !== VISIT && (
          <form className="grid" onSubmit={e => { const b = formData(e); move(ask.lead, ask.status, b) }}>
            <h3 className="wide">Mark {ask.lead.name} as {ask.status}</h3>
            <label>Reason *<Select name="reason" options={s.lost_reasons} required /></label>
            <label className="wide">Note *<textarea name="note" rows="2" required /></label>
            {!m.can('approve_lost') && <p className="muted wide">Needs approval from your team lead.</p>}
            {error && <p className="error wide">{error}</p>}
            <div className="wide row">
              <button disabled={busy}>{m.can('approve_lost') ? 'Update' : 'Request'}</button>
              <button type="button" className="ghost" onClick={() => dlg.current.close()}>Cancel</button>
            </div>
          </form>
        )}
      </dialog>
    </>
  )
}

function RequestExport({ query }) {
  const { run, error } = useAction()
  const [sent, setSent] = useState(false)
  const ask = () => {
    const reason = prompt('Exports need approval from the sales head. Why do you need this export (current filters)?')
    if (reason?.trim()) run(async () => { await api('/exports', { body: { reason, query } }); setSent(true) })
  }
  return <>{sent ? <span className="ok">Requested. You'll be notified.</span> : <button className="ghost" onClick={ask}>Request export</button>}{error && <span className="error">{error}</span>}</>
}

// Approvers see pending requests; requesters see theirs and download once approved
function ExportRequests() {
  const m = useMeta()
  const [rows, reload] = useApi('/exports')
  const { run, error } = useAction()
  const decide = (r, approve) => run(async () => { await api(`/exports/${r.id}/decide`, { body: { approve } }); reload() })
  const get = r => run(async () => { await download(`/exports/${r.id}/download`, `leads-${r.id}.csv`); reload() })
  const shown = rows?.filter(r => r.status === 'pending' || (r.user_id === m.me.id && r.status === 'approved')) || []
  if (!shown.length) return null
  const filters = q => Object.entries(q).map(([k, v]) => `${k}: ${v}`).join(', ') || 'all leads in scope'
  return (
    <div className="card">
      <h3>Export requests</h3>
      {shown.map(r => (
        <div key={r.id} className="row between line-item">
          <span><b>{r.user_name}</b> · {r.reason} <small className="muted">({filters(r.query)}) · {fmt(r.created_at)}</small></span>
          <span className="row">
            {r.status === 'pending' && m.can('export') && <><button onClick={() => decide(r, true)}>Approve</button><button className="ghost" onClick={() => decide(r, false)}>Reject</button></>}
            {r.status === 'pending' && !m.can('export') && <span className="muted">Waiting for approval</span>}
            {r.status === 'approved' && <button onClick={() => get(r)}>Download (once)</button>}
          </span>
        </div>
      ))}
      {error && <p className="error">{error}</p>}
    </div>
  )
}

export function LeadFields({ lead = {} }) {
  const { settings: s, dealers } = useMeta()
  const custom = lead.custom ? JSON.parse(lead.custom) : {}
  return (
    <>
      <label>City<input name="city" defaultValue={lead.city} /></label>
      <label>Lead type<Select name="lead_type" options={s.lead_types} defaultValue={lead.lead_type || 'buyer'} blank={null} /></label>
      <label>Interest<Select name="interest" options={[['own', 'Own project'], ['third_party', 'Third party'], ['both', 'Both']]} defaultValue={lead.interest} /></label>
      <label>Property type<Select name="property_type" options={s.property_types} defaultValue={lead.property_type} /></label>
      <label>Project / society<input name="project" list="project-list" defaultValue={lead.project} /></label>
      <datalist id="project-list">{s.projects.map(p => <option key={p} value={p} />)}</datalist>
      <label>Preferred locations<input name="locations" defaultValue={lead.locations} /></label>
      <label>Budget min ({CUR})<input name="budget_min" type="number" min="0" defaultValue={lead.budget_min} /></label>
      <label>Budget max ({CUR})<input name="budget_max" type="number" min="0" defaultValue={lead.budget_max} /></label>
      <label>Payment<Select name="payment_pref" options={['cash', 'installment']} defaultValue={lead.payment_pref} /></label>
      {dealers.length > 0 && <label>Dealer<Select name="dealer_id" options={dealers.filter(d => d.active || d.id === lead.dealer_id).map(d => [d.id, d.name + (d.company ? ` · ${d.company}` : '')])} defaultValue={lead.dealer_id ?? ''} blank="No dealer (direct)" /></label>}
      <label>Tags<input name="tags" defaultValue={lead.tags} placeholder="comma separated" /></label>
      {s.custom_fields.map(c => <label key={c.key}>{c.label}<input name={'custom.' + c.key} defaultValue={custom[c.key]} /></label>)}
      <label className="wide">Remarks<textarea name="remarks" defaultValue={lead.remarks} rows="2" /></label>
    </>
  )
}
// "custom.x" form keys -> { custom: { x } }
export const packCustom = body => {
  const custom = {}
  for (const k of Object.keys(body)) if (k.startsWith('custom.')) { custom[k.slice(7)] = body[k]; delete body[k] }
  return Object.keys(custom).length ? { ...body, custom } : body
}

function NewLead({ onDone }) {
  const m = useMeta()
  const { run, error, busy } = useAction()
  const [dup, setDup] = useState()
  const [paste, setPaste] = useState('')
  const [filled, setFilled] = useState()
  const form = useRef()
  // Smart paste: fill the empty fields from a forwarded WhatsApp message or portal enquiry; the agent checks them before saving
  const fill = () => {
    const f = parseLeadText(paste, { projects: m.settings.projects, propertyTypes: m.settings.property_types })
    if (!f.source && m.settings.sources.includes('WhatsApp') && /\d{1,2}:\d{2}|whatsapp/i.test(paste)) f.source = 'WhatsApp'
    const done = Object.entries(f).filter(([k, v]) => {
      const el = form.current.elements[k]
      if (!el || v == null || v === '') return false
      el.value = v
      return el.value === String(v)
    }).map(([k]) => k)
    setFilled(done)
  }
  const submit = e => {
    const body = packCustom(formData(e))
    run(async () => {
      const r = await api('/leads', { body })
      if (r.duplicate) setDup(r.lead_id)
      else go('/leads/' + r.lead_id)
    })
  }
  return (
    <form className="card grid" onSubmit={submit} ref={form}>
      <div className="wide smart-paste">
        <label>Smart paste<textarea rows="3" value={paste} onChange={e => setPaste(e.target.value)} placeholder="Paste a WhatsApp message or portal enquiry: name, number, budget, area and property type are filled in for you" /></label>
        <button type="button" className="ghost" disabled={!paste.trim()} onClick={fill}>Fill form</button>
        {filled && <span className="muted">{filled.length ? `Filled ${filled.length} field${filled.length === 1 ? '' : 's'}. Check them before saving.` : 'Nothing recognised. Fill the form by hand.'}</span>}
      </div>
      <label>Name *<input name="name" required /></label>
      <label>Phone *<input name="phone" required placeholder="03xx xxxxxxx" /></label>
      <label>Email<input name="email" type="email" /></label>
      <label>Source *<Select name="source" options={m.settings.sources} required /></label>
      <label>Campaign / referrer<input name="campaign" /></label>
      {m.me.role !== 'agent' && (
        <label>Assign to<Select name="agent_id" options={m.users.filter(u => u.role === 'agent' && u.active).map(u => [u.id, u.name])} blank="Auto (rules)" /></label>
      )}
      <LeadFields />
      {error && <p className="error wide">{error}</p>}
      {dup && <p className="warn wide">This contact already has an open lead. The inquiry was added to <a href={'#/leads/' + dup} onClick={onDone}>lead #{dup}</a> and its owner was notified.</p>}
      <div className="wide"><button disabled={busy}>Create lead</button></div>
    </form>
  )
}

const IMPORT_FIELDS = ['name', 'phone', 'email', 'source', 'campaign', 'city', 'project', 'lead_type', 'property_type', 'budget_min', 'budget_max', 'remarks', 'created_at']
const IMPORT_ALIASES = {
  name: ['name', 'full name', 'lead name', 'customer name', 'client name'],
  phone: ['phone', 'phone number', 'mobile', 'mobile number', 'contact', 'contact number', 'whatsapp'],
  email: ['email', 'email address', 'e-mail'],
  source: ['source', 'lead source', 'channel'],
  campaign: ['campaign', 'campaign name'],
  city: ['city', 'location'],
  project: ['project', 'project name', 'society', 'society name'],
  lead_type: ['lead type', 'type'],
  property_type: ['property type', 'property'],
  budget_min: ['budget min', 'minimum budget', 'min budget', 'budget minimum'],
  budget_max: ['budget max', 'maximum budget', 'max budget', 'budget maximum', 'budget'],
  remarks: ['remarks', 'notes', 'comments', 'message'],
  created_at: ['created at', 'created date', 'date created', 'created_at'],
}
const importHeader = value => String(value ?? '').replace(/^\uFEFF/, '').trim().toLowerCase().replace(/[._-]+/g, ' ').replace(/\s+/g, ' ')
const importColumn = (header, field) => {
  const normalized = importHeader(header)
  const aliases = IMPORT_ALIASES[field] || [field]
  return aliases.findIndex(alias => importHeader(alias) === normalized) >= 0
}

export function Import() {
  const { settings: s } = useMeta()
  const [csv, setCsv] = useState()
  const [map, setMap] = useState({})
  const [defaultSource, setDefaultSource] = useState('Other')
  const [report, setReport] = useState()
  const { run, error, busy, setError } = useAction()

  const load = async e => {
    const file = e.target.files[0]
    if (!file) return
    setError('')
    try {
      let rows
      if (/\.xlsx?$/i.test(file.name)) {
        const workbook = XLSX.read(await file.arrayBuffer(), { type: 'array' })
        const first = workbook.SheetNames[0]
        if (!first) throw new Error('The Excel file has no worksheets')
        rows = XLSX.utils.sheet_to_json(workbook.Sheets[first], { header: 1, defval: '' })
      } else rows = parseCsv(await file.text())
      rows = rows.filter(row => row.some(value => String(value ?? '').trim()))
      if (rows.length && rows[0].length === 1 && /^Exported by /i.test(String(rows[0][0]).trim())) rows = rows.slice(1)
      if (!rows.length || !rows[0].some(value => String(value ?? '').trim())) throw new Error('The file is empty')
      if (!rows[0].some(value => importHeader(value) === 'name') && !rows[0].some(value => importColumn(value, 'name'))) throw new Error('The first row must contain column headers, including Name')
      setCsv(rows); setReport()
      setMap(Object.fromEntries(IMPORT_FIELDS.map(f => [f, rows[0].findIndex(h => importColumn(h, f))]).filter(([, i]) => i >= 0)))
    } catch (err) {
      setCsv(undefined); setReport(); setError(`Could not read ${file.name}: ${err.message}`)
    }
  }
  const rows = () => csv.slice(1).map(r => {
    const o = Object.fromEntries(Object.entries(map).filter(([, i]) => i >= 0).map(([f, i]) => [f, String(r[i] ?? '').trim()]))
    return { ...o, source: o.source || defaultSource }
  })
  const send = commit => run(async () => setReport({ ...(await api('/leads/import', { body: { rows: rows(), commit } })), commit }))
  const count = st => report.report.filter(r => r.status === st).length

  return (
    <section>
      <h2>Import leads</h2>
      <div className="card">
        <p className="muted">Upload a CSV or Excel file. The first row must be headers. Phones are normalized; existing contacts are reported as duplicates and attached as repeat inquiries, not created again.</p>
        <input type="file" accept=".csv,.xlsx,.xls,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel" onChange={load} />
      </div>
      {csv && (
        <div className="card grid">
          {IMPORT_FIELDS.map(f => (
            <label key={f}>{f}{['name', 'phone'].includes(f) && <span className="muted"> *</span>}
              <Select value={map[f] ?? ''} onChange={e => setMap({ ...map, [f]: e.target.value === '' ? -1 : +e.target.value })} options={csv[0].map((h, i) => [i, h])} blank="— skip —" />
            </label>
          ))}
          <label>Source if blank<Select value={defaultSource} onChange={e => setDefaultSource(e.target.value)} options={s.sources} blank={null} /></label>
          <div className="wide row">
            <span className="muted">{csv.length - 1} rows · Name and phone are required; duplicate contacts are safely reported.</span>
            <button className="ghost" disabled={busy} onClick={() => send(false)}>Check (dry run)</button>
            <button disabled={busy || !report || report.commit} onClick={() => send(true)}>Import</button>
          </div>
          {error && <p className="error wide">{error}</p>}
        </div>
      )}
      {report && (
        <div className="card">
          <p><b>{report.commit ? 'Imported' : 'Dry run'}:</b> {count('ok')} new · {count('duplicate')} duplicates · {count('error')} errors</p>
          <table><tbody>
            {report.report.filter(r => r.status !== 'ok').map(r => <tr key={r.row}><td>Row {r.row + 1}</td><td className={r.status === 'error' ? 'error' : 'warn'}>{r.status}</td><td>{r.message}</td></tr>)}
          </tbody></table>
        </div>
      )}
    </section>
  )
}
