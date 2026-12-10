import { useState } from 'react'
import { api, useApi, useAction, formData, CUR } from './api.js'
import { Skeleton } from './Icon.jsx'

// Short-term rentals (server/stays.js): nightly rate, bookings that never overlap, a public booking page and an iCal feed.
const rs = n => `${CUR} ` + Number(n || 0).toLocaleString('en-PK')
const todayStr = () => new Date().toLocaleDateString('en-CA')
const addDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10)
const nights = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5)
const shortDate = d => new Date(d + 'T00:00:00Z').toLocaleDateString('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short' })
export const STAY_LABEL = { pending: 'Request', confirmed: 'Confirmed', checked_in: 'Checked in', checked_out: 'Checked out', cancelled: 'Cancelled' }
const STAY_COLOR = { pending: '#e8a10e', confirmed: '#2f6fdb', checked_in: '#1f9e5a', checked_out: '#8b8ba3', cancelled: '#d92d20' }
const Badge = ({ s }) => <span className="status" style={{ background: STAY_COLOR[s], color: '#fff' }}>{STAY_LABEL[s]}</span>
const propName = p => p.title || [p.society, p.phase && 'Phase ' + p.phase, p.block && 'Block ' + p.block, p.number && '#' + p.number].filter(Boolean).join(' · ') || `Property ${p.id}`

// One month; a night is busy when a booking covers it (check-in night up to the night before check-out)
function MonthGrid({ month, busy, onPick, from, to }) {
  const first = month + '-01', start = new Date(first + 'T00:00:00Z').getUTCDay(), len = new Date(Date.UTC(+month.slice(0, 4), +month.slice(5, 7), 0)).getUTCDate()
  const cells = [...Array(start).fill(null), ...Array.from({ length: len }, (_, i) => addDays(first, i))]
  const isBusy = d => busy.find(b => b.check_in <= d && d < b.check_out)
  const t = todayStr()
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 3, fontSize: 12, textAlign: 'center' }}>
      {['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((d, i) => <b key={i} className="muted">{d}</b>)}
      {cells.map((d, i) => {
        if (!d) return <span key={i} />
        const b = isBusy(d), sel = from && d >= from && d < (to || addDays(from, 1)), past = d < t
        return (
          <button type="button" key={i} disabled={!onPick || past || !!b} onClick={() => onPick?.(d)} title={b ? (b.label || 'Booked') : ''}
            style={{ padding: '6px 0', minWidth: 0, borderRadius: 6, border: d === t ? '1px solid currentColor' : '1px solid transparent', cursor: onPick && !b && !past ? 'pointer' : 'default',
              background: b ? (STAY_COLOR[b.status] || '#d92d20') : sel ? '#1a1a2e' : 'transparent', color: b || sel ? '#fff' : past ? '#bbb' : 'inherit', textDecoration: b && !b.status ? 'line-through' : 'none' }}>
            {+d.slice(8)}
          </button>
        )
      })}
    </div>
  )
}

function Months({ busy, onPick, from, to }) {
  const [m, setM] = useState(todayStr().slice(0, 7))
  const shift = n => { const d = new Date(m + '-01T00:00:00Z'); d.setUTCMonth(d.getUTCMonth() + n); setM(d.toISOString().slice(0, 7)) }
  const next = (() => { const d = new Date(m + '-01T00:00:00Z'); d.setUTCMonth(d.getUTCMonth() + 1); return d.toISOString().slice(0, 7) })()
  const title = x => new Date(x + '-01T00:00:00Z').toLocaleDateString('en-GB', { timeZone: 'UTC', month: 'long', year: 'numeric' })
  return (
    <div>
      <div className="row between"><button type="button" className="ghost" onClick={() => shift(-1)} aria-label="Previous month">‹</button><button type="button" className="ghost" onClick={() => shift(1)} aria-label="Next month">›</button></div>
      <div className="cols">{[m, next].map(x => <div key={x}><p style={{ margin: '4px 0', fontWeight: 700 }}>{title(x)}</p><MonthGrid month={x} busy={busy} onPick={onPick} from={from} to={to} /></div>)}</div>
    </div>
  )
}

