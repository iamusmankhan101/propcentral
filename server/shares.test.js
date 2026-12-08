import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { sessionFrom, auth } from './test-session.js'
import { isBot } from './shares.js'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const sleep = ms => new Promise(r => setTimeout(r, ms))
const port = 57400 + (process.pid % 900)
const PHONE_UA = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36'

test('link-preview bots are not people', () => {
  for (const ua of ['WhatsApp/2.23.20.0 A', 'facebookexternalhit/1.1', 'TelegramBot (like TwitterBot)', 'Slackbot-LinkExpanding 1.0', '']) assert.ok(isBot(ua), ua)
  assert.ok(!isBot(PHONE_UA))
})

test('property links: open tracking, live view, alerts, call lookup and ringing', async t => {
  const dbPath = path.join(os.tmpdir(), `estate-centric-shares-${port}.db`)
  const child = spawn(process.execPath, ['server/server.js'], { cwd: root, stdio: 'ignore',
    env: { ...process.env, DB_PATH: dbPath, TURSO_DATABASE_URL: '', TURSO_AUTH_TOKEN: '', PORT: String(port), VERCEL: '', SITE_URL: '', APP_URL: '' } })
  t.after(async () => { child.kill(); await sleep(300); for (const f of [dbPath, dbPath + '-wal', dbPath + '-shm']) fs.rmSync(f, { force: true }) })
  const base = `http://127.0.0.1:${port}/api`
  for (let i = 0; i < 200; i++) { try { if ((await fetch(base + '/health')).ok) break } catch {} await sleep(100) }
  const call = (m, p, sid, body, h = {}) => fetch(base + p, { method: m, redirect: 'manual', headers: { 'content-type': 'application/json', ...(sid ? auth(sid) : {}), ...h }, body: body && JSON.stringify(body) })
  const json = r => r.json()
  const login = async email => sessionFrom(await call('POST', '/login', null, { email, password: 'password123' }))
  const A = await login('admin@propcentral.local'), agent1 = await login('agent1@propcentral.local'), agent2 = await login('agent2@propcentral.local')

  const leadId = (await json(await call('POST', '/leads', agent1, { name: 'Sara Link', phone: '0300 777 1234', source: 'Walk-in', budget_max: 9000000 }))).lead_id
  const items = await json(await call('GET', '/shareables', agent1))
  const unit = items.find(i => i.kind === 'unit')
  assert.ok(unit, 'seeded project units can be sent')

  assert.equal((await call('POST', `/leads/${leadId}/shares`, agent1, { kind: 'unit', item_id: 999999 })).status, 404)
  assert.equal((await call('POST', `/leads/${leadId}/shares`, agent2, { kind: 'unit', item_id: unit.id })).status, 404, "another agent's lead")
  const sent = await json(await call('POST', `/leads/${leadId}/shares`, agent1, { kind: 'unit', item_id: unit.id }))
  assert.match(sent.link, /\/api\/public\/s\/[\w-]{22}$/)
  assert.match(sent.message, /Sara Link/)
  assert.match(sent.message, /Price: PKR/)
  const detail = await json(await call('GET', `/shareables/unit/${unit.id}`, agent1))
  assert.equal(detail.title, unit.title); assert.ok(Array.isArray(detail.materials) && Array.isArray(detail.photos)); assert.equal(detail.company_id, undefined)
  assert.equal((await call('GET', '/shareables/unit/999999', agent1)).status, 404)
  const path_ = '/public/s/' + sent.token

  // WhatsApp's preview fetch and the agent's own click are not opens
  const bot = await call('GET', path_, null, null, { 'user-agent': 'WhatsApp/2.23.20.0 A' })
  assert.equal(bot.status, 302); assert.equal(bot.headers.get('location'), '/#/s/' + sent.token)
  const own = await call('GET', path_, null, null, { 'user-agent': PHONE_UA, cookie: 'ec_session=' + agent1 })
  assert.equal(own.headers.get('location'), '/#/s/' + sent.token)
  let row = (await json(await call('GET', `/leads/${leadId}/shares`, agent1)))[0]
  assert.equal(row.opens, 0); assert.equal(row.live, false)

  // the lead opens it: counted, agent alerted, viewing now
  const open = await call('GET', path_, null, null, { 'user-agent': PHONE_UA })
  const v = +open.headers.get('location').match(/\?v=(\d+)$/)[1]
  row = (await json(await call('GET', `/leads/${leadId}/shares`, agent1)))[0]
  assert.equal(row.opens, 1); assert.equal(row.live, true)
  const alerts = async () => (await json(await call('GET', '/notifications', agent1))).rows.filter(x => /Sara Link opened/.test(x.text))
  assert.equal((await alerts()).length, 1)
  assert.equal((await json(await call('GET', '/shares/live', agent1)))[0].lead_id, leadId)

  // a second open soon after counts, but does not alert again
  await call('GET', path_, null, null, { 'user-agent': PHONE_UA })
  assert.equal((await json(await call('GET', `/leads/${leadId}/shares`, agent1)))[0].opens, 2)
  assert.equal((await alerts()).length, 1)

  // pings: public, no app header needed; a view of another link is refused
  assert.equal((await call('POST', path_ + '/ping', null, { v })).status, 200)
  assert.equal((await call('POST', path_ + '/ping', null, { v: 999999 })).status, 404)

  // the page's data has the property and the agent, nothing about the lead
  const data = await json(await call('GET', path_ + '/data'))
  assert.equal(data.title, unit.title); assert.equal(data.available, true); assert.equal(data.agent.name, 'Agent One')
  assert.ok(!JSON.stringify(data).includes('Sara') && !JSON.stringify(data).includes('7771234'))
  assert.equal((await call('GET', '/public/s/not-a-real-token-at-all/data')).status, 404)

  // who is calling: any spelling of the number finds the lead, with the property they looked at
  for (const p of ['+92 300 7771234', '03007771234', '00923007771234']) {
    const c = await json(await call('GET', '/calls/lookup?phone=' + encodeURIComponent(p), agent1))
    assert.equal(c.found, true, p); assert.equal(c.lead.id, leadId); assert.equal(c.property.title, unit.title); assert.equal(c.property.opens, 2)
  }
  assert.equal((await json(await call('GET', '/calls/lookup?phone=03009990000', agent1))).found, false)
  assert.equal((await json(await call('GET', '/calls/lookup?phone=03007771234', agent2))).found, false, 'outside my leads')

  // the phone exchange reports a ringing call: the agent's screen picks it up
  await call('PATCH', '/users/' + (await json(await call('GET', '/meta', agent1))).me.id, A, { extension: '201' })
  const key = (await json(await call('GET', '/tel/config', A))).api_key
  const ring = await json(await call('POST', '/inbound/calls', null, { from: '03007771234', extension: '201', status: 'ringing' }, { 'x-api-key': key }))
  assert.equal(ring.ringing, true)
  const rings = await json(await call('GET', '/calls/ringing', agent1))
  assert.equal(rings[0].phone, '923007771234')
  assert.equal((await json(await call('GET', '/calls/ringing', agent2))).length, 0)
})
