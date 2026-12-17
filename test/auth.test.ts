import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import { exportJWK, generateKeyPair, SignJWT } from 'jose'
import { effectiveRole, parseAdminEmails, resolveEmail } from '../src/worker/auth.ts'
import type { Bindings } from '../src/worker/types.ts'

const TEAM = 'team.cloudflareaccess.com'
const AUD = 'test-aud'
const realFetch = globalThis.fetch

afterEach(() => {
  globalThis.fetch = realFetch
})

async function setup() {
  const { publicKey, privateKey } = await generateKeyPair('RS256')
  const jwk = { ...(await exportJWK(publicKey)), kid: 'k1', alg: 'RS256', use: 'sig' }
  globalThis.fetch = (async () => Response.json({ keys: [jwk] })) as typeof fetch
  const sign = (claims: Record<string, unknown>, issuer = `https://${TEAM}`, audience = AUD) =>
    new SignJWT(claims)
      .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
      .setIssuer(issuer)
      .setAudience(audience)
      .setExpirationTime('5m')
      .sign(privateKey)
  return { sign }
}

const env = { ACCESS_TEAM_DOMAIN: TEAM, ACCESS_AUD: AUD, ADMIN_EMAILS: '' } as Bindings
const req = (token?: string, extra: Record<string, string> = {}) =>
  new Request('https://app.example/api/me', { headers: token ? { 'Cf-Access-Jwt-Assertion': token, ...extra } : extra })

test('accepts a valid Access token and lowercases the e-mail', async () => {
  const { sign } = await setup()
  assert.equal(await resolveEmail(req(await sign({ email: 'Alice@Example.com' })), env), 'alice@example.com')
})

test('rejects a missing token, a wrong audience and a wrong issuer', async () => {
  const { sign } = await setup()
  assert.equal(await resolveEmail(req(), env), null)
  assert.equal(await resolveEmail(req(await sign({ email: 'a@b.c' }, undefined, 'other')), env), null)
  assert.equal(await resolveEmail(req(await sign({ email: 'a@b.c' }, 'https://evil.example')), env), null)
})

test('rejects a token signed by an unknown key', async () => {
  await setup()
  const other = await generateKeyPair('RS256')
  const forged = await new SignJWT({ email: 'admin@example.com' })
    .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
    .setIssuer(`https://${TEAM}`)
    .setAudience(AUD)
    .setExpirationTime('5m')
    .sign(other.privateKey)
  assert.equal(await resolveEmail(req(forged), env), null)
})

test('does not trust X-Dev-User when DEV_MODE is off', async () => {
  await setup()
  assert.equal(await resolveEmail(req(undefined, { 'X-Dev-User': 'admin@example.com' }), env), null)
})

test('fails closed when Access is not configured', async () => {
  await assert.rejects(resolveEmail(req(), { ...env, ACCESS_AUD: '' }), /must be set/)
})

test('DEV_MODE trusts the dev header', async () => {
  const dev = { ...env, DEV_MODE: 'true', DEV_USER_EMAIL: 'me@example.com' }
  assert.equal(await resolveEmail(req(undefined, { 'X-Dev-User': 'Bob@Example.com' }), dev), 'bob@example.com')
  assert.equal(await resolveEmail(req(), dev), 'me@example.com')
})

test('parses the admin list', () => {
  assert.deepEqual([...parseAdminEmails(' A@x.com, b@x.com ,,')], ['a@x.com', 'b@x.com'])
})

test('view-as can lower an admin to a normal user but never raise anyone', () => {
  assert.equal(effectiveRole('admin', undefined), 'admin')
  assert.equal(effectiveRole('admin', 'user'), 'user')
  assert.equal(effectiveRole('user', 'user'), 'user')
  assert.equal(effectiveRole('user', 'admin'), 'user')
  assert.equal(effectiveRole('user', undefined), 'user')
})
