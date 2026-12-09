// Trackable property links (send to a lead, public page, "viewing now") and the incoming-call card.
import { useEffect, useRef, useState } from 'react'
import { api, useApi, useAction, fmt, pkr, phone, CUR , setCurrency } from './api.js'

const ago = d => {
  if (!d) return 'never'
  const m = Math.round((Date.now() - new Date(d)) / 6e4)
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : fmt(d)
}
const mins = s => (s >= 60 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${s}s`)
const Live = () => <span className="live-badge">● Viewing now</span>
const usePoll = (load, ms) => useEffect(() => { const t = setInterval(load, ms); return () => clearInterval(t) }, [load, ms])

// ---- lead page: send a property, see who opened what ----
export const openSendProperty = () => dispatchEvent(new Event('send-property'))

export function SendProperty({ lead }) {
  const [list, reload] = useApi(`/leads/${lead.id}/shares`)
  usePoll(reload, 15e3)
  const [open, setOpen] = useState(false)
  useEffect(() => { const f = () => setOpen(true); addEventListener('send-property', f); return () => removeEventListener('send-property', f) }, [])
  return (
    <div className="card" id="send-property">
      <div className="row between"><h3 style={{ margin: 0 }}>Properties sent</h3><button type="button" onClick={() => setOpen(true)}>Send property</button></div>
      {list?.length > 0 ? (
        <ul className="shares">
          {list.map(s => (
            <li key={s.id}>
              <b>{s.title}</b> {s.live && <Live />}
              <small className="muted">{s.opens ? `Opened ${s.opens}× · last ${ago(s.last_open_at)} · ${mins(s.seconds)} on page` : `Sent ${ago(s.created_at)} · not opened yet`}</small>
            </li>
          ))}
        </ul>
      ) : <p className="muted" style={{ margin: '10px 0 0' }}><small>Send a listing or project unit with its photos, brochure and floor plans. You'll see when {lead.name} opens it.</small></p>}
      {open && <SendDialog lead={lead} onClose={() => setOpen(false)} onSent={reload} />}
    </div>
  )
}

const factsOf = p => [p.size && `${p.size} ${p.uom || ''}`.trim(), p.bedrooms && `${p.bedrooms} bed`, p.property_type, p.purpose && `For ${p.purpose.toLowerCase()}`].filter(Boolean)
const KIND_LABEL = { project: 'Project', unit: 'Project unit', listing: 'Listing' }
const Tick = ({ on, set, children }) => <label className={'tick' + (on ? ' on' : '')}><input type="checkbox" checked={on} onChange={e => set(e.target.checked)} />{children}</label>
// the same cut the server makes (applyInclude), so the preview shows exactly what the lead will see
const previewOf = (d, inc) => ({
  ...d, photos: inc.photos ? d.photos : [], description: inc.description ? d.description : null, price: inc.prices ? d.price : null,
  units: inc.units ? (inc.prices ? d.units : d.units?.map(({ price, ...u }) => u)) : [], materials: d.materials.filter(m => inc.materials.includes(m.id)),
})
// The property as the lead sees it: used for the send preview and the public page
function PropertyView({ d, h = 'h2' }) {
  const H = h
  return (
    <>
      {d.photos.length > 0 && <div className="share-photos">{d.photos.map((p, i) => <img key={i} src={p} alt={`${d.title} photo ${i + 1}`} loading={i ? 'lazy' : 'eager'} />)}</div>}
      <H className="pv-title">{d.title}</H>
      {d.price ? <p className="share-price">{d.price_from ? 'From ' : ''}{CUR} {pkr(d.price)}</p> : null}
      {d.location && <p className="muted" style={{ margin: 0 }}>{d.location}</p>}
      {factsOf(d).length > 0 && <ul className="share-facts">{factsOf(d).map(f => <li key={f}>{f}</li>)}</ul>}
      {d.features.length > 0 && <ul className="share-features">{d.features.map(f => <li key={f}>{f}</li>)}</ul>}
      {d.description && <p className="pv-desc">{d.description}</p>}
      {d.units?.length > 0 && (
        <div className="pv-units">
          <h3>Available units <span className="count">{d.units.length}</span></h3>
          <table>
            <thead><tr><th>Unit</th><th>Size</th>{d.units.some(u => u.price) && <th>Price</th>}</tr></thead>
            <tbody>{d.units.map((u, i) => <tr key={i}><td>{u.label}{u.facing && <small className="muted"> · {u.facing}</small>}</td><td>{[u.size, u.uom, u.type].filter(Boolean).join(' ')}</td>{d.units.some(x => x.price) && <td className="nowrap">{u.price ? `${CUR} ` + pkr(u.price) : '—'}</td>}</tr>)}</tbody>
          </table>
        </div>
      )}
      {d.materials?.length > 0 && <><h3>Brochure & plans</h3><ul className="materials">{d.materials.map((m, i) => <li key={i}><a href={m.url} target="_blank" rel="noreferrer">{MATERIAL_ICON[m.kind] || '📄'} {m.name}</a></li>)}</ul></>}
    </>
  )
}
const MATERIAL_ICON = { brochure: '📘', floor_plan: '📐', video: '🎬', other: '📄' }

function SendDialog({ lead, onClose, onSent }) {
  const dlg = useRef()
  useEffect(() => { dlg.current?.showModal() }, [])
  const [q, setQ] = useState('')
  const [items] = useApi('/shareables?q=' + encodeURIComponent(q))
  const [pick, setPick] = useState(null) // [kind, id]
  const [detail] = useApi(pick ? `/shareables/${pick[0]}/${pick[1]}` : null)
  const [sent, setSent] = useState(null)
  const { run, error, busy } = useAction()
  const masked = lead.phone?.includes('*')
  const create = () => run(async () => { setSent(await api(`/leads/${lead.id}/shares`, { body: { kind: pick[0], item_id: pick[1], include: inc } })); onSent() })
  const back = () => { setPick(null); setSent(null) }
  const d = pick && detail?.id === pick[1] && detail?.kind === pick[0] ? detail : null
  // what goes into the link: everything ticked by default; changing a tick after creating needs a new link
  const [inc, setIncRaw] = useState(null)
  const setInc = v => { setIncRaw(v); setSent(null) }
  useEffect(() => { setIncRaw(d ? { photos: true, description: true, prices: true, units: true, materials: d.materials.map(m => m.id) } : null) }, [d])
  const view = d && inc && previewOf(d, inc)
  return (
    <dialog ref={dlg} className="modal send-dialog" onClose={onClose}>
      <div className="row between">
        <h3>{pick ? <button type="button" className="ghost mini-btn" onClick={back}>← All properties</button> : `Send a property to ${lead.name}`}</h3>
        <button type="button" className="ghost mini-btn" onClick={() => dlg.current.close()} aria-label="Close">✕</button>
      </div>

      {!pick && (
        <>
          <input className="send-search" placeholder="Search by project, unit, area or type…" value={q} onChange={e => setQ(e.target.value)} autoFocus aria-label="Search properties" />
          {!items && <p className="muted">Loading…</p>}
          {items && !items.length && <p className="muted">{q ? 'Nothing available matches.' : <>No available units or listings yet. Add them under <a href="#/projects">Projects</a> or <a href="#/listings">Listings</a>.</>}</p>}
          <div className="prop-grid">
            {(items || []).map(i => (
              <button type="button" key={i.kind + i.id} className="prop-card" onClick={() => setPick([i.kind, i.id])}>
                <span className="prop-cover">{i.cover ? <img src={i.cover} alt="" loading="lazy" /> : <span>{KIND_LABEL[i.kind]}</span>}</span>
                {i.kind === 'project' && <span className="prop-tag">Whole project</span>}
                <b>{i.title}</b>
                {i.price ? <span className="prop-price">{i.price_from ? 'from ' : ''}{CUR} {pkr(i.price)}</span> : null}
                <small className="muted">{i.kind === 'project' ? [i.location, `${i.units} unit${i.units === 1 ? '' : 's'} available`].filter(Boolean).join(' · ') : [i.location, ...factsOf(i).slice(0, 2)].filter(Boolean).join(' · ')}</small>
                <small className="muted">{[i.photos && `${i.photos} photo${i.photos === 1 ? '' : 's'}`, i.materials && `${i.materials} file${i.materials === 1 ? '' : 's'}`].filter(Boolean).join(' · ') || 'No photos yet'}</small>
              </button>
            ))}
          </div>
        </>
      )}

      {pick && !d && <p className="muted">Loading…</p>}
      {d && inc && (
        <div className="send-detail">
          <div className="send-choose">
            <b>Choose what to send</b>
            <div className="checks">
              {d.photos.length > 0 && <Tick on={inc.photos} set={v => setInc({ ...inc, photos: v })}>Photos ({d.photos.length})</Tick>}
              {d.description && <Tick on={inc.description} set={v => setInc({ ...inc, description: v })}>Description</Tick>}
              {(d.price || d.units?.some(u => u.price)) && <Tick on={inc.prices} set={v => setInc({ ...inc, prices: v })}>Prices</Tick>}
              {d.units?.length > 0 && <Tick on={inc.units} set={v => setInc({ ...inc, units: v })}>Available units ({d.units.length})</Tick>}
              {d.materials.map(m => <Tick key={m.id} on={inc.materials.includes(m.id)} set={v => setInc({ ...inc, materials: v ? [...inc.materials, m.id] : inc.materials.filter(x => x !== m.id) })}>{MATERIAL_ICON[m.kind] || '📄'} {m.name}</Tick>)}
            </div>
            {!d.materials.length && <small className="muted">No brochure, floor plan or video attached yet. Add them on the {d.kind === 'listing' ? 'listing' : 'project'}'s page.</small>}
          </div>
          <PropertyView d={view} />
          <p className="muted"><small>{lead.name} gets one link showing what's ticked above, with Call and WhatsApp buttons. You'll be told when they open it.</small></p>
          {error && <p className="error">{error}</p>}
          {!sent ? (
            <button type="button" onClick={create} disabled={busy}>{busy ? 'Preparing…' : 'Create link'}</button>
          ) : (
            <div className="share-sent">
              <pre className="send-msg">{sent.message}</pre>
              <div className="row">
                {!masked && <a className="button" href={`https://wa.me/${lead.phone}?text=${encodeURIComponent(sent.message)}`} target="_blank" rel="noreferrer" onClick={() => setTimeout(() => dlg.current?.close(), 300)}>Send on WhatsApp</a>}
                <button type="button" className="ghost" onClick={() => navigator.clipboard?.writeText(sent.message)}>Copy message</button>
              </div>
            </div>
          )}
        </div>
      )}
    </dialog>
  )
}

