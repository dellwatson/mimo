// The server's check of Firebase ID tokens. Google's key set is mocked: no network.
import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import type { Context } from 'hono'
import { SignJWT, exportJWK, generateKeyPair } from 'jose'

const PROJECT = 'mimo-test-project'
process.env.FIREBASE_PROJECT_ID = PROJECT
const { FIREBASE_KEYS_URL, authMode, viewerOf } = await import('./auth.ts')

type Key = Awaited<ReturnType<typeof generateKeyPair>>['privateKey']
const realFetch = globalThis.fetch
let privateKey: Key
let otherKey: Key
let keysUrl = ''

before(async () => {
  const pair = await generateKeyPair('RS256')
  privateKey = pair.privateKey
  otherKey = (await generateKeyPair('RS256')).privateKey
  const jwk = { ...(await exportJWK(pair.publicKey)), kid: 'test', alg: 'RS256', use: 'sig' }
  globalThis.fetch = (async (url: string | URL) => {
    keysUrl = String(url)
    return new Response(JSON.stringify({ keys: [jwk] }), { headers: { 'content-type': 'application/json' } })
  }) as typeof fetch
})
after(() => {
  globalThis.fetch = realFetch
})

interface Options {
  claims?: Record<string, unknown>
  issuer?: string
  audience?: string
  expires?: string | number
  key?: Key
}
const token = ({ claims = {}, issuer = `https://securetoken.google.com/${PROJECT}`, audience = PROJECT, expires = '5m', key }: Options = {}) =>
  new SignJWT({ email: 'a@b.co', name: 'Sari', auth_time: Math.floor(Date.now() / 1000) - 10, firebase: { sign_in_provider: 'google.com' }, ...claims })
    .setProtectedHeader({ alg: 'RS256', kid: 'test' })
    .setSubject('user-1')
    .setIssuer(issuer)
    .setAudience(audience)
    .setIssuedAt()
    .setExpirationTime(expires)
    .sign(key ?? privateKey)

const ctx = (auth: string) => ({ req: { header: (h: string) => ({ authorization: auth })[h.toLowerCase()] } }) as unknown as Context

describe('Firebase ID token check', () => {
  it('accepts a signed token of this project, and fetches the keys from Google', async () => {
    const v = await viewerOf(ctx(`Bearer ${await token()}`))
    assert.deepEqual(v, { id: 'user-1', email: 'a@b.co', name: 'Sari', guest: undefined, via: 'firebase' })
    assert.equal(keysUrl, FIREBASE_KEYS_URL)
    assert.equal(authMode(), 'firebase')
  })

  it('marks an anonymous sign-in as a guest', async () => {
    const v = await viewerOf(ctx(`Bearer ${await token({ claims: { firebase: { sign_in_provider: 'anonymous' }, email: undefined, name: undefined } })}`))
    assert.equal(v?.guest, true)
    assert.equal(v?.email, undefined)
  })

  it('refuses a token of another project, an expired token, and a sign-in time in the future', async () => {
    assert.equal(await viewerOf(ctx(`Bearer ${await token({ audience: 'other-project' })}`)), undefined)
    assert.equal(await viewerOf(ctx(`Bearer ${await token({ issuer: 'https://securetoken.google.com/other-project' })}`)), undefined)
    assert.equal(await viewerOf(ctx(`Bearer ${await token({ expires: Math.floor(Date.now() / 1000) - 60 })}`)), undefined)
    assert.equal(await viewerOf(ctx(`Bearer ${await token({ claims: { auth_time: Math.floor(Date.now() / 1000) + 3600 } })}`)), undefined)
  })

  it('refuses a token signed by another key, no token, and a dev token when dev sign-in is off', async () => {
    assert.equal(await viewerOf(ctx(`Bearer ${await token({ key: otherKey })}`)), undefined)
    assert.equal(await viewerOf(ctx('')), undefined)
    assert.equal(await viewerOf(ctx('Bearer dev:test-user-1234')), undefined)
  })
})
