// Short-term rentals (Airbnb style): a property gets a nightly rate, guests book nights, and two bookings can never
// overlap. Each rentable property has a public link where guests see free dates and request a stay, and an iCal
// feed (.ics) that Airbnb / Booking.com / Google Calendar can subscribe to so the dates are blocked there too.

export const STAYS_SCHEMA = `
CREATE TABLE IF NOT EXISTS stay_config(property_id INTEGER PRIMARY KEY, enabled INTEGER NOT NULL DEFAULT 1, nightly_rate INTEGER NOT NULL,
  cleaning_fee INTEGER NOT NULL DEFAULT 0, max_guests INTEGER, min_nights INTEGER NOT NULL DEFAULT 1, description TEXT, token TEXT UNIQUE NOT NULL, updated_at TEXT);
CREATE TABLE IF NOT EXISTS stays(id INTEGER PRIMARY KEY, property_id INTEGER NOT NULL, guest_contact_id INTEGER NOT NULL, check_in TEXT NOT NULL, check_out TEXT NOT NULL,
  guests INTEGER, nights INTEGER NOT NULL, nightly_rate INTEGER NOT NULL, cleaning_fee INTEGER NOT NULL DEFAULT 0, total INTEGER NOT NULL, paid INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'confirmed', source TEXT, notes TEXT, created_by INTEGER, created_at TEXT NOT NULL, updated_at TEXT);
CREATE INDEX IF NOT EXISTS stays_property ON stays(property_id, check_in);
`

export const STAY_STATUSES = ['pending', 'confirmed', 'checked_in', 'checked_out', 'cancelled']
export const STAY_SOURCES = ['Direct', 'Website', 'Airbnb', 'Booking.com', 'Phone', 'WhatsApp', 'Walk-in', 'Other']
const BLOCKING = "('pending','confirmed','checked_in')" // a declined/cancelled or finished stay frees its nights
const isDate = d => /^\d{4}-\d{2}-\d{2}$/.test(d || '') && !isNaN(Date.parse(d))
const nightsBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5)

// Pure: nights and price for a stay. Checked without a database.
export function quote(cfg, check_in, check_out) {
  if (!isDate(check_in) || !isDate(check_out)) throw Object.assign(new Error('Pick check-in and check-out dates'), { status: 400 })
  const nights = nightsBetween(check_in, check_out)
  if (nights < 1) throw Object.assign(new Error('Check-out must be after check-in'), { status: 400 })
  if (nights > 365) throw Object.assign(new Error('A stay can be at most 365 nights'), { status: 400 })
  if (nights < (cfg.min_nights || 1)) throw Object.assign(new Error(`The minimum stay is ${cfg.min_nights} nights`), { status: 400 })
  return { nights, nightly_rate: cfg.nightly_rate, cleaning_fee: cfg.cleaning_fee || 0, total: nights * cfg.nightly_rate + (cfg.cleaning_fee || 0) }
}

const icsDate = d => d.replace(/-/g, '')
const icsText = s => String(s ?? '').replace(/[\\;,]/g, c => '\\' + c).replace(/\n/g, '\\n')

function helpers({ one, all, err }) {
  // Another stay on these nights, or an active long-term lease covering them: either makes the dates unavailable
  const clash = (property_id, check_in, check_out, exceptId = 0) =>
    one(`SELECT id, check_in, check_out FROM stays WHERE property_id=? AND id<>? AND status IN ${BLOCKING} AND check_in<? AND check_out>?`, property_id, exceptId, check_out, check_in)
    || one(`SELECT id, start_date check_in, end_date check_out, 'lease' kind FROM leases WHERE property_id=? AND status='active' AND start_date<? AND end_date>?`, property_id, check_out, check_in)
  const assertFree = (...a) => {
    const c = clash(...a)
    if (c) throw err(409, c.kind === 'lease' ? 'This property has an active long-term lease on those dates' : `Those dates overlap another booking (${c.check_in} → ${c.check_out})`)
  }
  const busy = (property_id, from) => all(`SELECT check_in, check_out FROM stays WHERE property_id=? AND status IN ${BLOCKING} AND check_out>? ORDER BY check_in`, property_id, from)
  return { clash, assertFree, busy }
}

