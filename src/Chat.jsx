import { useEffect, useRef, useState } from 'react'
import { api, useApi, useAction, formData, fmt } from './api.js'
import { Skeleton } from './Icon.jsx'
import { WaPanel } from './WhatsApp.jsx'

// Chat (server/chat.js): every conversation with a client on WhatsApp, Messenger and Instagram in one place.
// Admins see all of them, agents the ones on their own leads. WhatsApp threads reuse the lead page's WhatsApp panel.

const LABEL = { whatsapp: 'WhatsApp', facebook: 'Messenger', instagram: 'Instagram' }
const COLOR = { whatsapp: '#25d366', facebook: '#0866ff', instagram: '#d62976' }
const Tag = ({ ch }) => <span style={{ background: COLOR[ch], color: '#fff', borderRadius: 6, padding: '0 6px', fontSize: 11, fontWeight: 700 }}>{LABEL[ch]}</span>

function SocialThread({ leadId, channel }) {
  const [d, reload, error] = useApi(`/leads/${leadId}/chat/${channel}`)
  const { run, error: err, busy } = useAction()
  const end = useRef()
  useEffect(() => { const t = setInterval(reload, 6000); return () => clearInterval(t) }, [reload])
  useEffect(() => { end.current?.scrollIntoView({ block: 'nearest' }) }, [d?.messages.length])
  if (error) return <p className="error">{error}</p>
  if (!d) return <Skeleton />
  const send = e => { const form = e.target, body = formData(e); run(async () => { await api(`/leads/${leadId}/chat/${channel}/send`, { body }); form.reset(); reload() }) }
  return <>
    <div style={{ flex: 1, minHeight: 240, maxHeight: '60vh', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 6, padding: '4px 2px' }}>
      {d.messages.map(m => (
        <div key={m.id} style={{ alignSelf: m.direction === 'out' ? 'flex-end' : 'flex-start', maxWidth: '82%', background: m.direction === 'out' ? '#dbe7ff' : '#f1f3f5', borderRadius: 10, padding: '6px 10px' }}>
          <div style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{m.body}</div>
          <small className="muted">{m.direction === 'out' ? (m.sender || 'Page') + ' · ' : ''}{fmt(m.created_at)}</small>
        </div>
      ))}
      <div ref={end} />
    </div>
    {err && <p className="error">{err}</p>}
    {!d.connected ? <p className="muted">Facebook is not connected. An admin can connect the Page in Settings › Facebook.</p>
      : d.window_open ? (
        <form className="row" onSubmit={send}>
          <input name="text" placeholder={`Reply on ${LABEL[channel]}`} maxLength={2000} required autoComplete="off" style={{ flex: 1 }} />
          <button disabled={busy}>Send</button>
        </form>
      ) : <p className="muted"><small>More than 24 hours since the client last wrote, so {LABEL[channel]} does not allow a reply from here. Reply when they write again.</small></p>}
  </>
}

export default function Chat() {
  const [rows, reload, error] = useApi('/chat/inbox')
  const [filter, setFilter] = useState('all')
  const [q, setQ] = useState('')
  const [open, setOpen] = useState(null) // { lead_id, channel, name }
  useEffect(() => { const t = setInterval(reload, 8000); return () => clearInterval(t) }, [reload])
  const shown = rows?.filter(r => (filter === 'all' || r.channel === filter) && (!q || r.name?.toLowerCase().includes(q.toLowerCase())))
  const isOpen = r => open && open.lead_id === r.lead_id && open.channel === r.channel
  return (
    <section className={'chat-layout' + (open ? ' has-thread' : '')}>
      <div className="card chat-list">
        <div className="tabs" style={{ margin: '0 0 8px' }}>
          {['all', 'whatsapp', 'facebook', 'instagram'].map(f => <button key={f} className={filter === f ? 'on' : ''} onClick={() => setFilter(f)}>{f === 'all' ? 'All' : LABEL[f]}</button>)}
        </div>
        <input type="search" placeholder="Search clients" value={q} onChange={e => setQ(e.target.value)} style={{ width: '100%', marginBottom: 8 }} />
        {error && <p className="error">{error}</p>}
        {!rows && <Skeleton />}
        {shown?.map(r => (
          <button key={r.lead_id + r.channel} className={'chat-row' + (isOpen(r) ? ' on' : '')} onClick={() => { setOpen(r); if (r.unread) reload() }}>
            <span className="row between"><b>{r.name}</b><small className="muted nowrap">{fmt(r.created_at)}</small></span>
            <span className="row between"><span className="muted chat-snippet">{r.direction === 'out' ? 'You: ' : ''}{r.body}</span>{r.unread > 0 && <span className="badge">{r.unread}</span>}</span>
            <small><Tag ch={r.channel} /> <span className="muted">{r.agent_name || 'Unassigned'}</span></small>
          </button>
        ))}
        {shown?.length === 0 && <p className="muted">No conversations yet. They appear when a client writes to your WhatsApp number, Facebook Page or Instagram account.</p>}
      </div>
      <div className="chat-thread">
        {!open ? <div className="card"><p className="muted">Pick a conversation.</p></div>
          : open.channel === 'whatsapp' ? <>
            <p className="row between"><button className="ghost m-only" onClick={() => setOpen(null)}>‹ Back</button><a href={'#/leads/' + open.lead_id}>Open lead: {open.name}</a></p>
            <WaPanel leadId={open.lead_id} key={open.lead_id} />
          </> : (
            <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div className="row between">
                <h3><button className="ghost m-only" onClick={() => setOpen(null)}>‹</button> {open.name} <Tag ch={open.channel} /></h3>
                <a href={'#/leads/' + open.lead_id}>Open lead</a>
              </div>
              <SocialThread leadId={open.lead_id} channel={open.channel} key={open.lead_id + open.channel} />
            </div>
          )}
      </div>
    </section>
  )
}
