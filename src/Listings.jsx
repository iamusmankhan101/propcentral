import { useState } from 'react'
import { api, useApi, useMeta, useAction, formData, fmt, pkr, phone, shrinkImage, readFile, CUR } from './api.js'
import { Select } from './Leads.jsx'
import Icon, { Skeleton } from './Icon.jsx'

const UOMS = ['marla', 'kanal', 'sqft', 'sqyd']
const file = token => '/api/files/' + token

// Resale and rental properties of outside owners (third-party inventory)
export default function Listings() {
  const m = useMeta()
  const [f, setF] = useState({ q: '', purpose: '', status: 'Available', type: '', max: '' })
  const qs = new URLSearchParams(Object.entries(f).filter(([, v]) => v)).toString()
  const [rows, reload] = useApi('/listings?' + qs)
  const [sel, setSel] = useState(null)
  const [adding, setAdding] = useState(false)
  const set = k => e => setF({ ...f, [k]: e.target.value })
  const [mp, setMp] = useState('Sale')
  const [showF, setShowF] = useState(false)
  const narrow = typeof matchMedia !== 'undefined' && matchMedia('(max-width: 900px)').matches
  const shown = rows?.filter(l => l.purpose === mp) || []
  const days = l => Math.max(0, Math.round((Date.now() - Date.parse(l.created_at || Date.now())) / 864e5))
  const avgDays = shown.length ? Math.round(shown.reduce((s, l) => s + days(l), 0) / shown.length) : 0
  const avail = rows?.filter(l => l.status === 'Available').length || 0
  return (
    <section>
      {narrow && sel && <MListing id={sel} onClose={() => setSel(null)} onChange={reload} />}
      <div className="m-only mpage">
        <div className="mhead">
          <div><h1>Listings</h1><small>{rows ? `${avail} available · ${rows.length} shown` : <span className="skel-line skel-inline" />}</small></div>
          <div className="row"><a className="mround light" href="#/properties" aria-label="Map"><Icon name="map" size={20} /></a>
            <button className="mround" onClick={() => setAdding(!adding)} aria-label="New listing"><Icon name="plus" size={22} /></button></div>
        </div>
        {adding && narrow && <NewListing onDone={id => { setAdding(false); reload(); setSel(id) }} />}
        <div className="msearch">
          <label><Icon name="search" size={18} /><input placeholder="Area, title or owner" value={f.q} onChange={set('q')} /></label>
          <button className={'msq big' + (showF ? ' on' : '')} onClick={() => setShowF(!showF)} aria-label="Filters"><Icon name="settings" size={18} /></button>
        </div>
        {showF && <div className="mcard mfilters">
          <Select value={f.status} onChange={set('status')} options={m.settings.listing_statuses} blank="Any status" />
          <Select value={f.type} onChange={set('type')} options={m.settings.property_types} blank="Any type" />
          <input type="number" min="0" placeholder="Max price" value={f.max} onChange={set('max')} />
        </div>}
        <div className="mseg two">{[['Sale', 'For sale'], ['Rent', 'For rent']].map(([k, l]) => <button key={k} className={mp === k ? 'on' : ''} onClick={() => setMp(k)}>{l} · {rows?.filter(x => x.purpose === k).length ?? 0}</button>)}</div>
        <div className="mcard mstats">
          <div><b>{avgDays}d</b><small>Avg days listed</small></div>
          <div><b>{shown.filter(l => l.status === 'Available').length}</b><small>Available</small></div>
          <div><b>{shown.length ? pkr(Math.round(shown.reduce((s, l) => s + l.price, 0) / shown.length)) : '—'}</b><small>Avg price</small></div>
        </div>
        {!rows && [0, 1].map(i => <Skeleton key={i} className="mcard" rows={3} />)}
        {shown.map(l => (
          <button key={l.id} className="mcard mlisting" onClick={() => setSel(l.id)}>
            <div className="ph">{l.cover ? <img src={file(l.cover)} alt="" loading="lazy" /> : <span>No photo yet</span>}
              <span className={'pill ' + (l.status === 'Available' ? 'good' : 'warnp')}>{l.status}</span><span className="pill dark">#{l.id}</span></div>
            <div className="body">
              <div className="row between"><b className="price">{CUR} {Number(l.price).toLocaleString('en')}{l.purpose === 'Rent' && <small> /month</small>}</b>
                {l.size > 0 && <small className="muted">{CUR} {pkr(Math.round(l.price / l.size))}/{l.uom}</small>}</div>
              <span>{[l.bedrooms ? `${l.bedrooms} bed ${l.property_type}` : l.property_type, l.title, [l.area, l.city].filter(Boolean).join(', ')].filter(Boolean).join(' · ')}</span>
              <div className="specs">{l.bedrooms > 0 && <span><Icon name="bed" size={16} /> {l.bedrooms}</span>}{l.size > 0 && <span><Icon name="size" size={16} /> {+l.size} {l.uom}</span>}</div>
              <div className="specs foot"><span><Icon name="clock" size={15} /> {days(l)} days</span>{l.agent_name && <span><Icon name="users" size={15} /> {l.agent_name}</span>}</div>
            </div>
          </button>
        ))}
        {rows && !shown.length && <p className="muted">No {mp === 'Sale' ? 'sale' : 'rental'} listings match.</p>}
      </div>
      <div className="d-only">
      <div className="row between">
        <h2>Listings {rows && <span className="count">{rows.length}</span>}</h2>
        <button className={adding ? 'ghost' : ''} onClick={() => setAdding(!adding)}>{adding ? 'Close form' : '+ New listing'}</button>
      </div>
      {adding && !narrow && <NewListing onDone={id => { setAdding(false); reload(); setSel(id) }} />}
      <div className="filters">
        <input placeholder="Search title, area, owner" value={f.q} onChange={set('q')} />
        <Select value={f.purpose} onChange={set('purpose')} options={['Sale', 'Rent']} blank="Sale or rent" />
        <Select value={f.status} onChange={set('status')} options={m.settings.listing_statuses} blank="Any status" />
        <Select value={f.type} onChange={set('type')} options={m.settings.property_types} blank="Any type" />
        <input type="number" min="0" placeholder="Max price" value={f.max} onChange={set('max')} />
      </div>
      <div className="inv">
        <div className="listing-grid">
          {rows?.map(l => (
            <button key={l.id} className={'card listing' + (sel === l.id ? ' sel' : '')} onClick={() => setSel(l.id)}>
              {l.cover ? <img src={file(l.cover)} alt="" /> : <span className="no-photo">{l.property_type}</span>}
              <b>{CUR} {pkr(l.price)}{l.purpose === 'Rent' && <small> /month</small>}</b>
              <span>{l.title || `${l.size ?? ''} ${l.uom ?? ''} ${l.property_type}`}</span>
              <small className="muted">{[l.area, l.city].filter(Boolean).join(', ')} · {l.purpose}{l.status !== 'Available' && ` · ${l.status}`}</small>
            </button>
          ))}
          {rows?.length === 0 && <div className="card muted" style={{ gridColumn: "1 / -1" }}>No listings match. Add resale or rental properties from outside owners with “New listing”.</div>}
        </div>
        <div className="inv-panel">{sel && !narrow ? <ListingPanel id={sel} key={sel} onChange={reload} /> : <div className="card muted">Select a listing to see details, photos and the owner.</div>}</div>
      </div>
      </div>
    </section>
  )
}

