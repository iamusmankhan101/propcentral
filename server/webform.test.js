import test from 'node:test'
import { sessionFrom, auth } from './test-session.js'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const sleep = ms => new Promise(r => setTimeout(r, ms))
const port = 52000 + (process.pid % 2000)

test('website form URL: WordPress-style urlencoded post, JSON post, bad key', async t => {
  const dbPath = path.join(os.tmpdir(), `prop-central-webform-${port}.db`)
  const child = spawn(process.execPath, ['server/server.js'], { cwd: root, stdio: 'ignore',
    env: { ...process.env, DB_PATH: dbPath, TURSO_DATABASE_URL: '', TURSO_AUTH_TOKEN: '', PORT: String(port), VERCEL: '' } })
  t.after(async () => { child.kill(); await sleep(300); for (const f of [dbPath, dbPath + '-wal', dbPath + '-shm']) fs.rmSync(f, { force: true }) })
  const base = `http://127.0.0.1:${port}/api`
  for (let i = 0; i < 100; i++) { try { if ((await fetch(`${base}/health`)).ok) break } catch {} await sleep(100) }
  const admin = await fetch(base + '/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'admin@propcentral.local', password: 'password123' }) }).then(sessionFrom)
  const { url } = await (await fetch(base + '/integrations/form', { headers: auth(admin) })).json()
  const key = url.split('/').pop()

  // Contact Form 7 field names, plain HTML form post that expects a redirect back
  const r1 = await fetch(`${base}/inbound/form/${key}`, { method: 'POST', redirect: 'manual',
    headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'text/html', referer: 'https://site.example/contact' },
    body: new URLSearchParams({ 'your-name': 'Sana Khan', 'your-tel': '0300-7654321', 'your-message': 'Need 5 marla', 'plot-size': '5 marla' }) })
  assert.equal(r1.status, 303)
  assert.equal(r1.headers.get('location'), 'https://site.example/contact?sent=1')

  const r2 = await (await fetch(`${base}/inbound/form/${key}`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ fields: { name: { value: 'Omar' }, phone: { value: '03111234567' } } }) })).json()
  assert.ok(r2.ok && r2.lead_id)

  assert.equal((await fetch(`${base}/inbound/form/nope-nope-nope-nope`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status, 401)

  const leads = await (await fetch(base + '/leads?q=Sana', { headers: auth(admin) })).json()
  const sana = (leads.rows || leads).find(l => l.name === 'Sana Khan')
  assert.ok(sana, 'urlencoded lead was created')
  const full = await (await fetch(base + '/leads/' + sana.id, { headers: auth(admin) })).json()
  assert.match(full.lead?.remarks ?? full.remarks, /Need 5 marla[\s\S]*plot-size: 5 marla/)
})
