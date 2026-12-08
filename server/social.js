// Social planner: posts built from a unit's stored facts, approved against the live price and status, published to the
// company's Facebook Page (Instagram / WhatsApp are posted by hand and marked), and tracked back to the leads they bring.
//
// A post is approved against a snapshot of its unit's status and price. If either changes before it goes out, the post
// pauses itself with the reason, so a sold unit or an old price is never advertised. Every post carries a tracking link
// (/api/public/p/<code>) that opens WhatsApp with "ref <code>"; leads whose first message or form carries the code count
// towards the post, with their visits and bookings.

export const SOCIAL_SCHEMA = `
CREATE TABLE IF NOT EXISTS social_posts(id INTEGER PRIMARY KEY, company_id INTEGER NOT NULL, project_id INTEGER, unit_id INTEGER, type TEXT NOT NULL,
  channels TEXT NOT NULL DEFAULT '[]', language TEXT NOT NULL DEFAULT 'en', caption TEXT NOT NULL DEFAULT '', media_token TEXT, scheduled_at TEXT,
  status TEXT NOT NULL DEFAULT 'draft', code TEXT UNIQUE NOT NULL, snap_status TEXT, snap_price INTEGER, pause_reason TEXT, review_note TEXT,
  created_by INTEGER, approved_by INTEGER, approved_at TEXT, published_at TEXT, fb_post_id TEXT, clicks INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL, updated_at TEXT);
CREATE INDEX IF NOT EXISTS social_posts_company ON social_posts(company_id, status);
`

export const POST_TYPES = ['new_listing', 'price_update', 'open_house', 'last_units']
export const CHANNELS = ['facebook', 'instagram', 'whatsapp']
export const LANGUAGES = ['en', 'ur', 'roman']
const EDITABLE = ['draft', 'rejected', 'paused']
const fmtPkr = n => (n >= 1e7 ? `${+(n / 1e7).toFixed(2)} crore` : n >= 1e5 ? `${+(n / 1e5).toFixed(1)} lakh` : Number(n).toLocaleString('en-PK'))

// Default caption per type and language, from the unit's facts only. Pure, checked in social.test.js.
export function draftCaption(f, type = 'new_listing', language = 'en') {
  const size = f.size ? `${+f.size} ${f.uom}` : ''
  const what = [size, f.unit_type].filter(Boolean).join(' ')
  const extras = [f.facing && `${f.facing} facing`, ...(f.features || [])].filter(Boolean)
  const price = f.price ? (language === 'ur' ? fmtPkr(f.price).replace(' crore', ' کروڑ').replace(' lakh', ' لاکھ') : fmtPkr(f.price)) : null
  const L = {
    en: {
      new_listing: `New: ${what} at ${f.project}${f.city ? ', ' + f.city : ''}.`, price_update: `Price update: ${what} at ${f.project}.`,
      open_house: `Open house this weekend: visit ${what} at ${f.project}.`, last_units: `Last units left at ${f.project}: ${what}.`,
      unit: `Unit ${f.label}`, price: `Price: PKR ${price}`, cta: 'Message us on WhatsApp for details and a site visit:',
    },
    roman: {
      new_listing: `Naya: ${what}, ${f.project}${f.city ? ', ' + f.city : ''} mein.`, price_update: `Nayi qeemat: ${what}, ${f.project}.`,
      open_house: `Is weekend open house: ${what}, ${f.project} dekhne aayen.`, last_units: `${f.project} mein aakhri units: ${what}.`,
      unit: `Unit ${f.label}`, price: `Qeemat: PKR ${price}`, cta: 'Tafseelat aur site visit ke liye WhatsApp karein:',
    },
    ur: {
      new_listing: `نیا: ${f.project}${f.city ? '، ' + f.city : ''} میں ${what}۔`, price_update: `نئی قیمت: ${f.project} میں ${what}۔`,
      open_house: `اس ہفتے اوپن ہاؤس: ${f.project} میں ${what} دیکھنے آئیں۔`, last_units: `${f.project} میں آخری یونٹس: ${what}۔`,
      unit: `یونٹ ${f.label}`, price: `قیمت: ${price} روپے`, cta: 'تفصیلات اور سائٹ وزٹ کے لیے واٹس ایپ کریں:',
    },
  }[language] || {}
  return [L[type] || L.new_listing, L.unit, extras.length ? extras.join(' · ') : null, price ? L.price : null, '', `${L.cta} {link}`].filter(x => x !== null).join('\n')
}

