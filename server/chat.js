// Chat: one inbox for every conversation with a client on WhatsApp, Facebook Messenger and Instagram DMs.
// WhatsApp messages already live in wa_messages (server/whatsapp.js); Messenger and Instagram messages arrive on the
// Facebook Page webhook (/api/webhooks/facebook, subscribed to `messages` + `message_echoes` in Settings › Facebook)
// and are stored here. Echoes are replies the team sent from Meta Business Suite, so those show in the thread too.
// Who sees which conversation follows the lead: admins every one, agents their own (scope()).

export const CHAT_SCHEMA = `
CREATE TABLE IF NOT EXISTS chat_messages(id INTEGER PRIMARY KEY, company_id INTEGER NOT NULL, lead_id INTEGER NOT NULL, channel TEXT NOT NULL,
  ext_id TEXT, psid TEXT NOT NULL, direction TEXT NOT NULL, body TEXT, created_by INTEGER, created_at TEXT NOT NULL, read_at TEXT);
CREATE INDEX IF NOT EXISTS chat_messages_lead ON chat_messages(lead_id, channel, id);
CREATE UNIQUE INDEX IF NOT EXISTS chat_messages_ext ON chat_messages(ext_id) WHERE ext_id IS NOT NULL;
`
export const CHANNELS = ['facebook', 'instagram']

// Text shown for one Messenger / Instagram message. Media is not downloaded: the agent sees what kind it was. Pure.
export function textOf(msg = {}) {
  if (msg.text) return msg.text
  const kinds = (msg.attachments || []).map(a => a.type || 'attachment')
  return kinds.length ? `[${kinds.join(', ')}]` : '[message]'
}

// The messaging events in one webhook body, as { channel, psid, direction, mid, text, at }. Pure.
export function eventsOf(body) {
  const channel = body?.object === 'instagram' ? 'instagram' : body?.object === 'page' ? 'facebook' : null
  if (!channel) return []
  return (body.entry || []).flatMap(e => e.messaging || []).filter(m => m.message?.mid && !m.message.is_deleted).map(m => {
    const echo = !!m.message.is_echo
    return { channel, psid: String(echo ? m.recipient?.id : m.sender?.id), direction: echo ? 'out' : 'in', mid: m.message.mid, text: textOf(m.message),
      at: m.timestamp ? new Date(+m.timestamp).toISOString() : null }
  }).filter(e => e.psid && e.psid !== 'undefined')
}

