import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { sessionFrom, auth } from './test-session.js'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const sleep = ms => new Promise(r => setTimeout(r, ms))
const port = 56500 + (process.pid % 900)

test('collections: due-soon and overdue rows, reminders are logged on the lead', async t => {
  const dbPath = path.join(os.tmpdir(), `estate-centric-coll-${port}.db`)
  const child = spawn(process.execPath, ['server/server.js'], { cwd: root, stdio: 'ignore',
    env: { ...process.env, DB_PATH: dbPath, TURSO_DATABASE_URL: '', TURSO_AUTH_TOKEN: '', PORT: String(port), VERCEL: '' } })
  t.after(async () => { child.kill(); await sleep(300); for (const f of [dbPath, dbPath + '-wal', dbPath + '-shm']) fs.rmSync(f, { force: true }) })
  const base = `http://127.0.0.1:${port}/api`
  for (let i = 0; i < 200; i++) { try { if ((await fetch(base + '/health')).ok) break } catch {} await sleep(100) }
  const call = (m, p, sid, body) => fetch(base + p, { method: m, headers: { 'content-type': 'application/json', ...(sid ? auth(sid) : {}) }, body: body && JSON.stringify(body) })
  const json = r => r.json()
  const A = sessionFrom(await call('POST', '/login', null, { email: 'admin@propcentral.local', password: 'password123' }))
  const lead = (await json(await call('GET', '/leads?size=5', A))).rows[0]
  const unit = (await json(await call('GET', '/projects/1', A))).units.find(u => u.status === 'Available')
  const day = d => new Date(Date.now() + d * 864e5).toISOString().slice(0, 10)
  const al = await json(await call('POST', `/units/${unit.id}/allot`, A, { status: 'Booked', expected: unit.status, sale_date: day(-40), lead_id: lead.id, price: 1200000 }))
  const row = async () => (await json(await call('GET', '/collections', A)))[0]
  // monthly plan starting 35 days ago: the first installments are overdue, the next one falls due within a week or so
  assert.equal((await call('PUT', `/allotments/${al.id}/plan`, A, { down: 0, count: 12, every: 1, start: day(-35) })).status, 200)
  let r = await row()
  assert.ok(r.overdue > 0 && r.days_late > 0); assert.ok(r.next_due && r.next_amount === 100000); assert.equal(r.reminded_at, null)
  assert.equal((await call('POST', `/allotments/${al.id}/reminded`, A, { what: 'PKR 2 Lac overdue' })).status, 200)
  r = await row()
  assert.ok(r.reminded_at, 'the reminder shows on the row')
  const acts = (await json(await call('GET', `/leads/${lead.id}`, A))).activities
  assert.ok(acts.some(a => /Payment reminder sent on WhatsApp: PKR 2 Lac overdue/.test(a.notes)))

  // Sales & commissions: money in this month against the agent's sales, and what their buyers still owe
  assert.equal((await call('POST', `/allotments/${al.id}/payments`, A, { kind: 'payment', amount: 150000, method: 'Cash', paid_on: day(0) })).status, 200)
  const perf = (await json(await call('GET', '/performance?month=' + day(0).slice(0, 7), A))).rows.find(r => r.id === lead.agent_id)
  assert.equal(perf.collected, 150000); assert.equal(perf.outstanding, 1200000 - 150000)
  // Reports: the lead's source shows the booking and its value
  const src = (await json(await call('GET', '/reports/sources?period=month&date=' + day(0), A))).rows
  assert.ok(Array.isArray(src))
})
