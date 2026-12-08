import test from 'node:test'
import { sessionFrom, auth } from './test-session.js'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { totp } from './totp.js'

// Settings › Privacy & security: change password, authenticator-app 2FA, and email 2FA that cannot lock you out.
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const sleep = ms => new Promise(r => setTimeout(r, ms))
const port = 58700 + (process.pid % 1000)

test('change password, app 2FA on/off and email 2FA refused when email cannot be sent', async t => {
  const dbPath = path.join(os.tmpdir(), `estate-centric-secset-${port}.db`)
  const child = spawn(process.execPath, ['server/server.js'], { cwd: root, stdio: ['ignore', 'ignore', 'inherit'],
    env: { ...process.env, DB_PATH: dbPath, TURSO_DATABASE_URL: '', TURSO_AUTH_TOKEN: '', PORT: String(port), VERCEL: '', RESEND_API_KEY: '' } })
  t.after(async () => { child.kill(); await sleep(300); for (const f of [dbPath, dbPath + '-wal', dbPath + '-shm']) fs.rmSync(f, { force: true }) })
  const base = `http://127.0.0.1:${port}/api`
  for (let i = 0; i < 200; i++) { try { if ((await fetch(base + '/health')).ok) break } catch {} await sleep(100) }
  const call = (m, p, tok, body) => fetch(base + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? auth(tok) : {}) }, body: body && JSON.stringify(body) })
  const email = 'admin@propcentral.local'
  const login = (password, code) => call('POST', '/login', null, { email, password, code })
  const A = sessionFrom(await login('password123'))

  // change password
  assert.equal((await call('POST', '/me/password', A, { current: 'wrong', password: 'NewPassw0rd99' })).status, 400)
  assert.equal((await call('POST', '/me/password', A, { current: 'password123', password: 'short1' })).status, 400)
  assert.equal((await call('POST', '/me/password', A, { current: 'password123', password: 'NewPassw0rd99' })).status, 200)
  assert.equal((await login('password123')).status, 401, 'old password stops working')
  assert.equal((await login('NewPassw0rd99')).status, 200, 'new password works')

  // email 2FA: no email service configured, so it refuses instead of locking the account
  assert.equal((await call('POST', '/me/2fa/email/enable', A, {})).status, 503)
  assert.equal((await call('POST', '/me/2fa/email/enable', A, { code: '123456' })).status, 400, 'no code was sent, so none is accepted')
  assert.equal((await (await call('GET', '/meta', A)).json()).me.totp_on, false, '2FA stays off')

  // authenticator app 2FA
  const { secret } = await (await call('POST', '/me/2fa/setup', A, {})).json()
  assert.equal((await call('POST', '/me/2fa/enable', A, { code: '000000' })).status, 400)
  assert.equal((await call('POST', '/me/2fa/enable', A, { code: totp(secret) })).status, 200)
  assert.equal((await (await login('NewPassw0rd99')).json()).need_code, true, 'login now asks for a code')
  const B = sessionFrom(await login('NewPassw0rd99', totp(secret)))
  assert.ok(B, 'login with the app code works')
  assert.equal((await call('POST', '/me/2fa/disable', B, { password: 'wrong' })).status, 400)
  assert.equal((await call('POST', '/me/2fa/disable', B, { password: 'NewPassw0rd99' })).status, 200)
  assert.ok(sessionFrom(await login('NewPassw0rd99')), 'no code needed after turning it off')
})