// On a property page: rates, the booking link, the calendar and the bookings
export function StaysCard({ propertyId }) {
  const [d, reload, loadErr] = useApi(`/properties/${propertyId}/stays`)
  const { run, error, busy } = useAction()
  const [editRates, setEditRates] = useState(false)
  const [adding, setAdding] = useState(false)
  const [copied, setCopied] = useState('')
  if (loadErr) return <p className="error">{loadErr}</p>
  if (!d) return null
  const c = d.config
  const copy = (v, k) => navigator.clipboard?.writeText(v).then(() => setCopied(k))
  const saveRates = e => { const b = formData(e); run(async () => { await api(`/properties/${propertyId}/stay-config`, { method: 'PUT', body: { ...b, enabled: b.enabled === 'on' } }); setEditRates(false); reload() }) }
  const set = (s, body) => run(async () => { await api('/stays/' + s.id, { method: 'PATCH', body }); reload() })
  const active = d.stays.filter(s => !['cancelled', 'checked_out'].includes(s.status))
  const past = d.stays.filter(s => ['cancelled', 'checked_out'].includes(s.status))
  const busyNights = active.map(s => ({ ...s, label: `${s.guest?.name} · ${STAY_LABEL[s.status]}` }))

  if (!c && !editRates) return (
    <div className="card">
      <h3>Short stays (Airbnb style)</h3>
      <p className="muted">Rent this property by the night: set a nightly rate, take bookings that never overlap, and share a booking link with guests.</p>
      {d.can_edit && <button onClick={() => setEditRates(true)}>Set up short stays</button>}
    </div>
  )
  return (
    <div className="card">
      <div className="row between"><h3>Short stays {c && !c.enabled && <span className="status">Paused</span>}</h3>
        {d.can_edit && <div className="row"><button className="ghost" onClick={() => setEditRates(!editRates)}>{editRates ? 'Close' : 'Rates'}</button><button onClick={() => setAdding(!adding)}>{adding ? 'Close' : 'New booking'}</button></div>}</div>
      {editRates && (
        <form className="grid" onSubmit={saveRates}>
          <label>Nightly rate ({CUR}) *<input name="nightly_rate" type="number" min="1" defaultValue={c?.nightly_rate} required /></label>
          <label>Cleaning fee ({CUR})<input name="cleaning_fee" type="number" min="0" defaultValue={c?.cleaning_fee ?? 0} /></label>
          <label>Max guests<input name="max_guests" type="number" min="1" defaultValue={c?.max_guests ?? ''} /></label>
          <label>Minimum nights<input name="min_nights" type="number" min="1" defaultValue={c?.min_nights ?? 1} /></label>
          <label className="wide">Description for guests<textarea name="description" rows="3" defaultValue={c?.description ?? ''} placeholder="Amenities, house rules, check-in time…" /></label>
          <label className="row wide"><input type="checkbox" name="enabled" defaultChecked={c ? !!c.enabled : true} /> Taking bookings (unticked hides the public page)</label>
          <div className="wide"><button disabled={busy}>Save rates</button></div>
        </form>
      )}
      {c && <>
        <p className="muted">{rs(c.nightly_rate)} / night{c.cleaning_fee ? ` + ${rs(c.cleaning_fee)} cleaning` : ''}{c.min_nights > 1 ? ` · min ${c.min_nights} nights` : ''}{c.max_guests ? ` · up to ${c.max_guests} guests` : ''}</p>
        <p className="row" style={{ flexWrap: 'wrap' }}><small className="muted">Guest booking page</small> <button className="ghost" onClick={() => copy(c.link, 'link')}>{copied === 'link' ? 'Copied' : 'Copy link'}</button>
          <a className="ghost" href={c.link} target="_blank" rel="noreferrer">Open</a>
          <button className="ghost" onClick={() => copy(c.ics, 'ics')} title="Paste into Airbnb › Calendar › Import calendar, or Google Calendar, so these dates are blocked there too">{copied === 'ics' ? 'Copied' : 'Copy calendar (iCal) link'}</button></p>
      </>}
      {adding && c && <NewStay propertyId={propertyId} cfg={c} sources={d.sources} busyNights={busyNights} done={() => { setAdding(false); reload() }} />}
      {c && <Months busy={busyNights} />}
      {error && <p className="error">{error}</p>}
      {active.length > 0 && <table style={{ marginTop: 12 }}>
        <thead><tr><th>Guest</th><th>Dates</th><th>Total</th><th>Paid</th><th>Status</th><th></th></tr></thead>
        <tbody>{active.map(s => <StayRow key={s.id} s={s} set={set} canEdit={d.can_edit} busy={busy} />)}</tbody>
      </table>}
      {past.length > 0 && <details style={{ marginTop: 8 }}><summary className="muted">Past and cancelled ({past.length})</summary>
        <table><tbody>{past.map(s => <StayRow key={s.id} s={s} set={set} canEdit={d.can_edit} busy={busy} />)}</tbody></table></details>}
    </div>
  )
}

