import { useEffect, useRef, useState } from 'react'
import { api, useApi, useMeta, useAction, fmt, pkr, CUR } from './api.js'
import { Select } from './Leads.jsx'
import { postChecks } from '../server/social.js'
import { Skeleton } from './Icon.jsx'

// Social planner: plan the month, approve posts against the live price and status, see which posts bring buyers.
const STATUS = {
  draft: ['Draft', '✎'], pending: ['Awaiting approval', '?'], scheduled: ['Scheduled', '◷'], published: ['Published', '✓'],
  paused: ['Paused', '‖'], rejected: ['Needs changes', '!'],
}
const TYPES = [['new_listing', 'New listing'], ['price_update', 'Price update'], ['open_house', 'Open house'], ['last_units', 'Last units']]
const LANGS = [['en', 'English'], ['roman', 'Roman Urdu'], ['ur', 'اردو (Urdu)']]
const CHANNELS = [['facebook', 'Facebook Page'], ['instagram', 'Instagram'], ['whatsapp', 'WhatsApp status / groups']]
const unitName = p => [p.phase, p.block, p.street].filter(Boolean).join(' / ') + (p.unit_no ? ' #' + p.unit_no : '')
const when = p => p.scheduled_at || p.published_at
const localInput = iso => { const d = iso ? new Date(iso) : new Date(Date.now() + 36e5); return new Date(d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 16) }

function Badge({ s }) {
  const [label, mark] = STATUS[s] || [s, '']
  return <span className={'post-badge post-' + s}><b aria-hidden="true">{mark}</b> {label}</span>
}

export default function Social({ query = '' }) {
  const m = useMeta()
  const approver = m.can('approve_posts')
  const [month, setMonth] = useState(() => new Date().toISOString().slice(0, 7))
  const [posts, reload, error] = useApi('/social/posts?month=' + month)
  const [tab, setTab] = useState('calendar')
  const [open, setOpen] = useState(null) // post being edited, or { unit_id } for a new one
  const unitFromLink = new URLSearchParams(query).get('unit')
  useEffect(() => { if (unitFromLink) setOpen({ unit_id: +unitFromLink }) }, [unitFromLink])
  if (error) return <p className="error">{error}</p>
  if (!posts) return <Skeleton />
  const pending = posts.filter(p => p.status === 'pending'), paused = posts.filter(p => p.status === 'paused')
  const tabs = [['calendar', 'Calendar'], ...(approver ? [['approvals', `Approvals (${pending.length})`]] : []), ['paused', `Paused (${paused.length})`], ['results', 'Results']]
  const done = () => { setOpen(null); reload() }
  return (
    <section>
      <div className="row between">
        <h2>Social planner</h2>
        <div className="row">
          <div className="seg">{tabs.map(([k, l]) => <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>)}</div>
          {m.can('social') && <button onClick={() => setOpen({})}>+ New post</button>}
        </div>
      </div>
      {tab === 'calendar' && <Calendar month={month} setMonth={setMonth} posts={posts} onOpen={setOpen} />}
      {tab === 'approvals' && <PostList posts={pending} empty="Nothing waiting for approval." onOpen={setOpen} />}
      {tab === 'paused' && <PostList posts={paused} empty="No paused posts. A post pauses itself when its unit's price or status changes." onOpen={setOpen} />}
      {tab === 'results' && <Results posts={posts.filter(p => p.status === 'published')} onOpen={setOpen} />}
      {open && <Composer post={open} onClose={() => setOpen(null)} onDone={done} />}
    </section>
  )
}

