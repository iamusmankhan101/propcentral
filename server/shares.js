// Trackable property links. An agent sends a lead a link to one listing or project unit; each open by the lead is recorded
// (the link itself is a server route, so the open is logged even if the page's script never runs), the page pings while it is
// on screen, and the agent is alerted. Also the caller lookup behind the incoming-call card.

export const SHARES_SCHEMA = `
CREATE TABLE IF NOT EXISTS property_shares(id INTEGER PRIMARY KEY, company_id INTEGER NOT NULL, token TEXT UNIQUE NOT NULL, lead_id INTEGER NOT NULL,
  kind TEXT NOT NULL, item_id INTEGER NOT NULL, agent_id INTEGER, created_at TEXT NOT NULL, expires_at INTEGER NOT NULL,
  opens INTEGER NOT NULL DEFAULT 0, last_open_at TEXT, last_alert_at INTEGER, include TEXT);
CREATE INDEX IF NOT EXISTS property_shares_lead ON property_shares(lead_id);
CREATE TABLE IF NOT EXISTS share_views(id INTEGER PRIMARY KEY, share_id INTEGER NOT NULL, started_at TEXT NOT NULL, last_ping_at INTEGER NOT NULL,
  seconds INTEGER NOT NULL DEFAULT 0, user_agent TEXT, ip TEXT);
CREATE INDEX IF NOT EXISTS share_views_share ON share_views(share_id, last_ping_at);
`

export const LIVE_MS = 2 * 6e4 // a view pinged this recently is "viewing now"
const ALERT_MS = 30 * 6e4, LINK_DAYS = 90
// Chat apps fetch a link the moment it is sent to draw its preview: that is not the lead opening it
export const isBot = ua => !ua || /bot|crawl|spider|facebookexternalhit|facebookcatalog|whatsapp|telegram|slack|twitter|linkedin|discord|preview|google|bing|curl|wget|python|okhttp/i.test(ua)

// What the agent chose to send. null = everything (links sent before the choice existed).
export function readInclude(b) {
  if (!b || typeof b !== 'object') return null
  return { photos: !!b.photos, description: !!b.description, prices: !!b.prices, units: !!b.units,
    materials: [].concat(b.materials || []).map(Number).filter(Number.isInteger).slice(0, 100) }
}
export function applyInclude(it, inc) {
  if (!inc) return it
  const out = { ...it, materials: it.materials.filter(m => inc.materials.includes(m.id)) }
  if (!inc.photos) out.photos = []
  if (!inc.description) out.description = null
  if (!inc.prices) { out.price = null; out.units = it.units?.map(({ price, ...u }) => u) }
  if (!inc.units && out.units) out.units = []
  return out
}
const parseInclude = v => { try { return v ? JSON.parse(v) : null } catch { return null } }

// The WhatsApp text: the key facts up front, everything else (photos, brochure, floor plans) behind the link
export function shareMessage(name, it, link) {
  const price = it.price ? `${it.price_from ? 'from ' : ''}PKR ${Number(it.price).toLocaleString('en-PK')}${it.purpose === 'Rent' ? ' / month' : ''}` : null
  const facts = [it.size && `${it.size} ${it.uom || ''}`.trim(), it.bedrooms && `${it.bedrooms} bed`, it.property_type, it.location].filter(Boolean).join(' · ')
  const extra = [it.photos?.length && `${it.photos.length} photo${it.photos.length === 1 ? '' : 's'}`, ...(it.materials || []).map(m => m.name)].filter(Boolean)
  return [`Hi ${name}, here are the details of *${it.title}*`, price && `Price: ${price}`, facts, it.units?.length ? `${it.units.length} unit${it.units.length === 1 ? '' : 's'} available` : null, it.features?.length ? it.features.slice(0, 4).join(', ') : null,
    `${extra.length ? extra.join(', ') + ': ' : 'Full details: '}${link}`].filter(Boolean).join('\n')
}
const digits = p => String(p || '').replace(/\D/g, '')