function StayRow({ s, set, canEdit, busy }) {
  const pay = () => { const v = prompt(`Total received for this booking so far (${CUR}). Booking total ${rs(s.total)}.`, s.paid); if (v !== null && v !== '') set(s, { paid: +v }) }
  const next = { pending: [['confirmed', 'Confirm'], ['cancelled', 'Decline']], confirmed: [['checked_in', 'Check in'], ['cancelled', 'Cancel']], checked_in: [['checked_out', 'Check out']], cancelled: [['confirmed', 'Restore']] }[s.status] || []
  return (
    <tr>
      <td><b>{s.guest?.name}</b><small className="muted"><br />{s.guest?.phone}{s.guests ? ` · ${s.guests} guest${s.guests > 1 ? 's' : ''}` : ''}{s.source ? ` · ${s.source}` : ''}</small>{s.notes && <small className="muted"><br />{s.notes}</small>}</td>
      <td>{shortDate(s.check_in)} → {shortDate(s.check_out)}<small className="muted"><br />{s.nights} night{s.nights > 1 ? 's' : ''}</small></td>
      <td>{rs(s.total)}</td>
      <td>{rs(s.paid)}{s.balance > 0 && <small className="error"><br />due {rs(s.balance)}</small>}</td>
      <td><Badge s={s.status} /></td>
      <td>{canEdit && <div className="row" style={{ flexWrap: 'wrap', gap: 4 }}>
        {next.map(([st, l]) => <button key={st} className={st === 'cancelled' ? 'ghost danger' : 'ghost'} disabled={busy} onClick={() => (st !== 'cancelled' || confirm(`${l} this booking?`)) && set(s, { status: st })}>{l}</button>)}
        {s.status !== 'cancelled' && <button className="ghost" disabled={busy} onClick={pay}>Payment</button>}
      </div>}</td>
    </tr>
  )
}

function NewStay({ propertyId, cfg, sources, busyNights, done }) {
  const { run, error, busy } = useAction()
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const pick = d => { if (!from || to || d <= from) { setFrom(d); setTo('') } else setTo(d) }
  const n = from && to ? nights(from, to) : 0
  const submit = e => { const b = formData(e); run(async () => { await api(`/properties/${propertyId}/stays`, { body: { ...b, check_in: from, check_out: to } }); done() }) }
  return (
    <form className="grid" onSubmit={submit} style={{ margin: '12px 0', padding: 12, border: '1px solid #ebebf0', borderRadius: 12 }}>
      <p className="wide muted">Tap the check-in day, then the check-out day (or type them below). Coloured days are already taken.</p>
      <div className="wide"><Months busy={busyNights} onPick={pick} from={from} to={to} /></div>
      <label>Check-in *<input type="date" value={from} onChange={e => setFrom(e.target.value)} required /></label>
      <label>Check-out *<input type="date" value={to} min={from && addDays(from, 1)} onChange={e => setTo(e.target.value)} required /></label>
      <label>Guest name *<input name="guest_name" required /></label>
      <label>Guest phone *<input name="guest_phone" required /></label>
      <label>Guest email<input name="guest_email" type="email" /></label>
      <label>Guest CNIC / passport<input name="guest_cnic" /></label>
      <label>Guests<input name="guests" type="number" min="1" max={cfg.max_guests || undefined} defaultValue="1" /></label>
      <label>Booked via<select name="source" defaultValue="Direct">{sources.map(s => <option key={s}>{s}</option>)}</select></label>
      <label>Nightly rate ({CUR})<input name="nightly_rate" type="number" min="1" defaultValue={cfg.nightly_rate} /></label>
      <label>Cleaning fee ({CUR})<input name="cleaning_fee" type="number" min="0" defaultValue={cfg.cleaning_fee} /></label>
      <label>Received now ({CUR})<input name="paid" type="number" min="0" defaultValue="0" /></label>
      <label className="wide">Notes<input name="notes" /></label>
      {n > 0 && <p className="wide"><b>{n} night{n > 1 ? 's' : ''}</b> · about {rs(n * cfg.nightly_rate + (cfg.cleaning_fee || 0))} at the default rate</p>}
      {error && <p className="error wide">{error}</p>}
      <div className="wide"><button disabled={busy || !from || !to}>Save booking</button></div>
    </form>
  )
}