// Public: the guest page and the calendar feed (no login). Registered before the login check.
export function registerStaysPublic({ app, currencyOf, crypto, one, all, run, tx, now, err, notify, overLimit, contactFor, companyOfUserId }) {
  const { assertFree, busy } = helpers({ one, all, err })
  const byToken = token => {
    const c = /^[a-f0-9]{24,64}$/.test(token || '') && one(`SELECT s.*, p.title, p.kind, p.society, p.phase, p.block, p.number, p.city, p.bedrooms, p.agent_id, p.created_by
      FROM stay_config s JOIN properties p ON p.id=s.property_id WHERE s.token=? AND s.enabled=1`, token)
    if (!c) throw err(404, 'This booking link is not valid')
    return c
  }
  const title = c => c.title || [c.society, c.phase && 'Phase ' + c.phase, c.block && 'Block ' + c.block, c.number && '#' + c.number].filter(Boolean).join(' · ') || 'Property'
  app.get('/api/public/stay/:token', (req, res) => {
    const c = byToken(req.params.token), today = new Date(Date.now() + 5 * 3600e3).toISOString().slice(0, 10)
    res.json({ currency: currencyOf(companyOfUserId(c.created_by)), title: title(c), kind: c.kind, city: c.city, bedrooms: c.bedrooms, description: c.description, nightly_rate: c.nightly_rate, cleaning_fee: c.cleaning_fee,
      max_guests: c.max_guests, min_nights: c.min_nights, booked: busy(c.property_id, today),
      photos: all(`SELECT token FROM media WHERE entity='property' AND entity_id=? AND kind='photo' ORDER BY id LIMIT 12`, c.property_id).map(m => '/api/files/' + m.token) })
  })
  app.post('/api/public/stay/:token/request', (req, res) => {
    const c = byToken(req.params.token), b = req.body
    if (overLimit('stay:' + (req.ip || ''), 10, 3600e3)) throw err(429, 'Too many requests. Try again later.')
    const q = quote(c, b.check_in, b.check_out)
    if (b.check_in < new Date(Date.now() + 5 * 3600e3).toISOString().slice(0, 10)) throw err(400, 'Check-in cannot be in the past')
    const guests = Math.max(1, Math.round(+b.guests || 1))
    if (c.max_guests && guests > c.max_guests) throw err(400, `This place sleeps at most ${c.max_guests} guests`)
    const id = tx(() => {
      assertFree(c.property_id, b.check_in, b.check_out)
      const guest = contactFor({ name: String(b.name || '').slice(0, 80), phone: b.phone, email: b.email })
      return run(`INSERT INTO stays(property_id,guest_contact_id,check_in,check_out,guests,nights,nightly_rate,cleaning_fee,total,status,source,notes,created_at)
        VALUES(?,?,?,?,?,?,?,?,?,'pending','Website',?,?)`, c.property_id, guest, b.check_in, b.check_out, guests, q.nights, q.nightly_rate, q.cleaning_fee, q.total,
      String(b.message || '').slice(0, 1000) || null, now()).lastInsertRowid
    })()
    const text = `New stay request: ${title(c)}, ${b.check_in} → ${b.check_out} (${q.nights} nights). Confirm or decline it.`
    const co = companyOfUserId(c.created_by)
    const to = new Set([c.agent_id, ...all(`SELECT id FROM users WHERE active=1 AND role='admin' AND (id=? OR owner_id=?)`, co, co).map(u => u.id)].filter(Boolean))
    for (const u of to) notify(u, text, null)
    res.json({ ok: true, id, ...q })
  })
  // iCal feed: paste the address into Airbnb › Calendar › Import calendar so booked nights are blocked there too
  app.get('/api/public/stay/:token/calendar.ics', (req, res) => {
    const c = byToken(req.params.token.replace(/\.ics$/, ''))
    const events = all(`SELECT id, check_in, check_out, status FROM stays WHERE property_id=? AND status IN ${BLOCKING} AND check_out>=date('now','-30 days')`, c.property_id)
    const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '')
    res.type('text/calendar').send(['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Estate Centric//Stays//EN', 'CALSCALE:GREGORIAN', `X-WR-CALNAME:${icsText(title(c))}`,
      ...events.flatMap(e => ['BEGIN:VEVENT', `UID:stay-${e.id}@estatecentric`, `DTSTAMP:${stamp}`, `DTSTART;VALUE=DATE:${icsDate(e.check_in)}`, `DTEND;VALUE=DATE:${icsDate(e.check_out)}`,
        `SUMMARY:${e.status === 'pending' ? 'Requested' : 'Booked'}`, 'END:VEVENT']), 'END:VCALENDAR'].join('\r\n'))
  })
}