export function registerSharesPublic({ app, currencyOf, one, all, run, now, err, notify, addActivity, overLimit, sessionCompany, itemOf, waNumberOf }) {
  const shareOf = token => (/^[\w-]{16,40}$/.test(token) ? one('SELECT * FROM property_shares WHERE token=?', token) : null)

  app.get('/api/public/s/:token', (req, res) => {
    const s = shareOf(req.params.token)
    if (!s) return res.status(404).type('text').send('This link is not valid.')
    const ua = String(req.headers['user-agent'] || '').slice(0, 300)
    let view = null
    // the agent checking their own link, or a preview bot, is not the lead opening it
    if (!isBot(ua) && sessionCompany(req) !== s.company_id && s.expires_at > Date.now()) {
      const t = now()
      view = run('INSERT INTO share_views(share_id,started_at,last_ping_at,user_agent,ip) VALUES(?,?,?,?,?)', s.id, t, Date.now(), ua, req.ip || null).lastInsertRowid
      run('UPDATE property_shares SET opens=opens+1, last_open_at=? WHERE id=?', t, s.id)
      if (!s.last_alert_at || Date.now() - s.last_alert_at > ALERT_MS) {
        run('UPDATE property_shares SET last_alert_at=? WHERE id=?', Date.now(), s.id)
        const lead = one('SELECT l.agent_id, c.name FROM leads l JOIN contacts c ON c.id=l.contact_id WHERE l.id=?', s.lead_id)
        const title = itemOf(s.kind, s.item_id)?.title || 'a property'
        addActivity(s.lead_id, null, 'system', `Opened the link to ${title}`)
        const to = lead?.agent_id ?? s.agent_id
        if (to) notify(to, `${lead?.name || 'A lead'} opened ${title}`, s.lead_id)
      }
    }
    res.redirect(302, `/#/s/${s.token}${view ? '?v=' + view : ''}`)
  })

  // What the page shows: the property and the agent, never anything about the lead
  app.get('/api/public/s/:token/data', (req, res) => {
    const s = shareOf(req.params.token)
    if (!s) throw err(404, 'This link is not valid')
    const full = itemOf(s.kind, s.item_id)
    if (!full || full.company_id !== s.company_id) throw err(404, 'This property is no longer listed')
    const it = applyInclude(full, parseInclude(s.include))
    // the agent who sent it; if they have no number on file, the lead's own agent
    const agent = one(`SELECT name, phone FROM users WHERE id IN (?, (SELECT agent_id FROM leads WHERE id=?)) ORDER BY (phone IS NOT NULL AND phone!='') DESC, (id=?) DESC LIMIT 1`, s.agent_id, s.lead_id, s.agent_id) || {}
    const { company_id, ...item } = it
    res.json({
      ...item, ref: s.token.replace(/[^A-Za-z0-9]/g, '').slice(0, 6).toUpperCase(),
      available: full.status === 'Available' && s.expires_at > Date.now(),
      agent: { name: agent.name || null, phone: agent.phone || null },
      whatsapp: digits(agent.phone) || digits(waNumberOf(s.company_id)) || null, currency: currencyOf(s.company_id),
    })
  })

  // Time on page: the page calls this every 20 s while it is on screen, and once more as it closes
  app.post('/api/public/s/:token/ping', (req, res) => {
    const wait = overLimit('share-ping:' + (req.ip || 'local'), 30, 60e3)
    if (wait) throw err(429, 'Too many requests')
    const s = shareOf(req.params.token)
    const v = s && one('SELECT id, last_ping_at FROM share_views WHERE id=? AND share_id=?', +req.body?.v || 0, s.id)
    if (!v) throw err(404, 'Not found')
    const add = Math.max(0, Math.min(30, Math.round((Date.now() - v.last_ping_at) / 1000)))
    run('UPDATE share_views SET seconds=seconds+?, last_ping_at=? WHERE id=?', add, Date.now(), v.id)
    res.json({ ok: true })
  })
}