function Calendar({ month, setMonth, posts, onOpen }) {
  const [y, mo] = month.split('-').map(Number)
  const first = new Date(y, mo - 1, 1), days = new Date(y, mo, 0).getDate(), lead = (first.getDay() + 6) % 7 // weeks start on Monday
  const shift = n => { const d = new Date(y, mo - 1 + n, 1); setMonth(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`) }
  const byDay = {}
  for (const p of posts) {
    const d = when(p) && new Date(when(p))
    if (d && d.getFullYear() === y && d.getMonth() === mo - 1) (byDay[d.getDate()] ??= []).push(p)
  }
  const undated = posts.filter(p => !when(p) && p.status !== 'published')
  const today = new Date()
  return (
    <>
      <div className="card">
        <div className="row between">
          <button className="ghost" onClick={() => shift(-1)} aria-label="Previous month">‹</button>
          <h3>{first.toLocaleDateString('en-PK', { month: 'long', year: 'numeric' })}</h3>
          <button className="ghost" onClick={() => shift(1)} aria-label="Next month">›</button>
        </div>
        <div className="cal">
          {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(d => <div key={d} className="cal-head">{d}</div>)}
          {Array.from({ length: lead }, (_, i) => <div key={'x' + i} className="cal-day empty" />)}
          {Array.from({ length: days }, (_, i) => i + 1).map(d => (
            <div key={d} className={'cal-day' + (today.getFullYear() === y && today.getMonth() === mo - 1 && today.getDate() === d ? ' today' : '')}>
              <small>{d}</small>
              {(byDay[d] || []).map(p => (
                <button key={p.id} className={'post-chip post-' + p.status} onClick={() => onOpen(p)} title={`${STATUS[p.status]?.[0]} · ${p.project} ${unitName(p)}`}>
                  <b aria-hidden="true">{STATUS[p.status]?.[1]}</b> {new Date(when(p)).toLocaleTimeString('en-PK', { hour: 'numeric', minute: '2-digit' })} {p.project} {p.unit_no && '#' + p.unit_no}
                </button>
              ))}
            </div>
          ))}
        </div>
        <div className="legend-row">{Object.keys(STATUS).map(s => <Badge key={s} s={s} />)}</div>
      </div>
      {undated.length > 0 && <><h3>Not scheduled yet</h3><PostList posts={undated} onOpen={onOpen} /></>}
    </>
  )
}

function PostList({ posts, empty, onOpen }) {
  if (!posts.length) return <div className="card muted">{empty}</div>
  return (
    <div className="card">
      <ul className="plain post-list">
        {posts.map(p => (
          <li key={p.id}>
            <button className="linkish" onClick={() => onOpen(p)}>
              <Badge s={p.status} /> <b>{p.project} {unitName(p)}</b> <span className="muted">· {TYPES.find(t => t[0] === p.type)?.[1]} · {p.channels.join(', ') || 'no channel'} · {p.created_by_name}</span>
              {p.pause_reason && p.status === 'paused' && <div className="warn">Paused: {p.pause_reason}</div>}
              {p.review_note && p.status === 'rejected' && <div className="warn">Change: {p.review_note}</div>}
              <div className="muted small clamp">{p.caption}</div>
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}

function Results({ posts, onOpen }) {
  const rows = [...posts].sort((a, b) => b.leads - a.leads || b.clicks - a.clicks)
  return (
    <div className="card scroll">
      <p className="muted">Leads are counted when the buyer comes through the post's tracking link (their WhatsApp message or website form carries its reference).</p>
      <table>
        <thead><tr><th>Post</th><th>Channels</th><th>Published</th><th>Clicks</th><th>Leads</th><th>Visits</th><th>Bookings</th></tr></thead>
        <tbody>
          {rows.map(p => (
            <tr key={p.id} className="clickable" onClick={() => onOpen(p)}>
              <td><b>{p.project} {unitName(p)}</b><small className="muted"><br />{TYPES.find(t => t[0] === p.type)?.[1]} · ref {p.code}</small></td>
              <td>{p.channels.join(', ')}</td><td className="nowrap">{fmt(p.published_at)}</td>
              <td>{p.clicks}</td><td><b>{p.leads}</b></td><td>{p.visits}</td><td>{p.bookings}</td>
            </tr>
          ))}
          {!rows.length && <tr><td colSpan="7" className="muted">Nothing published yet.</td></tr>}
        </tbody>
      </table>
    </div>
  )
}

function Composer({ post, onClose, onDone }) {
  const m = useMeta()
  const approver = m.can('approve_posts'), isNew = !post.id
  const editable = isNew || ['draft', 'rejected', 'paused'].includes(post.status)
  const [projects] = useApi('/projects')
  const [unitInfo, setUnitInfo] = useState(null) // { project_id } of the unit opened from a link
  const [projectId, setProjectId] = useState(post.project_id || '')
  const [unitId, setUnitId] = useState(post.unit_id || '')
  const [project] = useApi(projectId ? '/projects/' + projectId : null)
  const [facts, setFacts] = useState(null)
  const [f, setF] = useState({ type: post.type || 'new_listing', language: post.language || 'en', channels: post.channels || ['facebook', 'instagram'], caption: post.caption || '', media_token: post.media_token || '' })
  const [photos] = useApi(projectId ? `/media?entity=project&entity_id=${projectId}` : null)
  const [aiOff, setAiOff] = useState(false)
  const [tone, setTone] = useState('friendly')
  const [schedule, setSchedule] = useState(localInput(post.scheduled_at))
  const { run, error, busy } = useAction()
  const dlg = useRef()
  useEffect(() => { dlg.current?.showModal() }, [])
  useEffect(() => {
    if (!unitId) { setFacts(null); return }
    api('/social/unit-facts/' + unitId).then(d => {
      setFacts(d)
      if (!projectId) { setProjectId(d.facts.project_id); setUnitInfo(d.facts) }
      setF(x => (x.caption ? x : { ...x, caption: d.captions[x.type][x.language] }))
    }, () => setFacts(null))
  }, [unitId]) // eslint-disable-line react-hooks/exhaustive-deps
  const set = (k, v) => setF(x => ({ ...x, [k]: v }))
  const regenerate = (type = f.type, language = f.language) => facts && set('caption', facts.captions[type][language])
  const units = (project?.units || []).filter(u => u.status === 'Available' || u.id === +unitId)
  const live = facts?.facts
  const checks = postChecks({ ...f, code: post.code, channels: JSON.stringify(f.channels), snap_price: post.status === 'paused' || isNew ? null : post.snap_price }, live)
  const link = post.link || (post.code ? `${location.origin}/api/public/p/${post.code}` : `${location.origin}/api/public/p/······`)
  const preview = f.caption.replaceAll('{link}', link)
  const photo = (photos || []).find(x => x.token === f.media_token)
  const body = () => ({ unit_id: +unitId, ...f })

  const save = async () => {
    if (isNew) return (await api('/social/posts', { body: body() })).id
    await api('/social/posts/' + post.id, { method: 'PUT', body: body() })
    return post.id
  }
  const act = fn => run(async () => { await fn(); onDone() })
  const rewrite = () => run(async () => {
    try { set('caption', (await api('/social/rewrite', { body: { caption: f.caption, language: f.language, tone } })).caption) }
    catch (e) { if (/not configured/.test(e.message)) setAiOff(true); else throw e }
  })
  const copy = () => navigator.clipboard.writeText(preview)

  return (
    <dialog ref={dlg} className="modal composer" onClose={onClose}>
      <div className="row between"><h3>{isNew ? 'New post' : <>Post <Badge s={post.status} /></>}</h3><button className="ghost" onClick={() => dlg.current.close()} aria-label="Close">×</button></div>
      {post.status === 'paused' && <p className="warn">Paused: {post.pause_reason}. Check the caption against the new facts and submit again.</p>}
      {post.status === 'rejected' && <p className="warn">Needs changes: {post.review_note}</p>}
      <div className="composer-grid">
        <div className="grid">
          <label>Project<Select value={projectId} onChange={e => { setProjectId(e.target.value); setUnitId(''); setFacts(null) }} options={(projects || []).map(p => [p.id, p.name])} blank="Pick a project" disabled={!editable} /></label>
          <label>Unit<Select value={unitId} onChange={e => { setUnitId(e.target.value); set('caption', '') }} options={units.map(u => [u.id, `${unitName(u)} · ${u.size ?? ''} ${u.uom} · ${u.status}`])} blank={unitInfo && !project ? unitInfo.label : 'Pick an available unit'} disabled={!editable || !projectId} /></label>
          {live && <div className="wide inset left facts">
            <small className="muted">Facts used in the post</small>
            <div>{live.project}{live.city ? ', ' + live.city : ''} · {live.label} · {[live.size && `${+live.size} ${live.uom}`, live.unit_type, live.facing && live.facing + ' facing', ...live.features].filter(Boolean).join(' · ')}</div>
            <div>Live price: <b>{live.price ? `${CUR} ` + pkr(live.price) : '—'}</b> · Status: <b>{live.status}</b></div>
          </div>}
          <label>Post type<Select value={f.type} onChange={e => { set('type', e.target.value); regenerate(e.target.value) }} options={TYPES} blank={null} disabled={!editable} /></label>
          <label>Language<Select value={f.language} onChange={e => { set('language', e.target.value); regenerate(undefined, e.target.value) }} options={LANGS} blank={null} disabled={!editable} /></label>
          <fieldset className="wide channels" disabled={!editable}>
            <legend>Channels</legend>
            {CHANNELS.map(([k, l]) => <label key={k} className="check"><input type="checkbox" checked={f.channels.includes(k)} onChange={e => set('channels', e.target.checked ? [...f.channels, k] : f.channels.filter(c => c !== k))} /> {l}</label>)}
          </fieldset>
          <label className="wide">Caption <small className="muted">({'{link}'} becomes the tracking link)</small>
            <textarea rows="7" value={f.caption} onChange={e => set('caption', e.target.value)} readOnly={!editable} dir={f.language === 'ur' ? 'rtl' : 'auto'} />
          </label>
          {editable && <div className="wide row">
            <button type="button" className="ghost" onClick={() => regenerate()} disabled={!facts}>Rebuild from facts</button>
            {!aiOff && <><Select value={tone} onChange={e => setTone(e.target.value)} options={[['friendly', 'Friendly'], ['premium', 'Premium'], ['urgent', 'Urgent'], ['short', 'Short']]} blank={null} aria-label="Tone" />
              <button type="button" className="ghost" onClick={rewrite} disabled={busy || !f.caption}>Rewrite with AI</button></>}
          </div>}
          {(photos || []).some(x => x.kind === 'photo') && <label className="wide">Image<Select value={f.media_token} onChange={e => set('media_token', e.target.value)} options={photos.filter(x => x.kind === 'photo').map(x => [x.token, x.name || 'Photo'])} blank="No image" disabled={!editable} /></label>}
        </div>
        <div>
          <div className="post-preview">
            {photo && <img src={`/api/files/${photo.token}`} alt="" />}
            <p className="pre-line" dir={f.language === 'ur' ? 'rtl' : 'auto'}>{preview || <span className="muted">The caption appears here.</span>}</p>
          </div>
          <ul className="plain checks">
            {checks.map(c => <li key={c.key} className={c.ok ? 'ok' : 'error'}>{c.ok ? '✓' : '✗'} {c.label}{c.detail && <small> ({c.detail})</small>}</li>)}
          </ul>
          {post.code && <p className="muted small">Reference <b>{post.code}</b> · {post.clicks || 0} clicks · {post.leads || 0} leads</p>}
        </div>
      </div>
      {error && <p className="error">{error}</p>}
      <div className="row wrap">
        {editable && m.can('social') && <>
          <button className="ghost" disabled={busy || !unitId} onClick={() => act(save)}>Save draft</button>
          <button disabled={busy || !unitId || checks.some(c => !c.ok)} onClick={() => act(async () => { const id = await save(); await api(`/social/posts/${id}/submit`, { body: {} }) })}>Submit for approval</button>
        </>}
        {approver && post.status === 'pending' && <>
          <label className="inline">Go out on<input type="datetime-local" value={schedule} onChange={e => setSchedule(e.target.value)} /></label>
          <button disabled={busy} onClick={() => act(() => api(`/social/posts/${post.id}/approve`, { body: { scheduled_at: new Date(schedule).toISOString() } }))}>Approve</button>
          <button className="ghost danger" disabled={busy} onClick={() => { const note = prompt('What should change?'); if (note?.trim()) act(() => api(`/social/posts/${post.id}/reject`, { body: { note } })) }}>Send back</button>
        </>}
        {approver && post.status === 'scheduled' && <button disabled={busy} onClick={() => act(async () => {
          const r = await api(`/social/posts/${post.id}/publish`, { body: {} })
          if (r.manual.length) alert(`Published${r.fb_post_id ? ' on Facebook' : ''}. Post it by hand on: ${r.manual.join(', ')} (use Copy caption).`)
        })}>Publish now</button>}
        {['scheduled', 'published'].includes(post.status) && <>
          <button className="ghost" onClick={copy}>Copy caption</button>
          {post.status === 'scheduled' && <button className="ghost" disabled={busy} onClick={() => act(() => api(`/social/posts/${post.id}/mark-published`, { body: {} }))}>Mark published</button>}
        </>}
        {!isNew && post.status !== 'published' && <button className="ghost danger" disabled={busy} onClick={() => confirm('Delete this post?') && act(() => api('/social/posts/' + post.id, { method: 'DELETE' }))}>Delete</button>}
      </div>
    </dialog>
  )
}