// All short-stay properties side by side: who arrives, leaves and is in now, and a 14-day board
export function Bookings() {
  const [from, setFrom] = useState(addDays(todayStr(), -1))
  const days = Array.from({ length: 14 }, (_, i) => addDays(from, i))
  const [d, , error] = useApi(`/stays?from=${from}&to=${addDays(from, 14)}`)
  const t = todayStr()
  if (error) return <p className="error">{error}</p>
  if (!d) return <Skeleton />
  const live = d.stays.filter(s => s.status !== 'cancelled')
  const arriving = live.filter(s => s.check_in === t && ['pending', 'confirmed'].includes(s.status))
  const leaving = live.filter(s => s.check_out === t && s.status === 'checked_in')
  const requests = live.filter(s => s.status === 'pending')
  const label = s => `${s.guest?.name} · ${propName(s)}`
  return (
    <section>
      <div className="cols" style={{ marginBottom: 16 }}>
        {[['Arriving today', arriving], ['Leaving today', leaving], ['Requests to answer', requests]].map(([h, list]) => (
          <div key={h} className="card"><small className="muted">{h}</small><div style={{ fontSize: 22, fontWeight: 800 }}>{list.length}</div>
            {list.slice(0, 5).map(s => <p key={s.id} style={{ margin: '4px 0' }}><a href={`#/properties/${s.property_id}`}>{label(s)}</a></p>)}</div>
        ))}
      </div>
      <div className="card scroll">
        <div className="row between"><h3>Bookings board</h3>
          <div className="row"><button className="ghost" onClick={() => setFrom(addDays(from, -7))} aria-label="Earlier">‹</button><button className="ghost" onClick={() => setFrom(addDays(t, -1))}>Today</button><button className="ghost" onClick={() => setFrom(addDays(from, 7))} aria-label="Later">›</button></div></div>
        {!d.properties.length ? <p className="muted">No property takes short stays yet. Open a property and choose “Set up short stays”.</p> : (
          <table className="report" style={{ tableLayout: 'fixed', minWidth: 900 }}>
            <thead><tr><th style={{ width: 180 }}>Property</th>{days.map(x => <th key={x} style={{ textAlign: 'center', fontSize: 11, background: x === t ? '#fff4e5' : undefined }}>{shortDate(x)}</th>)}</tr></thead>
            <tbody>{d.properties.map(p => (
              <tr key={p.id}>
                <td><a href={`#/properties/${p.id}`}><b>{propName(p)}</b></a><small className="muted"><br />{rs(p.nightly_rate)}/night</small></td>
                {days.map(x => {
                  const s = live.find(s => s.property_id === p.id && s.check_in <= x && x < s.check_out)
                  return <td key={x} title={s ? `${s.guest?.name} · ${STAY_LABEL[s.status]} · ${s.check_in} → ${s.check_out}` : 'Free'}
                    style={{ padding: 2, background: s ? STAY_COLOR[s.status] : undefined, color: '#fff', fontSize: 11, overflow: 'hidden', whiteSpace: 'nowrap' }}>{s && s.check_in === x ? s.guest?.name : ''}</td>
                })}
              </tr>
            ))}</tbody>
          </table>
        )}
        <p className="muted"><small>{Object.entries(STAY_LABEL).filter(([k]) => k !== 'cancelled').map(([k, l]) => <span key={k} style={{ marginRight: 12 }}><span style={{ display: 'inline-block', width: 10, height: 10, borderRadius: 2, background: STAY_COLOR[k], marginRight: 4 }} />{l}</span>)}</small></p>
      </div>
    </section>
  )
}

