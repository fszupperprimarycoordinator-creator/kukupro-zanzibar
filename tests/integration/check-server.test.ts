import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { afterAll, beforeAll, expect, it } from 'vitest'

// The script people run against a live trial project, run here against the local stand-in.
const PORT = '54377'
const env = { ...process.env, VITE_SUPABASE_URL: `http://127.0.0.1:${PORT}`, VITE_SUPABASE_ANON_KEY: 'local', CHECK_PHONE_1: '255700000001', CHECK_PHONE_2: '255700000002', CHECK_CODE: '123456' }
const check = (over: object = {}) => new Promise<{ code: number; out: string }>((resolve) => {
  execFile(process.execPath, ['--import', 'tsx', 'scripts/check-server.ts'], { env: { ...env, ...over } }, (e, stdout, stderr) => resolve({ code: e ? Number(e.code) : 0, out: stdout + stderr }))
})
let server: ChildProcess
beforeAll(async () => {
  server = spawn(process.execPath, ['--import', 'tsx', 'server/dev-server.ts'], { env: { ...process.env, PORT, DEV_OTP: '123456', DATA_DIR: '' } })
  await new Promise<void>((ready, fail) => { server.stdout!.on('data', (d) => String(d).includes('dev server on') && ready()); server.on('exit', () => fail(new Error('dev server stopped'))) })
}, 60_000)
afterAll(() => { server.kill() })

it('passes on a good server, also a second time', async () => {
  for (let i = 0; i < 2; i++) { const r = await check(); expect(r.out).toContain('All 14 checks passed'); expect(r.code).toBe(0) }
}, 60_000)
it('stops at the first failure and says what to do', async () => {
  const r = await check({ CHECK_CODE: '000000' })
  expect(r.code).toBe(1)
  expect(r.out).toContain('add both numbers')
}, 60_000)
it('refuses a secret key before sending anything', async () => {
  const jwt = `x.${Buffer.from(JSON.stringify({ role: 'service_role' })).toString('base64url')}.x`
  for (const key of ['sb_secret_made_up', jwt]) { const r = await check({ VITE_SUPABASE_ANON_KEY: key, VITE_SUPABASE_URL: 'http://127.0.0.1:9' }); expect(r.code).toBe(2); expect(r.out).toContain('SECRET key'); expect(r.out).not.toContain('made_up') }
}, 60_000)