function ListingFields({ l = {} }) {
  const { settings: s } = useMeta()
  return <>
    <label>Purpose *<Select name="purpose" options={['Sale', 'Rent']} defaultValue={l.purpose} blank={null} /></label>
    <label>Property type *<Select name="property_type" options={s.property_types} defaultValue={l.property_type} required /></label>
    <label className="wide">Title<input name="title" defaultValue={l.title} placeholder="e.g. 10 Marla house, corner, near park" /></label>
    <label>City<input name="city" defaultValue={l.city} /></label>
    <label>Area / society<input name="area" defaultValue={l.area} /></label>
    <label>Address<input name="address" defaultValue={l.address} /></label>
    <label>Size<input name="size" type="number" min="0" step="any" defaultValue={l.size} /></label>
    <label>Unit<Select name="uom" options={UOMS} defaultValue={l.uom || 'marla'} blank={null} /></label>
    <label>Price ({CUR}) *<input name="price" type="number" min="1" defaultValue={l.price} required placeholder="Rent per month" /></label>
    <label>Bedrooms<input name="bedrooms" type="number" min="0" defaultValue={l.bedrooms} /></label>
    <label className="wide">Features<input name="features" defaultValue={l.features} placeholder="Corner, furnished, gas, parking…" /></label>
    <label className="wide">Internal notes<textarea name="notes" rows="2" defaultValue={l.notes} /></label>
  </>
}

