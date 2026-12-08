// Trackable property links (send to a lead, public page, "viewing now") and the incoming-call card.
import { useEffect, useState } from 'react'
import { api, useApi, useAction, fmt, pkr, phone } from './api.js'

const ago = d => {
  if (!d) return 'never'
  const m = Math.round((Date.now() - new Date(d)) / 6e4)
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : fmt(d)
}
const mins = s => (s >= 60 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${s}s`)
const Live = () => <span className="live-badge">● Viewing now</span>
const usePoll = (load, ms) => useEffect(() => { const t = setInterval(load, ms); return () => clearInterval(t) }, [load, ms])

// ---- lead page: send a property, see who opened what ----
export function SendProperty({ lead }) {
  const [list, reload] = useApi(`/leads/${lead.id}/shares`)
  usePoll(reload, 15e3)
  const [q, setQ] = useState('')
  const [items] = useApi('/shareables?q=' + encodeURIComponent(q))
  const [sent, setSent] = useState(null)
  const { run, error, busy } = useAction()
  const send = e => {
    e.preventDefault()
    const [kind, id] = new FormData(e.target).get('item').split(':')
    run(async () => { setSent(await api(`/leads/${lead.id}/shares`, { body: { kind, item_id: +id } })); reload() })
  }
  const masked = lead.phone?.includes('*')
  return (
    <div className="card">
      <h3>Send a property</h3>
      <form onSubmit={send} className="grid">
        <input className="wide" placeholder="Search listings and project units…" value={q} onChange={e => setQ(e.target.value)} aria-label="Search properties" />
        <select name="item" className="wide" required aria-label="Property">
          {(items || []).map(i => <option key={i.kind + i.id} value={`${i.kind}:${i.id}`}>{i.title}{i.price ? ` · PKR ${pkr(i.price)}` : ''}</option>)}
        </select>
        <div className="wide row"><button disabled={busy || !items?.length}>Create link</button>{items && !items.length && <small className="muted">Nothing available matches.</small>}</div>
      </form>
      {error && <p className="error">{error}</p>}
      {sent && (
        <div className="share-sent">
          <code>{sent.link}</code>
          <div className="row">
            <button type="button" className="ghost mini-btn" onClick={() => navigator.clipboard?.writeText(sent.message)}>Copy message</button>
            {!masked && <a className="button mini-btn" href={`https://wa.me/${lead.phone}?text=${encodeURIComponent(sent.message)}`} target="_blank" rel="noreferrer">Send on WhatsApp</a>}
          </div>
        </div>
      )}
      {list?.length > 0 && (
        <ul className="shares">
          {list.map(s => (
            <li key={s.id}>
              <b>{s.title}</b> {s.live && <Live />}
              <small className="muted">{s.opens ? `Opened ${s.opens}× · last ${ago(s.last_open_at)} · ${mins(s.seconds)} on page` : `Sent ${ago(s.created_at)} · not opened yet`}</small>
            </li>
          ))}
        </ul>
      )}
    </div>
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
    fetch(`/api/public/s/${token}/data`).then(r => r.json().then(j => (r.ok ? setD(j) : setError(j.error || 'This link is not valid')))).catch(() => setError('Could not load this property. Check your connection.'))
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
  const facts = [d.size && `${d.size} ${d.uom || ''}`, d.bedrooms && `${d.bedrooms} bed`, d.property_type, d.purpose && `For ${d.purpose.toLowerCase()}`].filter(Boolean)
  return (
    <div className="share-page">
      {d.photos.length > 0 && <div className="share-photos">{d.photos.map((p, i) => <img key={i} src={p} alt={`${d.title} photo ${i + 1}`} loading={i ? 'lazy' : 'eager'} />)}</div>}
      <div className="share-body">
        {!d.available && <p className="share-gone">This property is no longer available. Ask {d.agent.name || 'us'} about similar options.</p>}
        <h1>{d.title}</h1>
        {d.price ? <p className="share-price">PKR {pkr(d.price)}</p> : null}
        <p className="muted">{d.location}</p>
        {facts.length > 0 && <ul className="share-facts">{facts.map(f => <li key={f}>{f}</li>)}</ul>}
        {d.features.length > 0 && <><h3>Features</h3><ul className="share-features">{d.features.map(f => <li key={f}>{f}</li>)}</ul></>}
        {d.description && <p>{d.description}</p>}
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
  const budget = l && (l.budget_min || l.budget_max) ? `PKR ${[l.budget_min, l.budget_max].filter(Boolean).map(pkr).join(' – ')}` : null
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
