import test from 'node:test'
import { sessionFrom, auth } from './test-session.js'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const dbPath = path.join(os.tmpdir(), `prop-central-auth-${process.pid}.db`)
const port = 41000 + (process.pid % 5000)
const base = `http://127.0.0.1:${port}/api`
const sleep = ms => new Promise(r => setTimeout(r, ms))

const login = body => fetch(`${base}/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
const meta = token => fetch(`${base}/meta`, { headers: { ...auth(token) } })

test('each login gets its own random session id', async t => {
  const child = spawn(process.execPath, ['server/server.js'], {
    cwd: root,
    env: { ...process.env, DB_PATH: dbPath, TURSO_DATABASE_URL: '', TURSO_AUTH_TOKEN: '', PORT: String(port), VERCEL: '' },
    stdio: 'ignore',
  })
  t.after(async () => {
    child.kill()
    await sleep(300)
    for (const f of [dbPath, dbPath + '-wal', dbPath + '-shm']) fs.rmSync(f, { force: true })
  })

  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(`${base}/health`)).ok) break } catch {}
    await sleep(100)
  }

  const users = ['admin@propcentral.local', 'agent1@propcentral.local', 'agent2@propcentral.local']
  const tokens = []
  for (const email of users) for (let i = 0; i < 2; i++) {
    const r = await login({ email, password: 'password123' })
    assert.equal(r.status, 200)
    tokens.push(sessionFrom(r))
  }

  for (const token of tokens) assert.match(token, /^[a-f0-9]{64}$/, 'session id is a 256-bit hex token')
  assert.equal(new Set(tokens).size, tokens.length, 'no two logins share a session id')

  for (const token of tokens.slice(0, 2)) {
    const r = await meta(token)
    assert.equal(r.status, 200)
    assert.equal((await r.json()).me.email, users[0], 'each session resolves to its own user')
  }

  const out = await fetch(`${base}/logout`, { method: 'POST', headers: { ...auth(tokens[0]), 'content-type': 'application/json' }, body: '{}' })
  assert.equal(out.status, 200)
  assert.equal((await meta(tokens[0])).status, 401, 'signed-out session stops working')
  assert.equal((await meta(tokens[1])).status, 200, 'the user’s other session is unaffected')
})

test('sessions live in an HttpOnly cookie, are stored hashed, and can be listed and revoked', async t => {
  const p2 = port + 1, b2 = `http://127.0.0.1:${p2}/api`, db2 = dbPath + '-2'
  const child = spawn(process.execPath, ['server/server.js'], { cwd: root, stdio: 'ignore',
    env: { ...process.env, DB_PATH: db2, TURSO_DATABASE_URL: '', TURSO_AUTH_TOKEN: '', PORT: String(p2), VERCEL: '' } })
  t.after(async () => { child.kill(); await sleep(300); for (const f of [db2, db2 + '-wal', db2 + '-shm']) fs.rmSync(f, { force: true }) })
  for (let i = 0; i < 100; i++) { try { if ((await fetch(`${b2}/health`)).ok) break } catch {} await sleep(100) }
  const signIn = (email, ua = 'test-agent') => fetch(`${b2}/login`, { method: 'POST', headers: { 'content-type': 'application/json', 'user-agent': ua }, body: JSON.stringify({ email, password: 'password123' }) })
  const get = (p, sid, h = {}) => fetch(b2 + p, { headers: { ...auth(sid), ...h } })
  const send = (m, p, sid, h = auth(sid)) => fetch(b2 + p, { method: m, headers: { 'content-type': 'application/json', ...h }, body: '{}' })

  const r = await signIn('agent1@propcentral.local', 'Phone browser')
  const cookie = r.headers.getSetCookie().find(c => c.startsWith('ec_session='))
  assert.match(cookie, /HttpOnly/i); assert.match(cookie, /SameSite=Lax/i); assert.match(cookie, /Path=\//); assert.match(cookie, /Max-Age=604800/)
  assert.ok(!('token' in await r.json()), 'the session id never appears in a response body')
  const sid = sessionFrom(r)

  const { default: Database } = await import('libsql')
  const db = new Database(db2)
  const rows = db.prepare('SELECT id_hash FROM user_sessions').all()
  assert.ok(rows.length >= 1 && rows.every(x => x.id_hash !== sid), 'only the hash is stored')
  const { createHash } = await import('node:crypto')
  assert.ok(rows.some(x => x.id_hash === createHash('sha256').update(sid).digest('hex')))

  assert.equal((await fetch(`${b2}/meta`, { headers: { authorization: 'Bearer ' + sid } })).status, 401, 'a bearer header is not a session')
  assert.equal((await send('POST', '/me/2fa/email/enable', sid, { cookie: 'ec_session=' + sid })).status, 403, 'a write without the app header is refused')
  assert.equal((await get('/meta', sid)).status, 200)

  // a second device: listed, then signed out from the first
  const other = sessionFrom(await signIn('agent1@propcentral.local', 'Laptop browser'))
  const list = await (await get('/me/sessions', sid)).json()
  assert.equal(list.length, 2)
  assert.deepEqual(list.map(x => x.current).sort(), [false, true])
  assert.ok(list.every(x => !('id_hash' in x)) && list.some(x => x.user_agent === 'Laptop browser'))
  const laptop = list.find(x => !x.current)
  assert.equal((await send('DELETE', `/me/sessions/${laptop.id}`, sid)).status, 200)
  assert.equal((await get('/meta', other)).status, 401, 'the revoked device is signed out')
  assert.equal((await get('/meta', sid)).status, 200)

  // sign out everywhere else, and an admin signing a user out everywhere
  const third = sessionFrom(await signIn('agent1@propcentral.local'))
  assert.equal((await (await send('POST', '/me/sessions/revoke-others', sid)).json()).signed_out, 1)
  assert.equal((await get('/meta', third)).status, 401)
  const admin = sessionFrom(await signIn('admin@propcentral.local'))
  const agentId = (await (await get('/meta', sid)).json()).me.id
  assert.equal((await (await get(`/users/${agentId}/sessions`, admin)).json()).length, 1)
  assert.equal((await send('POST', `/users/${agentId}/sessions/revoke`, admin)).status, 200)
  assert.equal((await get('/meta', sid)).status, 401, 'an admin can sign a user out everywhere')
  assert.equal((await send('POST', `/users/${agentId}/sessions/revoke`, sid)).status, 401)

  // a session past its 7 days stops working
  const old = sessionFrom(await signIn('agent2@propcentral.local'))
  db.prepare('UPDATE user_sessions SET expires_at=? WHERE user_id=(SELECT id FROM users WHERE email=?)').run(Date.now() - 1000, 'agent2@propcentral.local')
  assert.equal((await get('/meta', old)).status, 401, 'expired sessions are refused')
  db.close()
})