function NewListing({ onDone }) {
  const { run, error, busy } = useAction()
  const submit = e => {
    const b = formData(e), owner = { name: b.owner_name, phone: b.owner_phone }
    delete b.owner_name; delete b.owner_phone
    run(async () => onDone((await api('/listings', { body: { ...b, owner: owner.phone ? owner : undefined } })).id))
  }
  return (
    <form className="card grid" onSubmit={submit}>
      <h3 className="wide">New listing</h3>
      <ListingFields />
      <label>Owner name<input name="owner_name" /></label>
      <label>Owner phone<input name="owner_phone" placeholder="Saved as a seller / landlord lead" /></label>
      {error && <p className="error wide">{error}</p>}
      <div className="wide"><button disabled={busy}>Save listing</button></div>
    </form>
  )
}

// phone: full-screen listing with photos, price, specs, then the usual management panel
function MListing({ id, onClose, onChange }) {
  const [d] = useApi('/listings/' + id)
  const l = d?.listing
  const photos = d?.media.filter(x => x.kind === 'photo') || []
  const tel = (l?.owner_phone || '').replace(/\D/g, '')
  return (
    <div className="msheet">
      <div className="mgallery">
        <div className="strip">{photos.length ? photos.map(p => <img key={p.id} src={file(p.token)} alt="" />) : <span className="empty">No photos yet</span>}</div>
        <button className="mcirc back" onClick={onClose} aria-label="Back"><Icon name="back" size={20} /></button>
        {photos.length > 0 && <span className="pill dark count">{photos.length} photo{photos.length === 1 ? '' : 's'}</span>}
      </div>
      {!l ? <Skeleton className="pad" /> : <div className="mpage msheet-body">
        <div className="tags"><span className={'pill ' + (l.status === 'Available' ? 'good' : 'warnp')}>{l.status}</span><span className="pill">Ref #{l.id}</span><span className="pill">{l.purpose === 'Rent' ? 'For rent' : 'For sale'}</span></div>
        <b className="mprice">{CUR} {Number(l.price).toLocaleString('en')}{l.purpose === 'Rent' && <small> /month</small>}</b>
        {l.size > 0 && <small className="okline">{CUR} {pkr(Math.round(l.price / l.size))} per {l.uom}</small>}
        <h2>{l.title || l.property_type}</h2>
        <small className="muted"><Icon name="pin" size={15} /> {[l.address, l.area, l.city].filter(Boolean).join(', ') || '—'}</small>
        <div className="mtiles">
          {l.bedrooms != null && <div><Icon name="bed" size={18} /><b>{l.bedrooms}</b><small>Beds</small></div>}
          {l.size > 0 && <div><Icon name="size" size={18} /><b>{+l.size}</b><small>{l.uom}</small></div>}
          <div><Icon name="building" size={18} /><b>{l.property_type}</b><small>Type</small></div>
        </div>
        {l.features && <div className="mcard"><h3>Features</h3><p>{l.features}</p></div>}
        <h3 className="mgroup">Manage listing</h3>
        <ListingPanel id={id} onChange={onChange} />
        <div className="call-bar two">
          <a className="button soft" href={'#/properties'} onClick={onClose}>Map</a>
          {tel && !l.owner_phone.includes('*') ? <a className="button" href={'tel:+' + tel}>Call owner</a> : <button className="button" onClick={onClose}>Done</button>}
        </div>
      </div>}
    </div>
  )
}

