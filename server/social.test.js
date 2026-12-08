import test from 'node:test'
import { sessionFrom, auth } from './test-session.js'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { draftCaption, postChecks, staleReason } from './social.js'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const sleep = ms => new Promise(r => setTimeout(r, ms))
const port = 58500 + (process.pid % 900)

const facts = { project: 'Reva', city: 'Lahore', label: 'A #12', unit_type: 'Plot', size: 5, uom: 'marla', facing: 'Park', features: ['Corner'], status: 'Available', price: 6600000 }

test('captions come from the unit facts, checks and staleness compare with the live unit', () => {
  const c = draftCaption(facts, 'new_listing', 'en')
  assert.match(c, /5 marla Plot at Reva, Lahore/); assert.match(c, /PKR 66 lakh/); assert.match(c, /Park facing · Corner/); assert.match(c, /\{link\}/)
  assert.match(draftCaption(facts, 'open_house', 'roman'), /open house/)
  assert.match(draftCaption(facts, 'new_listing', 'ur'), /66 لاکھ/)
  const post = { caption: c, channels: '["facebook"]', snap_price: 6600000, snap_status: 'Available', code: 'ABC123' }
  assert.ok(postChecks(post, facts).every(x => x.ok))
  const sold = postChecks(post, { ...facts, status: 'Booked', price: 7000000 }).filter(x => !x.ok).map(x => x.key)
  assert.deepEqual(sold, ['available', 'price'])
  assert.ok(postChecks({ ...post, caption: 'Buy now, great plot!' }, facts).find(x => x.key === 'tracking').ok === false, 'a caption without the link fails')
  assert.equal(staleReason(post, facts), null)
  assert.equal(staleReason(post, { ...facts, status: 'On Hold' }), 'Unit is now On Hold')
  assert.equal(staleReason(post, { ...facts, price: 7000000 }), 'Price changed from PKR 66 lakh to PKR 70 lakh')
})

