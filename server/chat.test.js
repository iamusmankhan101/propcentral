import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import http from 'node:http'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { sessionFrom, auth } from './test-session.js'
import { eventsOf, textOf } from './chat.js'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const sleep = ms => new Promise(r => setTimeout(r, ms))
const port = 63000 + (process.pid % 1000), fakePort = 64000 + (process.pid % 1000)

test('Messenger and Instagram webhook events are read from the shapes Meta sends', () => {
  assert.equal(textOf({ text: 'hi' }), 'hi')
  assert.equal(textOf({ attachments: [{ type: 'image' }] }), '[image]')
  const ev = eventsOf({ object: 'instagram', entry: [{ messaging: [
    { sender: { id: '111' }, recipient: { id: 'PAGE' }, timestamp: 0, message: { mid: 'm1', text: 'hello' } },
    { sender: { id: 'PAGE' }, recipient: { id: '111' }, timestamp: 0, message: { mid: 'm2', text: 'hi back', is_echo: true } },
    { sender: { id: '111' }, recipient: { id: 'PAGE' }, read: { mid: 'm2' } },
  ] }] })
  assert.deepEqual(ev.map(e => [e.channel, e.psid, e.direction, e.text]), [['instagram', '111', 'in', 'hello'], ['instagram', '111', 'out', 'hi back']])
  assert.deepEqual(eventsOf({ object: 'whatsapp_business_account', entry: [] }), [])
})

test('Chat: a Messenger message lands in the inbox, is scoped to its agent, and can be answered', async t => {
  const sent = []
  const fake = http.createServer((req, res) => {
    sent.push({ method: req.method, url: req.url })
    res.setHeader('content-type', 'application/json')
    if (req.url.includes('/me/messages')) return res.end(JSON.stringify({ recipient_id: '5550001112223334', message_id: 'm_OUT1' }))
    res.end(JSON.stringify({ name: 'Sara Messenger' }))
  })
  await new Promise(r => fake.listen(fakePort, r))
  const dbPath = path.join(os.tmpdir(), `estate-centric-chat-${port}.db`)
  const child = spawn(process.execPath, ['server/server.js'], { cwd: root, env: { ...process.env, DB_PATH: dbPath, TURSO_DATABASE_URL: '', TURSO_AUTH_TOKEN: '', PORT: String(port), VERCEL: '',
    FB_GRAPH_URL: `http://localhost:${fakePort}/v21.0`, FB_APP_SECRET: 'fb-secret', FB_PAGE_TOKEN: 'PAGETOKEN', FB_VERIFY_TOKEN: 'v' }, stdio: 'ignore' })
  t.after(async () => { child.kill(); fake.close(); await sleep(300); for (const f of [dbPath, dbPath + '-wal', dbPath + '-shm']) fs.rmSync(f, { force: true }) })
  const base = `http://localhost:${port}/api`
  for (let i = 0; i < 240; i++) { try { if ((await fetch(base + '/health')).ok) break } catch {} await sleep(100) }
  const call = (m, p, tok, body, headers = {}) => fetch(base + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? auth(tok) : {}), ...headers }, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) })
  const login = async e => sessionFrom(await call('POST', '/login', null, { email: e, password: 'password123' }))
  const admin = await login('admin@propcentral.local')
  const deliver = (payload, secret = 'fb-secret') => {
    const raw = JSON.stringify(payload)
    return call('POST', '/webhooks/facebook', null, raw, { 'x-hub-signature-256': 'sha256=' + crypto.createHmac('sha256', secret).update(raw).digest('hex') })
  }
  const msg = (mid, text, echo = false) => ({ object: 'page', entry: [{ id: 'PAGE', messaging: [{ sender: { id: echo ? 'PAGE' : '5550001112223334' }, recipient: { id: echo ? '5550001112223334' : 'PAGE' }, timestamp: Date.now(), message: { mid, text, ...(echo ? { is_echo: true } : {}) } }] }] })

  assert.equal((await deliver(msg('m_IN1', 'Is the villa available?'), 'forged')).status, 401, 'a forged delivery is refused')
  assert.equal((await deliver(msg('m_IN1', 'Is the villa available?'))).status, 200)
  assert.equal((await deliver(msg('m_IN1', 'Is the villa available?'))).status, 200, 'Meta retries; stored once')

  const inbox = await (await call('GET', '/chat/inbox', admin)).json()
  assert.equal(inbox.length, 1)
  assert.deepEqual([inbox[0].channel, inbox[0].name, inbox[0].unread], ['facebook', 'Sara Messenger', 1])
  const leadId = inbox[0].lead_id

  // an agent sees the conversation only if the lead is theirs
  const lead = await (await call('GET', `/leads/${leadId}`, admin)).json()
  const other = await login(/Agent One/.test(lead.agent_name || '') ? 'agent2@propcentral.local' : 'agent1@propcentral.local')
  assert.equal((await (await call('GET', '/chat/inbox', other)).json()).length, 0, 'another agent does not see it')
  assert.equal((await call('GET', `/leads/${leadId}/chat/facebook`, other)).status, 404)

  const thread = await (await call('GET', `/leads/${leadId}/chat/facebook`, admin)).json()
  assert.equal(thread.messages.length, 1); assert.equal(thread.window_open, true)
  assert.equal((await (await call('GET', '/chat/inbox', admin)).json())[0].unread, 0, 'opening the thread marks it read')

  assert.equal((await call('POST', `/leads/${leadId}/chat/facebook/send`, admin, { text: 'Yes, want to visit?' })).status, 200)
  assert.ok(sent.some(s => s.method === 'POST' && s.url.includes('/me/messages') && s.url.includes('PAGETOKEN')))
  assert.equal((await deliver(msg('m_OUT1', 'Yes, want to visit?', true))).status, 200, 'our own reply comes back as an echo')
  assert.equal((await deliver(msg('m_OUT2', 'Sent from Business Suite', true))).status, 200)
  const after = await (await call('GET', `/leads/${leadId}/chat/facebook`, admin)).json()
  assert.deepEqual(after.messages.map(m => [m.direction, m.body]), [['in', 'Is the villa available?'], ['out', 'Yes, want to visit?'], ['out', 'Sent from Business Suite']])
  assert.equal((await call('GET', `/leads/${leadId}/chat/twitter`, admin)).status, 404)
})
