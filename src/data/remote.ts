import { kvGet, kvSet, type Operation } from './db'
import type { Role, Row, TableName } from '../domain/schemas'

/**
 * The cloud, seen through the few HTTP calls the app needs. These are standard
 * Supabase endpoints; server/dev-server.ts answers the same paths locally.
 */
export interface Session { access_token: string; refresh_token: string; expires_at: number; user_id: string; phone: string }
export interface PushResult {
  op_id: string; status: 'applied' | 'duplicate' | 'conflict' | 'rejected'; error: string | null
  server: Operation['server']; records: { table: TableName; record: Row<TableName> }[]
}
export interface PullPage { changes: { table: TableName; record: Row<TableName> }[]; more: boolean; cursor: number }
export interface Access { farm_id: string; role: Role; house_ids: string[] }
export interface Remote {
  requestCode(phone: string): Promise<void>
  verifyCode(phone: string, code: string): Promise<Session>
  rpc<T>(name: string, args: Record<string, unknown>): Promise<T>
  /** Files in the private bucket, named <farm>/<document>. */
  upload(path: string, data: ArrayBuffer, mime: string): Promise<void>
  download(path: string): Promise<ArrayBuffer>
  remove(path: string): Promise<void>
}
export class RemoteError extends Error {
  constructor(readonly status: number, message: string) { super(message) }
}

export function httpRemote(baseUrl: string, apiKey: string): Remote {
  async function call<T>(path: string, body: unknown, token?: string): Promise<T> {
    const response = await fetch(`${baseUrl}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', apikey: apiKey, ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(30_000),
    })
    const text = await response.text()
    if (!response.ok) throw new RemoteError(response.status, text.slice(0, 300))
    return (text ? JSON.parse(text) : undefined) as T
  }
  type TokenReply = { access_token: string; refresh_token: string; expires_in: number; user: { id: string; phone?: string } }
  const store = async (r: TokenReply): Promise<Session> => {
    const s: Session = { access_token: r.access_token, refresh_token: r.refresh_token, expires_at: Date.now() + r.expires_in * 1000, user_id: r.user.id, phone: r.user.phone ?? '' }
    await kvSet('session', s)
    return s
  }
  const current = async (): Promise<Session> => {
    const session = await kvGet<Session>('session')
    if (!session) throw new RemoteError(401, 'signed out')
    if (session.expires_at >= Date.now() + 60_000) return session
    try {
      return await store(await call<TokenReply>('/auth/v1/token?grant_type=refresh_token', { refresh_token: session.refresh_token }))
    } catch (e) {
      if (e instanceof RemoteError && e.status < 500) throw new RemoteError(401, 'session expired')
      throw e
    }
  }
  async function file(method: string, path: string, body?: ArrayBuffer, mime?: string): Promise<ArrayBuffer> {
    const { access_token } = await current()
    const response = await fetch(`${baseUrl}/storage/v1/object/${path}`, {
      method, body, headers: { apikey: apiKey, authorization: `Bearer ${access_token}`, ...(mime ? { 'content-type': mime } : {}) },
      // A photo can take minutes on a weak connection.
      signal: AbortSignal.timeout(180_000),
    })
    if (!response.ok) throw new RemoteError(response.status, (await response.text()).slice(0, 300))
    return response.arrayBuffer()
  }
  return {
    upload: async (path, data, mime) => void (await file('POST', `farm-files/${path}`, data, mime)),
    download: (path) => file('GET', `authenticated/farm-files/${path}`),
    remove: async (path) => void (await file('DELETE', `farm-files/${path}`)),
    requestCode: (phone) => call('/auth/v1/otp', { phone }),
    verifyCode: async (phone, token) => store(await call<TokenReply>('/auth/v1/verify', { type: 'sms', phone, token })),
    rpc: async (name, args) => call(`/rest/v1/rpc/${name}`, args, (await current()).access_token),
  }
}

const env = import.meta.env ?? {}
/** null = no server configured: the app then works fully on this device only. */
export const remote: Remote | null = env.VITE_SUPABASE_URL && env.VITE_SUPABASE_ANON_KEY
  ? httpRemote(env.VITE_SUPABASE_URL.replace(/\/$/, ''), env.VITE_SUPABASE_ANON_KEY) : null