// Checks run before submit, approval and publishing. Pure: `facts` is the unit as it is now.
export function postChecks(post, facts) {
  const caption = post.caption || ''
  return [
    { key: 'unit', label: 'Unit chosen', ok: !!facts },
    { key: 'available', label: 'Unit is available', ok: !!facts && facts.status === 'Available', detail: facts && facts.status !== 'Available' ? `Unit is ${facts.status}` : null },
    { key: 'price', label: 'Price matches the live price list', ok: !!facts && (post.snap_price == null || post.snap_price === facts.price),
      detail: facts && post.snap_price != null && post.snap_price !== facts.price ? `Was PKR ${fmtPkr(post.snap_price)}, now PKR ${fmtPkr(facts.price)}` : null },
    { key: 'caption', label: 'Caption written', ok: caption.trim().length >= 10 },
    { key: 'tracking', label: 'Tracking link in the caption', ok: caption.includes('{link}') || caption.includes('/api/public/p/' + post.code) },
    { key: 'channel', label: 'At least one channel', ok: JSON.parse(post.channels || '[]').length > 0 },
  ]
}

// Why a submitted or scheduled post must stop: its unit changed since the snapshot. Pure.
export function staleReason(post, facts) {
  if (!facts) return 'The unit was removed'
  if (post.snap_status && facts.status !== post.snap_status) return `Unit is now ${facts.status}`
  if (post.snap_price != null && facts.price !== post.snap_price) return `Price changed from PKR ${fmtPkr(post.snap_price)} to PKR ${fmtPkr(facts.price)}`
  return null
}

// Public tracking link (no login): registered before the session middleware. Counts the click, then opens WhatsApp with the post's reference.
export function registerSocialPublic({ app, one, run, waNumberOf }) {
  app.get('/api/public/p/:code', (req, res) => {
    const code = String(req.params.code || '').toUpperCase()
    const p = /^[A-Z0-9]{6}$/.test(code) && one('SELECT p.*, pr.name project, un.phase, un.block, un.street, un.unit_no FROM social_posts p LEFT JOIN projects pr ON pr.id=p.project_id LEFT JOIN units un ON un.id=p.unit_id WHERE p.code=?', code)
    if (!p) return res.status(404).type('text').send('This link has expired.')
    run('UPDATE social_posts SET clicks=clicks+1 WHERE id=?', p.id)
    const label = [p.phase, p.block, p.street].filter(Boolean).join(' / ') + ' #' + p.unit_no
    const text = `Hi, I'm interested in ${label}, ${p.project} (ref ${p.code})`
    const number = String(waNumberOf(p.company_id) || '').replace(/\D/g, '')
    if (number) return res.redirect(302, `https://wa.me/${number}?text=${encodeURIComponent(text)}`)
    res.type('text').send(`${p.project} — ${label}\n\nTo ask about this property, send this message to our sales team:\n"${text}"`)
  })

}

