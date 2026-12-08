import test from 'node:test'
import { sessionFrom, auth } from './test-session.js'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

// A new user can be added as an employee on creation, then checks in and out by scanning the daily office QR.
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const sleep = ms => new Promise(r => setTimeout(r, ms))
const port = 57600 + (process.pid % 1000)
const BOSS = { email: 'boss@checkin.test', password: 'PlatformPass123' }

test('add employee on user creation, then QR check-in and check-out', async t => {
  const dbPath = path.join(os.tmpdir(), `estate-centric-checkin-${port}.db`)
  const child = spawn(process.execPath, ['server/server.js'], { cwd: root, stdio: ['ignore', 'ignore', 'inherit'],
    env: { ...process.env, DB_PATH: dbPath, TURSO_DATABASE_URL: '', TURSO_AUTH_TOKEN: '', PORT: String(port), VERCEL: '', PLATFORM_ADMIN_EMAIL: BOSS.email, PLATFORM_ADMIN_PASSWORD: BOSS.password } })
  t.after(async () => { child.kill(); await sleep(300); for (const f of [dbPath, dbPath + '-wal', dbPath + '-shm']) fs.rmSync(f, { force: true }) })
  const base = `http://127.0.0.1:${port}/api`
  for (let i = 0; i < 200; i++) { try { if ((await fetch(base + '/health')).ok) break } catch {} await sleep(100) }
  const call = (m, p, tok, body) => fetch(base + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? auth(tok) : {}) }, body: body && JSON.stringify(body) })
  const login = async (email, password = 'password123') => sessionFrom(await call('POST', '/login', null, { email, password }))
  const A = await login('admin@propcentral.local'), boss = await login(BOSS.email, BOSS.password)
  const acct = (await (await call('GET', '/platform/accounts', boss)).json()).find(a => a.email === 'admin@propcentral.local')
  assert.equal((await call('POST', `/platform/accounts/${acct.id}/modules`, boss, { modules: ['property', 'hr', 'accounting'] })).status, 200)

  const u = await (await call('POST', '/users', A, { name: 'QR Agent', email: 'qr.agent@example.com', role: 'agent', password: 'Passw0rd12345', add_employee: '1' })).json()
  const emps = await (await call('GET', '/hr/employees', A)).json()
  assert.ok(emps.some(e => e.user_id === u.id), 'user was added as an employee')
  assert.ok((await (await call('POST', '/hr/employees/sync', A, {})).json()).added >= 1, 'sync adds the remaining users')

  const { token } = await (await call('GET', '/hr/qr', A)).json()
  const Q = await login('qr.agent@example.com', 'Passw0rd12345')
  assert.equal((await call('POST', '/hr/checkin', Q, { token: 'wrong' })).status, 400)
  assert.equal((await (await call('POST', '/hr/checkin', Q, { token })).json()).action, 'in')
  assert.equal((await (await call('POST', '/hr/checkin', Q, { token })).json()).action, 'out')
  assert.equal((await call('POST', '/hr/checkin', Q, { token })).status, 400, 'third scan is refused')

  // per-user access ticks override the role: an agent given `hr` can open HR, and loses it when unticked
  assert.equal((await call('GET', '/hr/qr', Q)).status, 403, 'agent role has no HR access by default')
  assert.equal((await call('PATCH', `/users/${u.id}`, A, { perms: ['hr'] })).status, 200)
  assert.equal((await call('GET', '/hr/qr', Q)).status, 200, 'ticked hr grants access')
  assert.equal((await call('PATCH', `/users/${u.id}`, A, { perms: ['no_such_perm'] })).status, 400)
  assert.equal((await call('PATCH', `/users/${u.id}`, Q, { perms: ['delete'] })).status, 403, 'non-admins cannot hand out access')
  assert.equal((await call('PATCH', `/users/${u.id}`, A, { perms: null })).status, 200)
  assert.equal((await call('GET', '/hr/qr', Q)).status, 403, 'reset returns to role defaults')

  // platform › CRM settings: x-act-as runs settings calls as the company's main account, and nothing else
  const as = (m, p, body, id = acct.id) => fetch(base + p, { method: m, headers: { 'content-type': 'application/json', ...auth(boss), 'x-act-as': String(id) }, body: body && JSON.stringify(body) })
  assert.equal((await call('GET', '/settings', boss)).status, 403, 'platform alone has no company settings')
  assert.equal((await as('GET', '/settings')).status, 200)
  assert.equal((await as('PUT', '/settings/sla_minutes', { value: { default: 45 } })).status, 200)
  assert.equal((await as('GET', '/tel/config')).status, 200)
  assert.equal((await (await as('GET', '/meta')).json()).me.id, acct.id, 'meta is the company main account')
  assert.equal((await as('GET', '/settings', null, u.id)).status, 404, 'only a company main account can be acted as')
  assert.equal((await as('GET', '/hr/employees')).status, 403, 'the header is ignored outside settings endpoints')
  assert.equal((await fetch(base + '/settings', { headers: { ...auth(A), 'x-act-as': String(acct.id) } })).status, 200, 'non-platform users: header ignored')

  // a ringing call from the exchange is accepted and shows on the admin's ringing list (push is sent alongside)
  const { api_key } = await (await call('GET', '/tel/config', A)).json()
  const ring = await fetch(base + '/inbound/calls', { method: 'POST', headers: { 'content-type': 'application/json', 'x-api-key': api_key }, body: JSON.stringify({ from: '03001234567', status: 'ringing' }) })
  assert.equal(ring.status, 200)
  assert.ok((await (await call('GET', '/calls/ringing', A)).json()).some(r => r.phone.endsWith('3001234567')))

  // accounting: day book opening balance and net profit per account
  const bank = await (await call('POST', '/acc/accounts', A, { name: 'Bank', kind: 'bank', opening_balance: 1000 })).json()
  const day = (n) => new Date(Date.now() + 5 * 3600e3 - n * 864e5).toISOString().slice(0, 10)
  await call('POST', '/acc/entries', A, { kind: 'income', date: day(40), account_id: bank.id, category: 'Other income', amount: 500 })
  await call('POST', '/acc/entries', A, { kind: 'expense', date: day(0), account_id: bank.id, category: 'Rent', amount: 200 })
  const led = await (await call('GET', `/acc/entries?from=${day(1)}&to=${day(0)}&account=${bank.id}`, A)).json()
  assert.equal(led.opening, 1500, 'opening = opening balance + earlier entries')
  // petty cash: top up from the bank, spend from the box; balances move and only the spend is an expense
  const petty = await (await call('POST', '/acc/accounts', A, { name: 'Petty cash', kind: 'petty', opening_balance: 0 })).json()
  assert.equal((await call('POST', '/acc/entries', A, { kind: 'transfer', date: day(0), account_id: bank.id, to_account_id: petty.id, amount: 300 })).status, 200)
  assert.equal((await call('POST', '/acc/entries', A, { kind: 'expense', date: day(0), account_id: petty.id, category: 'Office & supplies', amount: 120 })).status, 200)
  const accs = await (await call('GET', '/acc/accounts', A)).json()
  assert.equal(accs.find(a => a.id === petty.id).balance, 180)
  assert.equal(accs.find(a => a.id === bank.id).balance, 1000)
  const sum = await (await call('GET', `/acc/summary?from=${day(1)}&to=${day(0)}`, A)).json()
  assert.equal(sum.expense_total, 320, 'rent 200 + petty spend 120; the top-up is not an expense')
  assert.deepEqual(sum.by_account.find(a => a.id === bank.id), { id: bank.id, name: 'Bank', kind: 'bank', income: 0, expense: 200, net: -200 })
})