// Signed-in: rates, bookings, the calendar across properties.
export default function registerStays({ app, crypto, one, all, run, tx, now, err, log, can, propertyFor, contactFor, contactOut, accountWhere, canEditProperty }) {
  const { assertFree } = helpers({ one, all, err })
  const base = req => (process.env.SITE_URL || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '')
  const stayFor = (id, user) => {
    const s = one('SELECT * FROM stays WHERE id=?', id)
    if (!s) throw err(404, 'Booking not found')
    return { s, p: propertyFor(s.property_id, user) }
  }
  const mayEdit = (u, p) => canEditProperty(u, p) || can(u, 'payments')
  const stayOut = (u, s) => ({ ...s, guest: contactOut(u, s.guest_contact_id), balance: s.status === 'cancelled' ? 0 : s.total - s.paid })

  app.get('/api/properties/:id/stays', (req, res) => {
    const p = propertyFor(req.params.id, req.user), cfg = one('SELECT * FROM stay_config WHERE property_id=?', p.id)
    res.json({
      config: cfg && { ...cfg, link: base(req) + '/#/stay/' + cfg.token, ics: base(req) + `/api/public/stay/${cfg.token}/calendar.ics` },
      can_edit: mayEdit(req.user, p), statuses: STAY_STATUSES, sources: STAY_SOURCES,
      stays: all('SELECT * FROM stays WHERE property_id=? ORDER BY check_in DESC LIMIT 300', p.id).map(s => stayOut(req.user, s)),
    })
  })
  app.put('/api/properties/:id/stay-config', (req, res) => {
    const p = propertyFor(req.params.id, req.user), b = req.body
    if (!canEditProperty(req.user, p)) throw err(403, 'Only the property agent or a property manager can change this')
    const rate = Math.round(+b.nightly_rate)
    if (!(rate > 0)) throw err(400, 'Enter the nightly rate')
    const v = [b.enabled === false ? 0 : 1, rate, Math.max(0, Math.round(+b.cleaning_fee || 0)), +b.max_guests > 0 ? Math.round(+b.max_guests) : null,
      Math.max(1, Math.round(+b.min_nights || 1)), String(b.description || '').slice(0, 2000) || null]
    run(`INSERT INTO stay_config(property_id,enabled,nightly_rate,cleaning_fee,max_guests,min_nights,description,token,updated_at) VALUES(?,?,?,?,?,?,?,?,?)
      ON CONFLICT(property_id) DO UPDATE SET enabled=excluded.enabled, nightly_rate=excluded.nightly_rate, cleaning_fee=excluded.cleaning_fee,
      max_guests=excluded.max_guests, min_nights=excluded.min_nights, description=excluded.description, updated_at=excluded.updated_at`,
    p.id, ...v, crypto.randomBytes(16).toString('hex'), now())
    log(req, 'stay_config', 'property', p.id, { nightly_rate: rate })
    res.json({ ok: true })
  })
  app.post('/api/properties/:id/stays', (req, res) => {
    const p = propertyFor(req.params.id, req.user), b = req.body
    if (!mayEdit(req.user, p)) throw err(403, 'You do not have permission for this')
    const cfg = one('SELECT * FROM stay_config WHERE property_id=?', p.id)
    if (!cfg) throw err(400, 'Set the nightly rate first')
    // staff may agree a different price; min nights is a rule for the public page only
    const q = quote({ ...cfg, min_nights: 1, nightly_rate: +b.nightly_rate > 0 ? Math.round(+b.nightly_rate) : cfg.nightly_rate,
      cleaning_fee: b.cleaning_fee !== undefined && b.cleaning_fee !== '' ? Math.max(0, Math.round(+b.cleaning_fee)) : cfg.cleaning_fee }, b.check_in, b.check_out)
    const source = STAY_SOURCES.includes(b.source) ? b.source : 'Direct'
    const id = tx(() => {
      assertFree(p.id, b.check_in, b.check_out)
      const guest = contactFor({ name: b.guest_name, phone: b.guest_phone, email: b.guest_email, cnic: b.guest_cnic })
      return run(`INSERT INTO stays(property_id,guest_contact_id,check_in,check_out,guests,nights,nightly_rate,cleaning_fee,total,paid,status,source,notes,created_by,created_at)
        VALUES(?,?,?,?,?,?,?,?,?,?,'confirmed',?,?,?,?)`, p.id, guest, b.check_in, b.check_out, Math.max(1, Math.round(+b.guests || 1)), q.nights, q.nightly_rate, q.cleaning_fee, q.total,
      Math.max(0, Math.round(+b.paid || 0)), source, String(b.notes || '').slice(0, 1000) || null, req.user.id, now()).lastInsertRowid
    })()
    log(req, 'create', 'stay', id, { property_id: p.id, check_in: b.check_in, check_out: b.check_out })
    res.json({ id, ...q })
  })
  app.patch('/api/stays/:id', (req, res) => {
    const { s, p } = stayFor(req.params.id, req.user), b = req.body
    if (!mayEdit(req.user, p)) throw err(403, 'You do not have permission for this')
    const f = {}
    if (b.status !== undefined) {
      if (!STAY_STATUSES.includes(b.status)) throw err(400, 'Unknown status')
      f.status = b.status
    }
    if (b.paid !== undefined) f.paid = Math.max(0, Math.round(+b.paid || 0))
    if (b.notes !== undefined) f.notes = String(b.notes || '').slice(0, 1000) || null
    if (b.check_in !== undefined || b.check_out !== undefined) {
      const ci = b.check_in ?? s.check_in, co = b.check_out ?? s.check_out
      const q = quote({ nightly_rate: s.nightly_rate, cleaning_fee: s.cleaning_fee, min_nights: 1 }, ci, co)
      Object.assign(f, { check_in: ci, check_out: co, nights: q.nights, total: q.total })
    }
    tx(() => {
      // dates changing, or a cancelled booking coming back, must still fit around the others
      if ((f.check_in || (f.status && !['cancelled', 'checked_out'].includes(f.status) && ['cancelled', 'checked_out'].includes(s.status))))
        assertFree(p.id, f.check_in ?? s.check_in, f.check_out ?? s.check_out, s.id)
      if (Object.keys(f).length) run(`UPDATE stays SET ${Object.keys(f).map(k => k + '=?')}, updated_at=? WHERE id=?`, ...Object.values(f), now(), s.id)
    })()
    log(req, 'update', 'stay', s.id, f)
    res.json({ ok: true })
  })
  // Every booking in the company between two dates (the Bookings page: arrivals, departures, who is in now)
  app.get('/api/stays', (req, res) => {
    const from = isDate(req.query.from) ? req.query.from : new Date(Date.now() + 5 * 3600e3 - 3 * 864e5).toISOString().slice(0, 10)
    const to = isDate(req.query.to) ? req.query.to : new Date(Date.parse(from) + 60 * 864e5).toISOString().slice(0, 10)
    const [where, params] = accountWhere('p', req.user)
    const rows = all(`SELECT s.*, p.title, p.society, p.phase, p.block, p.number FROM stays s JOIN properties p ON p.id=s.property_id
      WHERE ${where} AND s.check_in<? AND s.check_out>? ORDER BY s.check_in, s.id`, ...params, to, from)
    const props = all(`SELECT p.id, p.title, p.society, p.phase, p.block, p.number, c.nightly_rate FROM properties p JOIN stay_config c ON c.property_id=p.id
      WHERE c.enabled=1 AND ${where} ORDER BY p.title, p.society, p.number`, ...params)
    res.json({ from, to, properties: props, stays: rows.map(s => stayOut(req.user, s)) })
  })
}
