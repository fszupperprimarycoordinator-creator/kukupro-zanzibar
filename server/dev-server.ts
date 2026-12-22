/**
 * Local stand-in for Supabase: real Postgres (embedded), the real migrations
 * and the real sync functions, behind the same URLs. NOT for production: login
 * codes are printed to this console and tokens live in memory.
 */
import { createServer, type ServerResponse } from 'node:http'
import { randomInt, randomUUID } from 'node:crypto'
import { callRpc, createDatabase, fileRequest, type Claims } from './pg'

const port = Number(process.env.PORT ?? 54329)
const db = await createDatabase(process.env.DATA_DIR)
const codes = new Map<string, string>()
const access = new Map<string, Claims>()
const refresh = new Map<string, Claims>()

const send = (res: ServerResponse, status: number, body: unknown) => {
  res.writeHead(status, { 'content-type': 'application/json', 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' })
  res.end(JSON.stringify(body))
}
const issue = (claims: Claims) => {
  const reply = { access_token: randomUUID(), refresh_token: randomUUID(), expires_in: 3600, user: { id: claims.sub, phone: claims.phone } }
  access.set(reply.access_token, claims)
  refresh.set(reply.refresh_token, claims)
  return reply
}

createServer(async (req, res) => {
  if (req.method === 'OPTIONS') return send(res, 200, {})
  try {
    const chunks: Buffer[] = []
    for await (const chunk of req) chunks.push(chunk as Buffer)
    const raw = Buffer.concat(chunks)
    const url = new URL(req.url!, 'http://localhost')
    const object = /^\/storage\/v1\/object\/(?:authenticated\/)?([\w-]+)\/(.+)$/.exec(url.pathname)
    if (object) {
      const claims = access.get((req.headers.authorization ?? '').replace('Bearer ', ''))
      if (!claims) return send(res, 401, { message: 'not signed in' })
      const r = await fileRequest(db, claims, req.method as 'POST' | 'GET' | 'DELETE', object[1]!, object[2]!, new Uint8Array(raw), req.headers['content-type'])
      if (r.status !== 200 || req.method !== 'GET') return send(res, r.status, { message: r.message ?? 'ok' })
      res.writeHead(200, { 'content-type': r.type!, 'access-control-allow-origin': '*' })
      return void res.end(r.bytes)
    }
    const text = raw.toString()
    const body = text ? JSON.parse(text) : {}
    if (url.pathname === '/auth/v1/otp') {
      const code = process.env.DEV_OTP ?? String(randomInt(100_000, 1_000_000))
      codes.set(body.phone, code)
      console.log(`[dev login] code for ${body.phone}: ${code}`)
      return send(res, 200, {})
    }
    if (url.pathname === '/auth/v1/verify') {
      if (!codes.has(body.phone) || codes.get(body.phone) !== body.token) return send(res, 403, { msg: 'invalid code' })
      codes.delete(body.phone)
      // Supabase stores phone numbers without the leading "+".
      const phone = String(body.phone).replace(/^\+/, '')
      const { rows } = await db.query<{ id: string }>('insert into auth.users (phone) values ($1) on conflict (phone) do update set phone = excluded.phone returning id', [phone])
      return send(res, 200, issue({ sub: rows[0]!.id, phone }))
    }
    if (url.pathname === '/auth/v1/token') {
      const claims = refresh.get(body.refresh_token)
      refresh.delete(body.refresh_token)
      return claims ? send(res, 200, issue(claims)) : send(res, 400, { msg: 'invalid refresh token' })
    }
    const rpc = /^\/rest\/v1\/rpc\/(\w+)$/.exec(url.pathname)
    if (rpc) {
      const claims = access.get((req.headers.authorization ?? '').replace('Bearer ', ''))
      if (!claims) return send(res, 401, { message: 'not signed in' })
      return send(res, 200, await callRpc(db, claims, rpc[1]!, body))
    }
    send(res, 404, { message: 'not found' })
  } catch (e) {
    send(res, 400, { message: e instanceof Error ? e.message : 'error' })
  }
}).listen(port, () => console.log(`KukuPro dev server on http://localhost:${port}`))