test('social planner: draft, approval, auto-pause, publishing, tracking and lead attribution', async t => {
  const dbPath = path.join(os.tmpdir(), `estate-centric-social-${port}.db`)
  const child = spawn(process.execPath, ['server/server.js'], { cwd: root, stdio: 'ignore',
    env: { ...process.env, DB_PATH: dbPath, TURSO_DATABASE_URL: '', TURSO_AUTH_TOKEN: '', PORT: String(port), VERCEL: '', CRON_SECRET: 'cron-secret-for-tests', GROQ_API_KEY: '' } })
  t.after(async () => { child.kill(); await sleep(300); for (const f of [dbPath, dbPath + '-wal', dbPath + '-shm']) fs.rmSync(f, { force: true }) })
  const base = `http://127.0.0.1:${port}/api`
  for (let i = 0; i < 200; i++) { try { if ((await fetch(base + '/health')).ok) break } catch {} await sleep(100) }
  const call = (m, p, tok, body, h = {}) => fetch(base + p, { method: m, redirect: 'manual', headers: { 'content-type': 'application/json', ...(tok ? { ...auth(tok) } : {}), ...h }, body: body && JSON.stringify(body) })
  const json = r => r.json()
  const login = async email => sessionFrom(await call('POST', '/login', null, { email, password: 'password123' }))
  const A = await login('admin@propcentral.local'), agent = await login('agent1@propcentral.local')

  const project = (await json(await call('GET', '/projects', A)))[0]
  const units = (await json(await call('GET', `/projects/${project.id}`, A))).units.filter(u => u.status === 'Available')
  const [u1, u2, u3] = units
  const draft = async (unit, extra = {}) => {
    const f = await json(await call('GET', `/social/unit-facts/${unit.id}`, A))
    const r = await json(await call('POST', '/social/posts', A, { unit_id: unit.id, type: 'new_listing', language: 'en', channels: ['facebook', 'instagram'], caption: f.captions.new_listing.en, ...extra }))
    return r.id
  }
  const post = async id => (await json(await call('GET', '/social/posts', A))).find(p => p.id === id)

  assert.equal((await call('POST', '/social/posts', agent, { unit_id: u1.id })).status, 403, 'agents cannot write posts')
  assert.equal((await call('GET', '/social/posts', agent)).status, 403)

  // draft -> pending -> scheduled -> published (no Facebook page connected: every channel is posted by hand)
  const id = await draft(u1)
  assert.ok((await json(await call('GET', `/social/posts/${id}/checks`, A))).every(c => c.ok))
  assert.equal((await call('POST', `/social/posts/${id}/approve`, A, {})).status, 400, 'a draft must be submitted first')
  assert.equal((await call('POST', `/social/posts/${id}/submit`, A)).status, 200)
  assert.equal((await post(id)).status, 'pending')
  assert.equal((await call('POST', `/social/posts/${id}/approve`, A, { scheduled_at: new Date(Date.now() + 864e5).toISOString() })).status, 200)
  assert.equal((await post(id)).status, 'scheduled')
  const pub = await json(await call('POST', `/social/posts/${id}/publish`, A))
  assert.deepEqual(pub.manual, ['facebook', 'instagram'])
  const published = await post(id)
  assert.equal(published.status, 'published')

  // a caption without the tracking link cannot be submitted
  const bad = await draft(u2, { caption: 'Great plot for sale, call now!' })
  const refused = await call('POST', `/social/posts/${bad}/submit`, A)
  assert.equal(refused.status, 400)
  assert.match((await json(refused)).error, /Tracking link/)

  // price change pauses a scheduled post; a hold pauses a pending one
  const priced = await draft(u2)
  await call('POST', `/social/posts/${priced}/submit`, A)
  await call('POST', `/social/posts/${priced}/approve`, A, { scheduled_at: new Date(Date.now() + 864e5).toISOString() })
  assert.equal((await call('PATCH', `/units/${u2.id}`, A, { price_override: (u2.price?.total || 5000000) + 500000 })).status, 200)
  const paused = await post(priced)
  assert.equal(paused.status, 'paused')
  assert.match(paused.pause_reason, /Price changed/)
  const held = await draft(u3)
  await call('POST', `/social/posts/${held}/submit`, A)
  const lead = (await json(await call('POST', '/leads', A, { name: 'Hold Buyer', phone: '03007770001', source: 'Walk-in' }))).lead_id
  assert.equal((await call('POST', `/units/${u3.id}/hold`, A, { lead_id: lead })).status, 200)
  assert.equal((await post(held)).pause_reason, 'Unit is now On Hold')
  // a paused post is edited and resubmitted against the new snapshot
  assert.equal((await call('PUT', `/social/posts/${priced}`, A, { type: 'price_update' })).status, 200)
  assert.equal((await call('POST', `/social/posts/${priced}/submit`, A)).status, 200)
  assert.equal((await post(priced)).status, 'pending')

  // tracking link: counts the click; with no WhatsApp number it shows the message to send
  const link = await call('GET', `/public/p/${published.code}`)
  assert.equal(link.status, 200)
  assert.match(await link.text(), new RegExp(`ref ${published.code}`))
  assert.equal((await call('GET', '/public/p/ZZZZZZ')).status, 404)

  // a website-form lead carrying the reference is credited to the post
  const key = (await json(await call('POST', '/integrations/inbound/rotate', A))).key
  const inbound = await json(await call('POST', '/inbound', null, { name: 'Social Buyer', phone: '03007770002', remarks: `Hi, I'm interested (ref ${published.code})` }, { 'x-api-key': key }))
  assert.ok(inbound.lead_id)
  const after = await post(id)
  assert.equal(after.clicks, 1)
  assert.equal(after.leads, 1)

  // cron publishes due scheduled posts
  const due = await draft(units[3])
  await call('POST', `/social/posts/${due}/submit`, A)
  await call('POST', `/social/posts/${due}/approve`, A, { scheduled_at: new Date(Date.now() - 6e4).toISOString() })
  assert.equal((await call('GET', '/cron/tick', null, null, { authorization: 'Bearer cron-secret-for-tests' })).status, 200)
  assert.equal((await post(due)).status, 'published')
  assert.equal((await call('POST', '/social/rewrite', A, { caption: 'x'.repeat(20) })).status, 503, 'no AI key: the rewrite button hides')

  // map insights: listings and buyer demand matched to a drawn area by name; the area centre is the only location given
  const ring = [[74.30, 31.50], [74.32, 31.50], [74.32, 31.52], [74.30, 31.52]]
  const area = await json(await call('POST', '/areas', A, { name: 'Gulberg Test', kind: 'Society', outline: ring }))
  assert.ok(area.id, JSON.stringify(area))
  for (const price of [10e6, 20e6]) assert.equal((await call('POST', '/listings', A, { purpose: 'Sale', property_type: 'House', price, area: 'Gulberg Test, block C', title: 'House' })).status, 200)
  await call('POST', '/leads', A, { name: 'Area Buyer', phone: '03007770003', source: 'Walk-in', locations: 'gulberg test or nearby' })
  const g = (await json(await call('GET', '/map/insights', A))).find(a => a.name === 'Gulberg Test')
  assert.deepEqual([g.listings.length, g.avg_price, g.demand], [2, 15e6, 1])
  assert.deepEqual(g.center.map(n => +n.toFixed(2)), [74.31, 31.51])
  assert.ok(!('address' in g.listings[0]), 'partner listings carry no address')
})
