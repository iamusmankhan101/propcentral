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
const port = 59700 + (process.pid % 1000)

test('admin sets the company currency and /meta reports it', async t => {
  const dbPath = path.join(os.tmpdir(), `estate-centric-currency-${port}.db`)
  const child = spawn(process.execPath, ['server/server.js'], { cwd: root, stdio: ['ignore', 'ignore', 'inherit'],
    env: { ...process.env, DB_PATH: dbPath, TURSO_DATABASE_URL: '', TURSO_AUTH_TOKEN: '', PORT: String(port), VERCEL: '' } })
  t.after(async () => { child.kill(); await sleep(300); for (const f of [dbPath, dbPath + '-wal', dbPath + '-shm']) fs.rmSync(f, { force: true }) })
  const base = `http://127.0.0.1:${port}/api`
  for (let i = 0; i < 200; i++) { try { if ((await fetch(base + '/health')).ok) break } catch {} await sleep(100) }
  const call = (m, p, tok, body) => fetch(base + p, { method: m, headers: { 'content-type': 'application/json', ...auth(tok) }, body: body && JSON.stringify(body) })
  const login = async email => sessionFrom(await call('POST', '/login', null, { email, password: 'password123' }))
  const [admin, agent] = await Promise.all(['admin', 'agent1'].map(n => login(`${n}@propcentral.local`)))
  assert.equal((await (await call('GET', '/meta', admin)).json()).currency, 'PKR')
  assert.equal((await call('PUT', '/currency', agent, { currency: 'AED' })).status, 403)
  assert.equal((await call('PUT', '/currency', admin, { currency: 'dirham' })).status, 400)
  assert.equal((await call('PUT', '/currency', admin, { currency: 'aed' })).status, 200)
  assert.equal((await (await call('GET', '/meta', agent)).json()).currency, 'AED')
})