function ListingPanel({ id, onChange }) {
  const m = useMeta()
  const [d, reload] = useApi('/listings/' + id)
  const { run, error, busy } = useAction()
  const [editing, setEditing] = useState(false)
  if (!d) return <Skeleton className="card" />
  const { listing: l, can_edit } = d
  const media = d.media.filter(x => x.kind === 'photo'), materials = d.media.filter(x => x.kind !== 'photo')
  const done = () => { reload(); onChange() }
  const save = e => { const b = formData(e); run(async () => { await api('/listings/' + l.id, { method: 'PATCH', body: b }); setEditing(false); done() }) }
  const setStatus = status => run(async () => { await api('/listings/' + l.id, { method: 'PATCH', body: { status } }); done() })
  const addPhotos = e => {
    const files = [...e.target.files]
    e.target.value = ''
    run(async () => { for (const f of files) await api('/media', { body: { entity: 'listing', entity_id: l.id, kind: 'photo', name: f.name, data: await shrinkImage(f) } }); reload(); onChange() })
  }
  const removePhoto = ph => confirm('Delete this photo?') && run(async () => { await api('/media/' + ph.id, { method: 'DELETE' }); done() })
  const share = `${l.purpose === 'Rent' ? 'For rent' : 'For sale'}: ${l.title || l.property_type}\n${[l.area, l.city].filter(Boolean).join(', ')}${l.size ? ` · ${+l.size} ${l.uom}` : ''}${l.bedrooms ? ` · ${l.bedrooms} bed` : ''}\n${CUR} ${pkr(l.price)}${l.purpose === 'Rent' ? ' /month' : ''}${l.features ? `\n${l.features}` : ''}${media.length ? '\n\nPhotos:\n' + media.map(p => location.origin + file(p.token)).join('\n') : ''}`
  return (
    <div className="card unit-panel">
      <div className="row between"><h3>{l.title || l.property_type}</h3><span className="status">{l.status}</span></div>
      <p className="muted">{l.purpose} · {l.property_type} · {[l.address, l.area, l.city].filter(Boolean).join(', ') || '—'}</p>
      <div className="inset left">
        <div className="line total"><span>{l.purpose === 'Rent' ? 'Rent / month' : 'Asking price'}</span><b>{CUR} {pkr(l.price)}</b></div>
        {l.size && <div className="line"><span>Size</span><b>{+l.size} {l.uom}</b></div>}
        {l.bedrooms != null && <div className="line"><span>Bedrooms</span><b>{l.bedrooms}</b></div>}
        {l.features && <div className="line"><span>Features</span><b>{l.features}</b></div>}
      </div>
      <div className="photos">
        {media.map(ph => (
          <figure key={ph.id}>
            <a href={file(ph.token)} target="_blank" rel="noreferrer"><img src={file(ph.token)} alt={ph.name || 'Photo'} /></a>
            {can_edit && <button className="ghost danger" onClick={() => removePhoto(ph)} aria-label="Delete photo">×</button>}
          </figure>
        ))}
        {can_edit && <label className="add-photo">{busy ? 'Uploading…' : '+ Photos'}<input type="file" accept="image/*" multiple onChange={addPhotos} disabled={busy} hidden /></label>}
      </div>
      <Materials listing={l} rows={materials} canEdit={can_edit} reload={done} />
      <p>Owner: {l.owner_lead_id ? <a href={'#/leads/' + l.owner_lead_id}>{l.owner_name}</a> : '—'} {l.owner_phone && <span className="muted">· {phone(l.owner_phone)}</span>}</p>
      <p className="muted"><small>Agent {l.agent_name || '—'} · updated {fmt(l.updated_at)}</small></p>
      {l.notes && <p><small>{l.notes}</small></p>}
      <div className="actions">
        {can_edit && <Select value={l.status} onChange={e => setStatus(e.target.value)} options={m.settings.listing_statuses} blank={null} />}
        <a className="button ghost" href={'https://wa.me/?text=' + encodeURIComponent(share)} target="_blank" rel="noreferrer">Share on WhatsApp</a>
        {can_edit && <button className="ghost" onClick={() => setEditing(!editing)}>{editing ? 'Cancel edit' : 'Edit'}</button>}
      </div>
      {error && <p className="error">{error}</p>}
      {editing && <form className="grid" onSubmit={save}><ListingFields l={l} /><div className="wide"><button disabled={busy}>Save</button></div></form>}
    </div>
  )
}