export default function registerShares({ app, crypto, one, all, run, now, err, can, coOf, scope, scopedLead, addActivity, overLimit, itemOf, shareables, normalizePhone, maskPhone }) {
  const base = req => (process.env.SITE_URL || process.env.APP_URL || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '')
  const liveSince = () => Date.now() - LIVE_MS
  const shareRow = s => {
    const v = one('SELECT COALESCE(SUM(seconds),0) seconds, MAX(last_ping_at) last_ping FROM share_views WHERE share_id=?', s.id)
    const live = v.last_ping > liveSince()
    return { id: s.id, kind: s.kind, item_id: s.item_id, title: itemOf(s.kind, s.item_id)?.title || 'Removed property', opens: s.opens,
      last_open_at: s.last_open_at, seconds: v.seconds, live, created_at: s.created_at, agent_id: s.agent_id }
  }

  app.get('/api/shareables', (req, res) => res.json(shareables(coOf(req.user), String(req.query.q || '').trim())))
  // everything the agent sees before sending: the property as the lead's page will show it
  app.get('/api/shareables/:kind/:id', (req, res) => {
    const it = ['listing', 'unit', 'project'].includes(req.params.kind) && itemOf(req.params.kind, +req.params.id)
    if (!it || it.company_id !== coOf(req.user)) throw err(404, 'Property not found')
    const { company_id, ...item } = it
    res.json({ ...item, id: +req.params.id })
  })

  app.post('/api/leads/:id/shares', (req, res) => {
    const lead = scopedLead(req.user, req.params.id)
    const kind = req.body.kind, itemId = +req.body.item_id
    if (!['listing', 'unit', 'project'].includes(kind) || !itemId) throw err(400, 'Pick a project, listing or unit')
    const full = itemOf(kind, itemId)
    if (!full || full.company_id !== coOf(req.user)) throw err(404, 'Property not found')
    const include = readInclude(req.body.include)
    const it = applyInclude(full, include)
    const token = crypto.randomBytes(16).toString('base64url')
    const id = run('INSERT INTO property_shares(company_id,token,lead_id,kind,item_id,agent_id,created_at,expires_at,include) VALUES(?,?,?,?,?,?,?,?,?)',
      coOf(req.user), token, lead.id, kind, itemId, req.user.id, now(), Date.now() + LINK_DAYS * 864e5, include && JSON.stringify(include)).lastInsertRowid
    addActivity(lead.id, req.user.id, 'system', `Sent the link to ${it.title}`)
    const link = `${base(req)}/api/public/s/${token}`
    res.json({ id, token, link, title: it.title, phone: lead.phone, message: shareMessage(lead.name, it, link) })
  })

  app.get('/api/leads/:id/shares', (req, res) => {
    const lead = scopedLead(req.user, req.params.id)
    res.json(all('SELECT * FROM property_shares WHERE lead_id=? ORDER BY id DESC LIMIT 50', lead.id).map(shareRow))
  })

  // Leads looking at a sent property right now, for the dashboard
  app.get('/api/shares/live', (req, res) => {
    const [w, p] = scope(req.user)
    res.json(all(`SELECT s.*, c.name lead_name FROM property_shares s JOIN leads l ON l.id=s.lead_id JOIN contacts c ON c.id=l.contact_id
      WHERE l.deleted=0 AND ${w} AND EXISTS (SELECT 1 FROM share_views v WHERE v.share_id=s.id AND v.last_ping_at>?) ORDER BY s.last_open_at DESC LIMIT 20`, ...p, liveSince())
      .map(s => ({ ...shareRow(s), lead_id: s.lead_id, lead_name: s.lead_name })))
  })

  // Who is calling: the lead behind a phone number, with what the agent needs on the call
  app.get('/api/calls/lookup', (req, res) => {
    if (overLimit('lookup:' + req.user.id, 60, 60e3)) throw err(429, 'Too many lookups')
    const raw = String(req.query.phone || '')
    const phone = normalizePhone(raw) || digits(raw)
    if (phone.length < 7) throw err(400, 'Enter a phone number')
    // the same number is stored with or without the country code / leading 0, so the last 9 digits also count
    const tail = '%' + phone.slice(-9)
    const [w, p] = scope(req.user)
    const lead = one(`SELECT l.*, c.name, c.phone, u.name agent_name FROM leads l JOIN contacts c ON c.id=l.contact_id LEFT JOIN users u ON u.id=l.agent_id
      WHERE l.deleted=0 AND ${w} AND (c.phone=? OR c.phone LIKE ? OR c.alt_phones LIKE ?)
      ORDER BY (c.phone=?) DESC, l.id DESC LIMIT 1`, ...p, phone, tail, '%' + phone.slice(-9) + '%', phone)
    if (!lead) return res.json({ found: false, phone })
    const next = one(`SELECT next_action, next_action_at FROM activities WHERE lead_id=? AND next_action_at>? ORDER BY next_action_at LIMIT 1`, lead.id, now())
    const notes = all(`SELECT a.type, a.outcome, a.notes, a.created_at, u.name user_name FROM activities a LEFT JOIN users u ON u.id=a.user_id
      WHERE a.lead_id=? AND a.type!='system' ORDER BY a.id DESC LIMIT 2`, lead.id)
    const s = one('SELECT * FROM property_shares WHERE lead_id=? ORDER BY (last_open_at IS NULL), last_open_at DESC, id DESC LIMIT 1', lead.id)
    res.json({
      found: true, phone,
      lead: { id: lead.id, name: lead.name, phone: can(req.user, 'view_phone') ? lead.phone : maskPhone(lead.phone), source: lead.source, status: lead.status,
        interest: lead.interest, property_type: lead.property_type, city: lead.city, project: lead.project, locations: lead.locations,
        budget_min: lead.budget_min, budget_max: lead.budget_max, agent_name: lead.agent_name, remarks: lead.remarks },
      next_followup: next ? { at: next.next_action_at, action: next.next_action } : lead.next_action_at > now() ? { at: lead.next_action_at, action: null } : null,
      last_notes: notes,
      property: s ? shareRow(s) : null,
    })
  })
}
