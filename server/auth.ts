import { getConnInfo } from '@hono/node-server/conninfo'
import type { Context } from 'hono'
import { createRemoteJWKSet, jwtVerify } from 'jose'
import type { AuthMode } from '../shared/product-check.ts'

// Who is calling. The app signs in with Firebase Authentication and sends the Firebase ID token
// as a bearer token. The server checks the token itself, the way the Firebase documents describe
// for a server without the Admin SDK: the signature against Google's public keys (fetched once,
// then cached by jose), the issuer and the audience against the Firebase project id, and the expiry.
// No Firebase service account and no secret is needed for this.
//
// Network use: one request for Google's keys when the first token arrives, then again only when the
// cached keys expire. No timer.
//
// Local test mode: with MIMO_DEV_AUTH=1, outside production, a call from this machine may send
// "Bearer dev:<id>". The app uses this with a test user kept in the browser.

export interface Viewer {
  /** The Firebase user id (sub), or dev:<id>. Personal data is kept under this id. */
  id: string
  email?: string
  name?: string
  /** True for a guest (Firebase anonymous sign-in). */
  guest?: boolean
  via: 'firebase' | 'dev'
}

/** The Firebase project id. FIREBASE_PROJECT_ID in the server env; the app's VITE_FIREBASE_PROJECT_ID also counts. */
const projectId = () => process.env.FIREBASE_PROJECT_ID?.trim() || process.env.VITE_FIREBASE_PROJECT_ID?.trim() || undefined
const devAuth = () => process.env.MIMO_DEV_AUTH === '1' && process.env.NODE_ENV !== 'production'

/** Where Google publishes the keys that sign Firebase ID tokens, as a JWK set. */
export const FIREBASE_KEYS_URL = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com'

let jwks: ReturnType<typeof createRemoteJWKSet> | undefined
const keySet = () => (jwks ??= createRemoteJWKSet(new URL(FIREBASE_KEYS_URL)))

export function authMode(): AuthMode {
  return projectId() ? 'firebase' : devAuth() ? 'dev' : 'off'
}

function isLoopback(c: Context) {
  try {
    const a = getConnInfo(c).remote.address ?? ''
    return a === '127.0.0.1' || a === '::1' || a === '::ffff:127.0.0.1'
  } catch {
    return false
  }
}

const DEV_ID = /^[a-z0-9-]{8,64}$/

/** The signed-in caller. Undefined when there is no valid sign-in. */
export async function viewerOf(c: Context): Promise<Viewer | undefined> {
  const header = c.req.header('authorization') ?? ''
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : ''
  if (!token) return undefined

  if (token.startsWith('dev:')) {
    const id = token.slice(4)
    if (!devAuth() || !isLoopback(c) || !DEV_ID.test(id)) return undefined
    return { id: `dev:${id}`, via: 'dev' }
  }

  const project = projectId()
  if (!project) return undefined
  try {
    const { payload } = await jwtVerify(token, keySet(), {
      algorithms: ['RS256'],
      issuer: `https://securetoken.google.com/${project}`,
      audience: project,
    })
    if (!payload.sub) return undefined
    // The time of the sign-in must be in the past (Firebase documents, "Verify ID tokens").
    if (typeof payload.auth_time === 'number' && payload.auth_time > Date.now() / 1000 + 60) return undefined
    const provider = (payload.firebase as { sign_in_provider?: string } | undefined)?.sign_in_provider
    return {
      id: payload.sub,
      email: typeof payload.email === 'string' ? payload.email : undefined,
      name: typeof payload.name === 'string' ? payload.name : undefined,
      guest: provider === 'anonymous' || undefined,
      via: 'firebase',
    }
  } catch (err) {
    console.warn('[auth] token rejected:', (err as Error).message)
    return undefined
  }
}

/** The same as viewerOf. The name stays for the callers that ask "is there a sign-in". */
export const sessionOf = viewerOf