// The guest's page (no login): photos, price, free dates and a request form
export function PublicStay({ token }) {
  const [d, , error] = useApi('/public/stay/' + token)
  const { run, error: sendErr, busy } = useAction()
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [sent, setSent] = useState(null)
  if (error) return <div className="pad"><p className="error">{error}</p></div>
  if (!d) return <Skeleton className="pad" />
  const pick = x => { if (!from || to || x <= from) { setFrom(x); setTo('') } else setTo(x) }
  const n = from && to ? nights(from, to) : 0
  const clash = n > 0 && d.booked.some(b => b.check_in < to && b.check_out > from)
  const submit = e => { const b = formData(e); run(async () => setSent(await api(`/public/stay/${token}/request`, { body: { ...b, check_in: from, check_out: to } }))) }
  return (
    <main style={{ maxWidth: 760, margin: '0 auto', padding: 16 }}>
      {d.photos.length > 0 && <div style={{ display: 'flex', gap: 8, overflowX: 'auto', marginBottom: 12 }}>{d.photos.map(p => <img key={p} src={p} alt="" style={{ height: 220, borderRadius: 12, objectFit: 'cover' }} />)}</div>}
      <h1 style={{ margin: '4px 0' }}>{d.title}</h1>
      <p className="muted">{[d.kind, d.bedrooms && `${d.bedrooms} bedroom${d.bedrooms > 1 ? 's' : ''}`, d.max_guests && `up to ${d.max_guests} guests`, d.city].filter(Boolean).join(' · ')}</p>
      <p style={{ fontSize: 20 }}><b>{rs(d.nightly_rate)}</b> <span className="muted">/ night</span>{d.cleaning_fee ? <span className="muted"> · {rs(d.cleaning_fee)} cleaning</span> : null}{d.min_nights > 1 ? <span className="muted"> · min {d.min_nights} nights</span> : null}</p>
      {d.description && <p style={{ whiteSpace: 'pre-wrap' }}>{d.description}</p>}
      {sent ? (
        <div className="card"><h3>Request sent</h3><p>Thank you! We have your request for {sent.nights} night{sent.nights > 1 ? 's' : ''} ({shortDate(from)} → {shortDate(to)}, {rs(sent.total)}). We will call you shortly to confirm.</p></div>
      ) : (
        <form className="card grid" onSubmit={submit}>
          <h3 className="wide">Choose your dates</h3>
          <p className="wide muted"><small>Tap your arrival day, then your departure day. Crossed-out days are taken.</small></p>
          <div className="wide"><Months busy={d.booked} onPick={pick} from={from} to={to} /></div>
          <label>Check-in<input type="date" value={from} min={todayStr()} onChange={e => setFrom(e.target.value)} required /></label>
          <label>Check-out<input type="date" value={to} min={from && addDays(from, d.min_nights || 1)} onChange={e => setTo(e.target.value)} required /></label>
          {n > 0 && <p className="wide">{n} night{n > 1 ? 's' : ''} × {rs(d.nightly_rate)}{d.cleaning_fee ? ` + ${rs(d.cleaning_fee)} cleaning` : ''} = <b>{rs(n * d.nightly_rate + (d.cleaning_fee || 0))}</b></p>}
          {clash && <p className="wide error">Some of those nights are taken. Pick other dates.</p>}
          <label>Your name *<input name="name" required /></label>
          <label>Phone (WhatsApp) *<input name="phone" required /></label>
          <label>Email<input name="email" type="email" /></label>
          <label>Guests<input name="guests" type="number" min="1" max={d.max_guests || undefined} defaultValue="1" /></label>
          <label className="wide">Message<textarea name="message" rows="2" placeholder="Arrival time, questions…" /></label>
          {sendErr && <p className="error wide">{sendErr}</p>}
          <div className="wide"><button disabled={busy || !n || clash}>Request to book</button></div>
        </form>
      )}
    </main>
  )
}