const MATERIAL_KINDS = [['brochure', 'Brochure'], ['floor_plan', 'Floor plan'], ['other', 'Other document']]
const kindLabel = Object.fromEntries([...MATERIAL_KINDS, ['video', 'Video']])
// Brochure, floor plans, documents and video links: sent to leads with the listing (Send property) and openable without login
function Materials({ listing: l, rows, canEdit, reload }) {
  const { run, error, busy } = useAction()
  const [kind, setKind] = useState('brochure')
  const upload = e => {
    const f = e.target.files[0]
    e.target.value = ''
    if (f) run(async () => {
      if (f.size > 15e6) throw new Error('File is too large (max 15 MB)')
      const data = f.type.startsWith('image/') ? await shrinkImage(f, 2400) : await readFile(f)
      await api('/media', { body: { entity: 'listing', entity_id: l.id, kind, name: f.name.replace(/\.[^.]+$/, ''), data } })
      reload()
    })
  }
  const addVideo = e => { const form = e.target, b = formData(e); run(async () => { await api('/media', { body: { entity: 'listing', entity_id: l.id, kind: 'video', ...b } }); form.reset(); reload() }) }
  const remove = x => confirm(`Delete ${x.name || kindLabel[x.kind]}?`) && run(async () => { await api('/media/' + x.id, { method: 'DELETE' }); reload() })
  return (
    <div className="listing-materials">
      <h4>Brochure, plans & videos</h4>
      {rows.length ? (
        <ul className="materials">
          {rows.map(x => (
            <li key={x.id}>
              <a href={x.url || file(x.token)} target="_blank" rel="noreferrer"><small className="muted">{kindLabel[x.kind]}</small> {x.name || kindLabel[x.kind]}</a>
              {canEdit && <button className="ghost danger mini-btn" onClick={() => remove(x)} aria-label={`Delete ${x.name || kindLabel[x.kind]}`}>×</button>}
            </li>
          ))}
        </ul>
      ) : <p className="muted"><small>None yet. They're included when you send this listing to a lead.</small></p>}
      {canEdit && (
        <div className="material-add">
          <div className="row">
            <Select value={kind} onChange={e => setKind(e.target.value)} options={MATERIAL_KINDS} blank={null} aria-label="Document type" />
            <label className="button ghost">{busy ? 'Uploading…' : 'Upload PDF or image'}<input type="file" accept="application/pdf,image/*" onChange={upload} disabled={busy} hidden /></label>
          </div>
          <form className="row" onSubmit={addVideo}>
            <input name="url" type="url" placeholder="Video link, e.g. https://youtube.com/…" required />
            <input name="name" placeholder="Name (optional)" />
            <button className="ghost" disabled={busy}>Add video</button>
          </form>
        </div>
      )}
      {error && <p className="error">{error}</p>}
    </div>
  )
}
