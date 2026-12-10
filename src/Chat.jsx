import { useEffect, useRef, useState } from 'react'
import { api, useApi, useAction, formData, fmt } from './api.js'
import Icon, { Skeleton } from './Icon.jsx'
import { WaPanel } from './WhatsApp.jsx'

// Chat (server/chat.js): every conversation with a client on WhatsApp, Messenger and Instagram in one place.
// Admins see all of them, agents the ones on their own leads. WhatsApp threads reuse the lead page's WhatsApp panel.

const LABEL = { whatsapp: 'WhatsApp', facebook: 'Messenger', instagram: 'Instagram' }
const COLOR = { whatsapp: '#25d366', facebook: '#0866ff', instagram: '#d62976' }
const FILTERS = ['all', 'whatsapp', 'facebook', 'instagram']
const initials = n => (n || '?').replace(/[^\p{L}\p{N} ]/gu, '').split(' ').filter(Boolean).slice(0, 2).map(w => w[0]).join('').toUpperCase() || '?'
// short time for the list: today → 14:05, this week → Mon, older → 3 Dec
const when = d => {
  const t = new Date(d), age = Date.now() - t
  if (t.toDateString() === new Date().toDateString()) return t.toLocaleTimeString('en-PK', { hour: '2-digit', minute: '2-digit' })
  return age < 6 * 864e5 ? t.toLocaleDateString('en-PK', { weekday: 'short' }) : t.toLocaleDateString('en-PK', { day: 'numeric', month: 'short' })
}

const Avatar = ({ name, ch }) => (
  <span className="chat-avatar">{initials(name)}{ch && <i style={{ background: COLOR[ch] }} title={LABEL[ch]} />}</span>
)
const Tag = ({ ch }) => <span className="chat-tag" style={{ color: COLOR[ch], background: COLOR[ch] + '1a' }}>{LABEL[ch]}</span>

function SocialThread({ leadId, channel }) {
  const [d, reload, error] = useApi(`/leads/${leadId}/chat/${channel}`)
  const { run, error: err, busy } = useAction()
  const end = useRef()
  useEffect(() => { const t = setInterval(reload, 6000); return () => clearInterval(t) }, [reload])
  useEffect(() => { end.current?.scrollIntoView({ block: 'nearest' }) }, [d?.messages.length])
  if (error) return <p className="error chat-pad">{error}</p>
  if (!d) return <div className="chat-pad"><Skeleton /></div>
  const send = e => { const form = e.target, body = formData(e); run(async () => { await api(`/leads/${leadId}/chat/${channel}/send`, { body }); form.reset(); reload() }) }
  return <>
    <div className="chat-msgs">
      {d.messages.map(m => (
        <div key={m.id} className={'chat-bubble ' + m.direction}>
          <div>{m.body}</div>
          <small>{m.direction === 'out' ? (m.sender || 'Page') + ' · ' : ''}{fmt(m.created_at)}</small>
        </div>
      ))}
      <div ref={end} />
    </div>
    <div className="chat-compose">
      {err && <p className="error">{err}</p>}
      {!d.connected ? <p className="muted">Facebook is not connected. An admin can connect the Page in Settings › Facebook.</p>
        : d.window_open ? (
          <form className="row" onSubmit={send}>
            <input name="text" placeholder={`Reply on ${LABEL[channel]}…`} maxLength={2000} required autoComplete="off" style={{ flex: 1 }} />
            <button disabled={busy} aria-label="Send"><Icon name="send" size={16} /> Send</button>
          </form>
        ) : <p className="muted"><small>More than 24 hours since the client last wrote, so {LABEL[channel]} does not allow a reply from here. Reply when they write again.</small></p>}
    </div>
  </>
}

export default function Chat() {
  const [rows, reload, error] = useApi('/chat/inbox')
  const [filter, setFilter] = useState('all')
  const [q, setQ] = useState('')
  const [open, setOpen] = useState(null) // { lead_id, channel, name, agent_name }
  useEffect(() => { const t = setInterval(reload, 8000); return () => clearInterval(t) }, [reload])
  const count = f => rows?.filter(r => f === 'all' || r.channel === f).reduce((n, r) => n + (r.unread || 0), 0)
  const shown = rows?.filter(r => (filter === 'all' || r.channel === filter) && (!q || r.name?.toLowerCase().includes(q.toLowerCase())))
  const isOpen = r => open && open.lead_id === r.lead_id && open.channel === r.channel
  return (
    <section className={'card chat-layout' + (open ? ' has-thread' : '')}>
      <aside className="chat-list">
        <div className="chat-list-head">
          <label className="chat-search"><Icon name="search" size={16} /><input type="search" placeholder="Search clients" value={q} onChange={e => setQ(e.target.value)} /></label>
          <div className="chat-filters">
            {FILTERS.map(f => (
              <button key={f} className={filter === f ? 'on' : ''} onClick={() => setFilter(f)}>
                {f !== 'all' && <i style={{ background: COLOR[f] }} />}{f === 'all' ? 'All' : LABEL[f]}{count(f) > 0 && <span className="badge">{count(f)}</span>}
              </button>
            ))}
          </div>
        </div>
        <div className="chat-rows">
          {error && <p className="error chat-pad">{error}</p>}
          {!rows && <div className="chat-pad"><Skeleton /></div>}
          {shown?.map(r => (
            <button key={r.lead_id + r.channel} className={'chat-row' + (isOpen(r) ? ' on' : '') + (r.unread ? ' unread' : '')} onClick={() => { setOpen(r); if (r.unread) setTimeout(reload, 500) }}>
              <Avatar name={r.name} ch={r.channel} />
              <span className="chat-row-text">
                <span className="chat-row-line"><b>{r.name}</b><small>{when(r.created_at)}</small></span>
                <span className="chat-row-line"><span className="chat-snippet">{r.direction === 'out' ? 'You: ' : ''}{r.body}</span>{r.unread > 0 && <span className="badge">{r.unread}</span>}</span>
                <small className="muted">{LABEL[r.channel]} · {r.agent_name || 'Unassigned'}</small>
              </span>
            </button>
          ))}
          {shown?.length === 0 && (
            <div className="chat-empty small">
              <Icon name="inbox" size={28} />
              <b>{rows.length ? 'No matches' : 'No conversations yet'}</b>
              <p className="muted">{rows.length ? 'Try another name or channel.' : 'They appear here when a client writes to your WhatsApp number, Facebook Page or Instagram account.'}</p>
            </div>
          )}
        </div>
      </aside>
      <div className="chat-thread">
        {!open ? (
          <div className="chat-empty">
            <Icon name="ask" size={40} />
            <b>Select a conversation</b>
            <p className="muted">WhatsApp, Messenger and Instagram chats with your clients show here.</p>
          </div>
        ) : <>
          <header className="chat-thread-head">
            <button className="ghost m-only" onClick={() => setOpen(null)} aria-label="Back"><Icon name="back" size={18} /></button>
            <Avatar name={open.name} />
            <span className="chat-row-text"><b>{open.name}</b><small className="muted"><Tag ch={open.channel} /> {open.agent_name || 'Unassigned'}</small></span>
            <a className="button ghost" href={'#/leads/' + open.lead_id}>Open lead</a>
          </header>
          {open.channel === 'whatsapp'
            ? <div className="chat-wa"><WaPanel leadId={open.lead_id} key={open.lead_id} /></div>
            : <SocialThread leadId={open.lead_id} channel={open.channel} key={open.lead_id + open.channel} />}
        </>}
      </div>
    </section>
  )
}