// ---- dashboard: leads looking at a sent property right now ----
export function ViewingNow() {
  const [rows, reload] = useApi('/shares/live')
  usePoll(reload, 15e3)
  if (!rows?.length) return null
  return (
    <div className="card viewing-now">
      <h3><Live /> {rows.length === 1 ? '1 lead is' : `${rows.length} leads are`} looking at a property</h3>
      {rows.map(r => <p key={r.id}><a href={'#/leads/' + r.lead_id}>{r.lead_name}</a> · {r.title} · {mins(r.seconds)}</p>)}
    </div>
  )
}

// ---- public page a lead opens (no login) ----
export function SharePage({ token, view }) {
  const [d, setD] = useState()
  const [error, setError] = useState('')
  useEffect(() => {
    fetch(`/api/public/s/${token}/data`).then(r => r.json().then(j => (r.ok ? (setCurrency(j.currency), setD(j)) : setError(j.error || 'This link is not valid')))).catch(() => setError('Could not load this property. Check your connection.'))
  }, [token])
  useEffect(() => { // time on page; tracking must never get in the way of the page
    if (!view) return
    const url = `/api/public/s/${token}/ping`, body = JSON.stringify({ v: +view })
    const ping = () => document.visibilityState === 'visible' && fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body, keepalive: true }).catch(() => {})
    const bye = () => { try { navigator.sendBeacon?.(url, new Blob([body], { type: 'application/json' })) } catch { /* ignore */ } }
    const t = setInterval(ping, 20e3)
    addEventListener('pagehide', bye)
    return () => { clearInterval(t); removeEventListener('pagehide', bye) }
  }, [token, view])
  if (error) return <div className="share-page"><div className="share-body"><h1>Link unavailable</h1><p className="muted">{error}</p></div></div>
  if (!d) return <div className="share-page"><p className="muted share-body">Loading…</p></div>
  const wa = d.whatsapp && `https://wa.me/${d.whatsapp}?text=${encodeURIComponent(`Hi, I'm interested in ${d.title} (ref ${d.ref})`)}`
  return (
    <div className="share-page">
      {d.photos.length > 0 && <div className="share-photos">{d.photos.map((p, i) => <img key={i} src={p} alt={`${d.title} photo ${i + 1}`} loading={i ? 'lazy' : 'eager'} />)}</div>}
      <div className="share-body">
        {!d.available && <p className="share-gone">This property is no longer available. Ask {d.agent.name || 'us'} about similar options.</p>}
        <PropertyView d={{ ...d, photos: [] }} h="h1" />
        {d.agent.name && <div className="share-agent"><b>{d.agent.name}</b><small className="muted">Your property advisor · ref {d.ref}</small></div>}
      </div>
      {(d.agent.phone || wa) && <div className="share-bar">
        {d.agent.phone && <a className="button" href={'tel:+' + d.agent.phone.replace(/\D/g, '')}>Call</a>}
        {wa && <a className="button whatsapp" href={wa} target="_blank" rel="noreferrer">WhatsApp</a>}
      </div>}
    </div>
  )
}

