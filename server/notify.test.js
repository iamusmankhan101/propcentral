import test from 'node:test'
import { sessionFrom, auth } from './test-session.js'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

// New leads, pipeline moves and (re)assignments reach the agent, the team lead and managers — never the person who did it.
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const sleep = ms => new Promise(r => setTimeout(r, ms))
const port = 58700 + (process.pid % 1000)

test('lead notifications: new lead, status change, reassignment', async t => {
  const dbPath = path.join(os.tmpdir(), `estate-centric-notify-${port}.db`)
  const child = spawn(process.execPath, ['server/server.js'], { cwd: root, stdio: ['ignore', 'ignore', 'inherit'],
    env: { ...process.env, DB_PATH: dbPath, TURSO_DATABASE_URL: '', TURSO_AUTH_TOKEN: '', PORT: String(port), VERCEL: '' } })
  t.after(async () => { child.kill(); await sleep(300); for (const f of [dbPath, dbPath + '-wal', dbPath + '-shm']) fs.rmSync(f, { force: true }) })
  const base = `http://127.0.0.1:${port}/api`
  for (let i = 0; i < 200; i++) { try { if ((await fetch(base + '/health')).ok) break } catch {} await sleep(100) }
  const call = (m, p, tok, body) => fetch(base + p, { method: m, headers: { 'content-type': 'application/json', ...auth(tok) }, body: body && JSON.stringify(body) })
  const login = async email => sessionFrom(await call('POST', '/login', null, { email, password: 'password123' }))
  const [admin, head, lead, a1, a2] = await Promise.all(['admin', 'head', 'lead', 'agent1', 'agent2'].map(n => login(`${n}@propcentral.local`)))
  const users = await (await call('GET', '/meta', admin)).json()
  const id = name => users.users.find(u => u.name === name).id
  const inbox = async tok => (await (await call('GET', '/notifications', tok)).json()).rows.map(r => r.text)
  const has = async (tok, re) => (await inbox(tok)).some(t => re.test(t))

  const { lead_id } = await (await call('POST', '/leads', admin, { name: 'Zain Malik', phone: '03214445566', source: 'Website', agent_id: id('Agent One') })).json()
  assert.ok(await has(a1, /^New lead assigned: Zain Malik/), 'agent hears about the assignment')
  assert.ok(!(await has(a1, /^New lead: Zain/)), 'agent is not told twice')
  for (const tok of [head, lead]) assert.ok(await has(tok, /^New lead: Zain Malik via Website → Agent One/), 'managers and team lead hear about the new lead')
  assert.ok(!(await has(admin, /Zain/)), 'the creator is not notified of their own action')

  assert.equal((await call('POST', `/leads/${lead_id}/status`, a1, { status: 'Qualified' })).status, 200)
  for (const tok of [head, lead, admin]) assert.ok(await has(tok, /^Zain Malik: New → Qualified by Agent One/), 'pipeline move reaches managers')
  assert.ok(!(await has(a1, /New → Qualified/)), 'agent who moved it is not notified')

  assert.equal((await call('POST', `/leads/${lead_id}/assign`, admin, { agent_id: id('Agent Two'), reason: 'Balance load' })).status, 200)
  assert.ok(await has(a2, /^New lead assigned: Zain Malik/))
  assert.ok(await has(a1, /^Zain Malik was reassigned to Agent Two/), 'previous agent is told')
  assert.ok(await has(head, /^Zain Malik reassigned to Agent Two/))
})
