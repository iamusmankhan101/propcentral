import test from 'node:test'
import { sessionFrom, auth } from './test-session.js'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { quote } from './stays.js'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const sleep = ms => new Promise(r => setTimeout(r, ms))
const port = 57600 + (process.pid % 1000)
const BOSS = { email: 'boss@stays.test', password: 'PlatformPass123' }
const day = n => new Date(Date.now() + 5 * 3600e3 + n * 864e5).toISOString().slice(0, 10)

test('quote: nights × rate + cleaning, min nights, bad dates', () => {
  assert.deepEqual(quote({ nightly_rate: 10000, cleaning_fee: 2000 }, '2027-01-01', '2027-01-04'), { nights: 3, nightly_rate: 10000, cleaning_fee: 2000, total: 32000 })
  assert.throws(() => quote({ nightly_rate: 1, min_nights: 2 }, '2027-01-01', '2027-01-02'), /minimum stay is 2/)
  assert.throws(() => quote({ nightly_rate: 1 }, '2027-01-02', '2027-01-02'), /after check-in/)
})

test('stays: no double booking, lease blocks, public request + iCal, other company cannot see', async t => {
  const dbPath = path.join(os.tmpdir(), `estate-centric-stays-${port}.db`)
  const child = spawn(process.execPath, ['server/server.js'], { cwd: root, stdio: ['ignore', 'ignore', 'inherit'],
    env: { ...process.env, DB_PATH: dbPath, TURSO_DATABASE_URL: '', TURSO_AUTH_TOKEN: '', PORT: String(port), VERCEL: '', PLATFORM_ADMIN_EMAIL: BOSS.email, PLATFORM_ADMIN_PASSWORD: BOSS.password } })
  t.after(async () => { child.kill(); await sleep(300); for (const f of [dbPath, dbPath + '-wal', dbPath + '-shm']) fs.rmSync(f, { force: true }) })
  const base = `http://127.0.0.1:${port}/api`
  for (let i = 0; i < 200; i++) { try { if ((await fetch(base + '/health')).ok) break } catch {} await sleep(100) }
  const call = (m, p, tok, body) => fetch(base + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? auth(tok) : {}) }, body: body && JSON.stringify(body) })
  const login = async (email, password = 'password123') => sessionFrom(await call('POST', '/login', null, { email, password }))
  const A = await login('admin@propcentral.local')

  const { id: pid } = await (await call('POST', '/properties', A, { title: 'Gulberg Studio', kind: 'Apartment' })).json()
  assert.equal((await call('POST', `/properties/${pid}/stays`, A, { check_in: day(1), check_out: day(3), guest_name: 'X', guest_phone: '03001112222' })).status, 400, 'needs a rate first')
  assert.equal((await call('PUT', `/properties/${pid}/stay-config`, A, { nightly_rate: 12000, cleaning_fee: 3000, max_guests: 3, min_nights: 2 })).status, 200)

  const b1 = await call('POST', `/properties/${pid}/stays`, A, { check_in: day(5), check_out: day(8), guest_name: 'Hina', guest_phone: '03001112222', paid: 10000, source: 'Airbnb' })
  assert.equal(b1.status, 200)
  assert.equal((await b1.json()).total, 3 * 12000 + 3000)
  // overlapping by one night is refused; back-to-back (check-out day = next check-in) is fine
  assert.equal((await call('POST', `/properties/${pid}/stays`, A, { check_in: day(7), check_out: day(9), guest_name: 'Ali', guest_phone: '03003334444' })).status, 409)
  assert.equal((await call('POST', `/properties/${pid}/stays`, A, { check_in: day(8), check_out: day(9), guest_name: 'Ali', guest_phone: '03003334444' })).status, 200)

  const cfg = (await (await call('GET', `/properties/${pid}/stays`, A)).json()).config
  const token = cfg.link.split('/').pop()
  const pub = await (await fetch(`${base}/public/stay/${token}`)).json()
  assert.equal(pub.nightly_rate, 12000)
  assert.equal(pub.booked.length, 2)
  assert.ok(!JSON.stringify(pub).includes('Hina'), 'guests never see who booked')
  const post = body => fetch(`${base}/public/stay/${token}/request`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-requested-with': 'ec' }, body: JSON.stringify(body) })
  assert.equal((await post({ check_in: day(6), check_out: day(8), name: 'Guest', phone: '03005556666' })).status, 409, 'taken nights')
  assert.equal((await post({ check_in: day(20), check_out: day(21), name: 'Guest', phone: '03005556666' })).status, 400, 'below min nights')
  assert.equal((await post({ check_in: day(20), check_out: day(22), name: 'Guest', phone: '03005556666', guests: 9 })).status, 400, 'too many guests')
  const req = await post({ check_in: day(20), check_out: day(22), name: 'Guest', phone: '03005556666', guests: 2 })
  assert.equal(req.status, 200)
  const reqId = (await req.json()).id
  const ics = await (await fetch(`${base}/public/stay/${token}/calendar.ics`)).text()
  assert.match(ics, /BEGIN:VCALENDAR[\s\S]*DTSTART;VALUE=DATE:\d{8}[\s\S]*END:VCALENDAR/)
  assert.equal(ics.match(/BEGIN:VEVENT/g).length, 3)

  // declining frees the nights; bringing it back re-checks them
  assert.equal((await call('PATCH', `/stays/${reqId}`, A, { status: 'cancelled' })).status, 200)
  assert.equal((await call('POST', `/properties/${pid}/stays`, A, { check_in: day(20), check_out: day(22), guest_name: 'Zara', guest_phone: '03007778888' })).status, 200)
  assert.equal((await call('PATCH', `/stays/${reqId}`, A, { status: 'confirmed' })).status, 409)

  // a long-term lease blocks short stays
  const lease = await call('POST', `/properties/${pid}/leases`, A, { start_date: day(40), end_date: day(400), rent: 50000, tenant: { name: 'Tenant', phone: '03009990000' } })
  assert.equal(lease.status, 200)
  assert.equal((await call('POST', `/properties/${pid}/stays`, A, { check_in: day(45), check_out: day(47), guest_name: 'Ali', guest_phone: '03003334444' })).status, 409)

  const list = await (await call('GET', `/stays?from=${day(0)}&to=${day(30)}`, A)).json()
  assert.equal(list.stays.length, 4)
  assert.equal(list.properties.length, 1)

  // another company sees none of it
  const boss = await login(BOSS.email, BOSS.password)
  await call('POST', '/register', null, { name: 'Beta Homes', email: 'beta@stays.test', password: 'Passw0rd12345', plan: 'starter', modules: ['property'] })
  const beta = (await (await call('GET', '/platform/accounts', boss)).json()).find(a => a.email === 'beta@stays.test')
  await call('POST', `/users/${beta.id}/activate`, boss)
  const B = await login('beta@stays.test', 'Passw0rd12345')
  assert.equal((await call('GET', `/properties/${pid}/stays`, B)).status, 404)
  assert.equal((await call('PATCH', `/stays/${reqId}`, B, { status: 'cancelled' })).status, 404)
  assert.equal((await (await call('GET', '/stays', B)).json()).stays.length, 0)
})