// ---- who is calling ----
export function CallCard({ phone: number, onClose }) {
  const [d, setD] = useState()
  const [error, setError] = useState('')
  useEffect(() => { api('/calls/lookup?phone=' + encodeURIComponent(number)).then(setD, e => setError(e.message)) }, [number])
  const l = d?.lead
  const budget = l && (l.budget_min || l.budget_max) ? `${CUR} ${[l.budget_min, l.budget_max].filter(Boolean).map(pkr).join(' – ')}` : null
  const want = l && [l.interest, l.property_type, l.project, l.locations || l.city].filter(Boolean).join(' · ')
  return (
    <div className="call-card" role="alert">
      <div className="row between"><small>Incoming call · {phone(d?.phone || number)}</small>{onClose && <button className="ghost mini-btn" onClick={onClose} aria-label="Close">✕</button>}</div>
      {error && <p className="error">{error}</p>}
      {!d && !error && <p>Looking up…</p>}
      {d && !d.found && <><h3>Unknown number</h3><a className="button mini-btn" href="#/leads" onClick={onClose}>Add as a lead</a></>}
      {l && (
        <>
          <h3>{l.name} <span className="pill">{l.status}</span></h3>
          <small className="muted">{l.source}{l.agent_name ? ` · ${l.agent_name}` : ''}</small>
          {(want || budget) && <p>{want}{want && budget ? ' · ' : ''}{budget && <b>{budget}</b>}</p>}
          {d.next_followup && <p><small className="muted">Next follow-up</small><br />{d.next_followup.action || 'Follow up'} · {fmt(d.next_followup.at)}</p>}
          {d.last_notes.length > 0 && <div><small className="muted">Last conversation</small>{d.last_notes.map((n, i) => <p key={i} className="call-note">{n.type}{n.outcome ? ` · ${n.outcome}` : ''}{n.notes ? `: ${n.notes}` : ''} <small className="muted">{ago(n.created_at)}</small></p>)}</div>}
          {d.property && <p><small className="muted">Property</small><br />{d.property.title} {d.property.live ? <Live /> : <small className="muted">{d.property.opens ? `opened ${ago(d.property.last_open_at)}` : 'sent, not opened'}</small>}</p>}
          <a className="button mini-btn" href={'#/leads/' + l.id} onClick={onClose}>Open lead</a>
        </>
      )}
    </div>
  )
}