export default function registerSocial({ app, crypto, one, all, run, now, err, guard, log, notify, can, coOf, projectRow, pricedUnits, fbConf, graph, defaultCompanyId, waNumberOf }) {
  const newCode = () => Array.from(crypto.randomBytes(6), b => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[b % 32]).join('')
  // SITE_URL first: behind a proxy the request host is the API's own address, not the one buyers can open
  const linkOf = (req, code) => `${process.env.SITE_URL || process.env.APP_URL || (req ? `${req.protocol}://${req.get('host')}` : 'https://app.estatecentric.com')}/api/public/p/${code}`
  const withLink = (caption, req, code) => caption.replaceAll('{link}', linkOf(req, code))

  // The unit as it is now: facts for the caption and the checks (project access is checked by projectRow)
  function factsOf(unitId, user) {
    const un = unitId && one('SELECT project_id FROM units WHERE id=?', unitId)
    if (!un) return null
    const p = projectRow(un.project_id, user)
    const u = pricedUnits(p, 'un.id=?', unitId)[0]
    if (!u) return null
    return { unit_id: u.id, project_id: p.id, project: p.name, city: p.city, label: [u.phase, u.block, u.street].filter(Boolean).join(' / ') + ' #' + u.unit_no,
      unit_type: u.unit_type, size: u.size, uom: u.uom, facing: u.facing, features: Array.isArray(u.features) ? u.features : String(u.features || '').split(',').map(x => x.trim()).filter(Boolean),
      status: u.status, price: u.price?.total ?? null }
  }
  const postOf = (u, id) => {
    const p = one('SELECT * FROM social_posts WHERE id=? AND company_id=?', id, coOf(u))
    if (!p) throw err(404, 'Post not found')
    return p
  }
  const mayEdit = (u, p) => p.created_by === u.id || can(u, 'approve_posts')
  const anyPlanner = (req, _res, next) => (can(req.user, 'social') || can(req.user, 'approve_posts') ? next() : next(err(403, 'You do not have permission for this')))

  // Pause submitted / scheduled posts whose unit changed. Runs on every list load, before publishing and on the cron tick.
  function pauseStale(companyId) {
    const live = all(`SELECT * FROM social_posts WHERE status IN ('pending','scheduled')${companyId ? ' AND company_id=?' : ''}`, ...(companyId ? [companyId] : []))
    for (const p of live) {
      const creator = one('SELECT * FROM users WHERE id=?', p.created_by)
      let facts = null
      try { facts = creator && factsOf(p.unit_id, creator) } catch { facts = null }
      const reason = staleReason(p, facts)
      if (!reason) continue
      run(`UPDATE social_posts SET status='paused', pause_reason=?, updated_at=? WHERE id=? AND status IN ('pending','scheduled')`, reason, now(), p.id)
      if (p.created_by) notify(p.created_by, `Post paused: ${reason}. Edit and resubmit it in the Social planner.`, null)
    }
  }

  async function publish(p, req) {
    const facts = factsOf(p.unit_id, one('SELECT * FROM users WHERE id=?', p.created_by) || req?.user)
    const reason = staleReason(p, facts)
    if (reason) {
      run(`UPDATE social_posts SET status='paused', pause_reason=?, updated_at=? WHERE id=?`, reason, now(), p.id)
      throw err(409, `Paused before publishing: ${reason}`)
    }
    const channels = JSON.parse(p.channels)
    let fbId = null
    const fb = fbConf()
    if (channels.includes('facebook') && fb.page_id && fb.page_token && p.company_id === defaultCompanyId()) {
      const text = withLink(p.caption, req, p.code)
      const d = await graph(`${fb.page_id}/feed`, { message: text, link: linkOf(req, p.code), access_token: fb.page_token }, 'POST')
      fbId = d.id || null
    }
    run(`UPDATE social_posts SET status='published', published_at=?, fb_post_id=COALESCE(?, fb_post_id), updated_at=? WHERE id=?`, now(), fbId, now(), p.id)
    return { fb_post_id: fbId, manual: channels.filter(c => c !== 'facebook' || !fbId) }
  }

  // Cron: pause stale posts, then publish the scheduled ones that are due
  async function tick() {
    pauseStale()
    for (const p of all(`SELECT * FROM social_posts WHERE status='scheduled' AND scheduled_at<=?`, now())) {
      try {
        const r = await publish(p, null)
        if (r.manual.length && p.created_by) notify(p.created_by, `Time to post on ${r.manual.join(' and ')}: open the Social planner, copy the caption and mark it published.`, null)
      } catch (e) { if (p.created_by) notify(p.created_by, `A scheduled post could not go out: ${e.message}`, null) }
    }
  }

  // A lead whose first message or form carries "ref CODE" is credited to that post (same company only)
  function attribute(leadId, text, companyId) {
    const code = String(text || '').toUpperCase().match(/\bREF[\s:#-]*([A-Z0-9]{6})\b/)?.[1]
    if (!code || !leadId) return
    const p = one('SELECT id FROM social_posts WHERE code=? AND company_id=?', code, companyId)
    if (p) run(`UPDATE leads SET post_id=?, campaign=COALESCE(campaign, ?) WHERE id=? AND post_id IS NULL`, p.id, 'Social: ' + code, leadId)
  }

  const stats = `(SELECT count(*) FROM leads l WHERE l.post_id=p.id AND l.deleted=0) leads,
    (SELECT count(*) FROM visits v JOIN leads l ON l.id=v.lead_id WHERE l.post_id=p.id AND l.deleted=0) visits,
    (SELECT count(*) FROM allotments a JOIN leads l ON l.id=a.lead_id WHERE l.post_id=p.id AND a.status='active') bookings`
  const shape = (p, req) => ({ ...p, channels: JSON.parse(p.channels), link: linkOf(req, p.code) })

  app.get('/api/social/posts', anyPlanner, (req, res) => {
    const co = coOf(req.user)
    pauseStale(co)
    const month = /^\d{4}-\d{2}$/.test(req.query.month || '') ? req.query.month : now().slice(0, 7)
    res.json(all(`SELECT p.*, pr.name project, un.phase, un.block, un.street, un.unit_no, cu.name created_by_name, au.name approved_by_name, ${stats}
      FROM social_posts p LEFT JOIN projects pr ON pr.id=p.project_id LEFT JOIN units un ON un.id=p.unit_id
      LEFT JOIN users cu ON cu.id=p.created_by LEFT JOIN users au ON au.id=p.approved_by
      WHERE p.company_id=? AND (substr(COALESCE(p.scheduled_at, p.published_at, p.created_at),1,7)=? OR p.status IN ('pending','paused','rejected','draft') OR p.status='published')
      ORDER BY COALESCE(p.scheduled_at, p.published_at, p.created_at)`, co, month).map(p => shape(p, req)))
  })

  app.get('/api/social/unit-facts/:unitId', anyPlanner, (req, res) => {
    const f = factsOf(+req.params.unitId, req.user)
    if (!f) throw err(404, 'Unit not found')
    res.json({ facts: f, captions: Object.fromEntries(POST_TYPES.map(t => [t, Object.fromEntries(LANGUAGES.map(l => [l, draftCaption(f, t, l)]))])) })
  })

  const clean = b => {
    const channels = (Array.isArray(b.channels) ? b.channels : []).filter(c => CHANNELS.includes(c))
    if (b.type && !POST_TYPES.includes(b.type)) throw err(400, 'Unknown post type')
    if (b.language && !LANGUAGES.includes(b.language)) throw err(400, 'Unknown language')
    if (b.caption != null && String(b.caption).length > 3000) throw err(400, 'Caption is too long (max 3,000 characters)')
    if (b.scheduled_at && isNaN(Date.parse(b.scheduled_at))) throw err(400, 'Pick a valid date and time')
    if (b.media_token != null && b.media_token !== '' && !/^[a-f0-9]{16,64}$/.test(String(b.media_token))) throw err(400, 'Bad image')
    return { type: b.type || 'new_listing', language: b.language || 'en', caption: String(b.caption ?? ''), channels: JSON.stringify(channels),
      scheduled_at: b.scheduled_at ? new Date(b.scheduled_at).toISOString() : null, media_token: b.media_token || null }
  }

  app.post('/api/social/posts', guard('social'), (req, res) => {
    const f = factsOf(+req.body.unit_id, req.user)
    if (!f) throw err(400, 'Pick a unit')
    const c = clean(req.body), t = now()
    const id = run(`INSERT INTO social_posts(company_id,project_id,unit_id,type,channels,language,caption,media_token,scheduled_at,status,code,created_by,created_at,updated_at)
      VALUES(?,?,?,?,?,?,?,?,?,'draft',?,?,?,?)`, coOf(req.user), f.project_id, f.unit_id, c.type, c.channels, c.language, c.caption, c.media_token, c.scheduled_at, newCode(), req.user.id, t, t).lastInsertRowid
    log(req, 'create', 'social_post', id)
    res.json({ id })
  })

  app.put('/api/social/posts/:id', anyPlanner, (req, res) => {
    const p = postOf(req.user, req.params.id)
    if (!mayEdit(req.user, p)) throw err(403, 'Only the author or an approver can edit this post')
    if (!EDITABLE.includes(p.status)) throw err(400, 'Only drafts, rejected and paused posts can be edited')
    let unit = p.unit_id, project = p.project_id
    if (req.body.unit_id && +req.body.unit_id !== p.unit_id) {
      const f = factsOf(+req.body.unit_id, req.user)
      if (!f) throw err(400, 'Pick a unit')
      unit = f.unit_id; project = f.project_id
    }
    const c = clean({ ...shape(p), ...req.body })
    run(`UPDATE social_posts SET unit_id=?, project_id=?, type=?, channels=?, language=?, caption=?, media_token=?, scheduled_at=?, updated_at=? WHERE id=?`,
      unit, project, c.type, c.channels, c.language, c.caption, c.media_token, c.scheduled_at, now(), p.id)
    res.json({ ok: true })
  })

  app.get('/api/social/posts/:id/checks', anyPlanner, (req, res) => {
    const p = postOf(req.user, req.params.id)
    res.json(postChecks(p, factsOf(p.unit_id, req.user)))
  })

  const mustPass = (p, facts) => {
    const failed = postChecks(p, facts).filter(c => !c.ok)
    if (failed.length) throw err(400, 'Fix these first: ' + failed.map(c => c.detail || c.label).join('; '))
  }

  app.post('/api/social/posts/:id/submit', anyPlanner, (req, res) => {
    const p = postOf(req.user, req.params.id)
    if (!mayEdit(req.user, p)) throw err(403, 'Only the author or an approver can submit this post')
    if (!EDITABLE.includes(p.status)) throw err(400, 'This post was already submitted')
    const facts = factsOf(p.unit_id, req.user)
    mustPass({ ...p, snap_price: null }, facts) // the snapshot is taken now
    run(`UPDATE social_posts SET status='pending', snap_status=?, snap_price=?, pause_reason=NULL, review_note=NULL, updated_at=? WHERE id=?`, facts.status, facts.price, now(), p.id)
    for (const u of all('SELECT * FROM users WHERE active=1 AND (id=? OR owner_id=?)', coOf(req.user), coOf(req.user)))
      if (u.id !== req.user.id && can(u, 'approve_posts')) notify(u.id, `A social post is waiting for approval (${facts.project} ${facts.label}).`, null)
    log(req, 'submit', 'social_post', p.id)
    res.json({ ok: true })
  })

  app.post('/api/social/posts/:id/approve', guard('approve_posts'), (req, res) => {
    const p = postOf(req.user, req.params.id)
    if (p.status !== 'pending') throw err(400, 'Only posts waiting for approval can be approved')
    mustPass(p, factsOf(p.unit_id, req.user))
    const at = req.body.scheduled_at ? new Date(req.body.scheduled_at) : p.scheduled_at ? new Date(p.scheduled_at) : new Date()
    if (isNaN(at)) throw err(400, 'Pick a valid date and time')
    run(`UPDATE social_posts SET status='scheduled', scheduled_at=?, approved_by=?, approved_at=?, updated_at=? WHERE id=?`, at.toISOString(), req.user.id, now(), now(), p.id)
    if (p.created_by !== req.user.id) notify(p.created_by, `Your social post was approved for ${at.toISOString().slice(0, 16).replace('T', ' ')}.`, null)
    log(req, 'approve', 'social_post', p.id)
    res.json({ ok: true })
  })

  app.post('/api/social/posts/:id/reject', guard('approve_posts'), (req, res) => {
    const p = postOf(req.user, req.params.id)
    if (!['pending', 'scheduled'].includes(p.status)) throw err(400, 'Only posts waiting for approval or scheduled can be sent back')
    const note = String(req.body.note || '').trim().slice(0, 500)
    if (!note) throw err(400, 'Say what to change')
    run(`UPDATE social_posts SET status='rejected', review_note=?, updated_at=? WHERE id=?`, note, now(), p.id)
    if (p.created_by !== req.user.id) notify(p.created_by, `Your social post needs changes: ${note}`, null)
    log(req, 'reject', 'social_post', p.id, { note })
    res.json({ ok: true })
  })

  app.post('/api/social/posts/:id/publish', guard('approve_posts'), async (req, res) => {
    const p = postOf(req.user, req.params.id)
    if (p.status !== 'scheduled') throw err(400, 'Approve the post before publishing it')
    const r = await publish(p, req)
    log(req, 'publish', 'social_post', p.id, r)
    res.json(r)
  })

  // Instagram / WhatsApp: posted by hand from the copied caption, then marked here
  app.post('/api/social/posts/:id/mark-published', anyPlanner, (req, res) => {
    const p = postOf(req.user, req.params.id)
    if (!mayEdit(req.user, p)) throw err(403, 'Only the author or an approver can mark this post')
    if (!['scheduled', 'published'].includes(p.status)) throw err(400, 'Approve the post first')
    run(`UPDATE social_posts SET status='published', published_at=COALESCE(published_at, ?), updated_at=? WHERE id=?`, now(), now(), p.id)
    log(req, 'mark_published', 'social_post', p.id)
    res.json({ ok: true })
  })

  app.delete('/api/social/posts/:id', anyPlanner, (req, res) => {
    const p = postOf(req.user, req.params.id)
    if (!mayEdit(req.user, p)) throw err(403, 'Only the author or an approver can delete this post')
    if (p.status === 'published') throw err(400, 'A published post stays on record')
    run('DELETE FROM social_posts WHERE id=?', p.id)
    log(req, 'delete', 'social_post', p.id)
    res.json({ ok: true })
  })

  // AI rewrite through the same Groq account as the assistant. 503 when no key is set, so the button hides.
  app.post('/api/social/rewrite', anyPlanner, async (req, res) => {
    const key = process.env.GROQ_API_KEY
    if (!key) throw err(503, 'AI rewrite is not configured (GROQ_API_KEY)')
    const caption = String(req.body.caption || '').slice(0, 3000)
    if (caption.trim().length < 10) throw err(400, 'Write or generate a caption first')
    const lang = { en: 'English', ur: 'Urdu in Urdu script', roman: 'Roman Urdu (Urdu in Latin letters)' }[req.body.language] || 'English'
    const tone = ['friendly', 'premium', 'urgent', 'short'].includes(req.body.tone) ? req.body.tone : 'friendly'
    let r
    try {
      r = await fetch(`${process.env.GROQ_BASE_URL || 'https://api.groq.com/openai/v1'}/chat/completions`, {
        method: 'POST', headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' }, signal: AbortSignal.timeout(30e3),
        body: JSON.stringify({ model: process.env.GROQ_MODEL || 'openai/gpt-oss-120b', temperature: 0.6, max_tokens: 800, messages: [
          { role: 'system', content: `You rewrite real-estate social media captions in ${lang}, ${tone} tone. Keep every fact exactly as given (project, unit, size, price, features). Do not invent facts, amenities or discounts. Keep the {link} placeholder exactly once. Reply with the caption only.` },
          { role: 'user', content: caption },
        ] }),
      })
    } catch (e) { throw err(502, 'Could not reach the AI service: ' + e.message) }
    const d = await r.json().catch(() => ({}))
    let out = String(d.choices?.[0]?.message?.content || '').trim()
    if (!r.ok || !out) throw err(502, 'The AI service did not answer. Try again.')
    if (!out.includes('{link}')) out += '\n\n{link}'
    res.json({ caption: out })
  })

  return { tick, attribute, pauseStale }
}