export default function registerChat({ app, one, all, run, now, err, log, notify, scope, scopedLead, createLead, coOf, fbConf, graph, defaultCompanyId }) {
  // lead for a Messenger / Instagram user inside this company: the lead their earlier messages went to, else a new one through normal assignment
  async function leadFor(company, ev, token) {
    const prior = one('SELECT lead_id FROM chat_messages WHERE company_id=? AND channel=? AND psid=? ORDER BY id DESC LIMIT 1', company, ev.channel, ev.psid)
    if (prior && one('SELECT 1 FROM leads WHERE id=? AND deleted=0', prior.lead_id)) return prior.lead_id
    let name = null
    if (token) { // best effort: a profile the app may not read must not lose the message
      const p = await graph(ev.psid, { fields: ev.channel === 'instagram' ? 'name,username' : 'name', access_token: token }).catch(() => null)
      name = p?.name || (p?.username && '@' + p.username) || null
    }
    const source = ev.channel === 'instagram' ? 'Instagram' : 'Facebook'
    // no phone number on Messenger / Instagram: the sender id stands in for it, as Facebook lead imports do
    const made = createLead({ name: name || `${source} user`, phone: (ev.channel === 'instagram' ? 'IG' : 'FB') + ev.psid, source,
      remarks: `Started a ${source} conversation`, company_id: company })
    return made.lead_id
  }

  // Called by the Facebook webhook after its signature check. `co` is the company of the webhook URL (null = default one).
  async function ingest(body, co) {
    const company = co ?? defaultCompanyId(), token = fbConf(co).page_token
    for (const ev of eventsOf(body)) {
      if (one('SELECT 1 FROM chat_messages WHERE ext_id=?', ev.mid)) continue // Meta retries; our own sends come back as echoes
      const leadId = await leadFor(company, ev, token)
      if (!leadId) continue
      run(`INSERT OR IGNORE INTO chat_messages(company_id,lead_id,channel,ext_id,psid,direction,body,created_at) VALUES(?,?,?,?,?,?,?,?)`,
        company, leadId, ev.channel, ev.mid, ev.psid, ev.direction, ev.text.slice(0, 4000), ev.at || now())
      if (ev.direction === 'in') {
        run('UPDATE leads SET last_activity_at=? WHERE id=?', now(), leadId)
        const lead = one('SELECT l.agent_id, c.name FROM leads l JOIN contacts c ON c.id=l.contact_id WHERE l.id=?', leadId)
        notify(lead?.agent_id, `${ev.channel === 'instagram' ? 'Instagram' : 'Messenger'} from ${lead?.name}: ${ev.text.slice(0, 80)}`, leadId)
      }
    }
  }

  // ---- inbox: one row per conversation (lead + channel) the viewer may see, newest first ----
  app.get('/api/chat/inbox', (req, res) => {
    const [w, p] = scope(req.user), c = coOf(req.user)
    res.json(all(`WITH m AS (
        SELECT lead_id, 'whatsapp' channel, body, direction, created_at, read_at FROM wa_messages WHERE company_id=?
        UNION ALL SELECT lead_id, channel, body, direction, created_at, read_at FROM chat_messages WHERE company_id=?
      ), r AS (
        SELECT *, ROW_NUMBER() OVER (PARTITION BY lead_id, channel ORDER BY created_at DESC) rn,
          SUM(direction='in' AND read_at IS NULL) OVER (PARTITION BY lead_id, channel) unread FROM m
      )
      SELECT r.lead_id, r.channel, r.body, r.direction, r.created_at, r.unread, c.name, l.status, au.name agent_name
      FROM r JOIN leads l ON l.id=r.lead_id JOIN contacts c ON c.id=l.contact_id LEFT JOIN users au ON au.id=l.agent_id
      WHERE r.rn=1 AND l.deleted=0 AND ${w} ORDER BY r.created_at DESC LIMIT 300`, c, c, ...p))
  })

  // ---- one Messenger / Instagram thread (WhatsApp threads use /api/leads/:id/wa) ----
  const channelOf = req => {
    if (!CHANNELS.includes(req.params.channel)) throw err(404, 'Unknown channel')
    return req.params.channel
  }
  app.get('/api/leads/:id/chat/:channel', (req, res) => {
    const lead = scopedLead(req.user, req.params.id), ch = channelOf(req), c = coOf(req.user)
    run(`UPDATE chat_messages SET read_at=? WHERE company_id=? AND lead_id=? AND channel=? AND direction='in' AND read_at IS NULL`, now(), c, lead.id, ch)
    const last = one(`SELECT created_at FROM chat_messages WHERE company_id=? AND lead_id=? AND channel=? AND direction='in' ORDER BY id DESC LIMIT 1`, c, lead.id, ch)?.created_at
    res.json({
      connected: !!fbConf(c).page_token,
      window_open: !!last && Date.now() - Date.parse(last) < 24 * 3600e3, // Meta allows replies within 24 hours of the customer's last message
      messages: all(`SELECT m.id, m.direction, m.body, m.created_at, u.name sender FROM chat_messages m LEFT JOIN users u ON u.id=m.created_by
        WHERE m.company_id=? AND m.lead_id=? AND m.channel=? ORDER BY m.created_at DESC, m.id DESC LIMIT 200`, c, lead.id, ch).reverse(),
    })
  })
  app.post('/api/leads/:id/chat/:channel/send', async (req, res) => {
    const lead = scopedLead(req.user, req.params.id), ch = channelOf(req), c = coOf(req.user), text = String(req.body.text || '').trim()
    if (!text) throw err(400, 'Write a message')
    if (text.length > 2000) throw err(400, 'Message is too long')
    const token = fbConf(c).page_token
    if (!token) throw err(400, 'Facebook is not connected yet. An admin can connect the Page in Settings › Facebook')
    const psid = one('SELECT psid FROM chat_messages WHERE company_id=? AND lead_id=? AND channel=? ORDER BY id DESC LIMIT 1', c, lead.id, ch)?.psid
    if (!psid) throw err(400, 'This client has not written to you on ' + (ch === 'instagram' ? 'Instagram' : 'Messenger'))
    const out = await graph('me/messages', { recipient: JSON.stringify({ id: psid }), message: JSON.stringify({ text }), messaging_type: 'RESPONSE', access_token: token }, 'POST')
    const id = run(`INSERT INTO chat_messages(company_id,lead_id,channel,ext_id,psid,direction,body,created_by,created_at) VALUES(?,?,?,?,?,?,?,?,?)`,
      c, lead.id, ch, out.message_id || null, psid, 'out', text, req.user.id, now()).lastInsertRowid
    log(req, 'chat_send', 'lead', lead.id, { channel: ch })
    res.json({ id })
  })

  return { ingest }
}