// Mounted once for the signed-in app: shows the card for calls the phone exchange reports as ringing,
// and for any 'incoming-call' event (the simulator, the WhatsApp ringing banner).
export function CallOverlay() {
  const [numbers, setNumbers] = useState([])
  useEffect(() => {
    const seen = new Set()
    const show = p => setNumbers(n => (n.includes(p) ? n : [p, ...n].slice(0, 3)))
    const poll = () => api('/calls/ringing').then(rows => rows.forEach(r => { if (!seen.has(r.id)) { seen.add(r.id); show(r.phone) } }), () => {})
    const onEvent = e => show(e.detail)
    poll(); const t = setInterval(poll, 5000)
    addEventListener('incoming-call', onEvent)
    return () => { clearInterval(t); removeEventListener('incoming-call', onEvent) }
  }, [])
  if (!numbers.length) return null
  return <div className="call-overlay">{numbers.map(p => <CallCard key={p} phone={p} onClose={() => setNumbers(n => n.filter(x => x !== p))} />)}</div>
}
export const showCallCard = p => dispatchEvent(new CustomEvent('incoming-call', { detail: p }))

export function SimulateCall() {
  const [p, setP] = useState('')
  return (
    <form className="card row" onSubmit={e => { e.preventDefault(); p.trim() && showCallCard(p.trim()) }}>
      <label style={{ flex: 1 }}>Test the incoming-call card<input value={p} onChange={e => setP(e.target.value)} placeholder="Caller's number, e.g. 0300 1234567" /></label>
      <button>Simulate call</button>
    </form>
  )
}
