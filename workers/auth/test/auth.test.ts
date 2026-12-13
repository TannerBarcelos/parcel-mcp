import { exports, env } from 'cloudflare:workers'
import { describe, expect, it } from 'vitest'
import { accountIdFor } from '../src/account-id'
import { authorizationServer } from '../src/index'
import { FAKE_KEYS } from './entry'

const AUTH = 'http://localhost:8788'
const MCP = 'http://localhost:8787/mcp'
const REDIRECT = 'http://localhost:3000/callback'

let ipCounter = 0
const freshIp = () => `203.0.113.${++ipCounter}`

function fetchAuth(path: string, init?: RequestInit) {
  return exports.default.fetch(new Request(`${AUTH}${path}`, { redirect: 'manual', ...init }))
}

const base64url = (bytes: ArrayBuffer | Uint8Array) =>
  btoa(String.fromCharCode(...new Uint8Array(bytes))).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')

async function registerClient(name = 'Test Client') {
  const response = await fetchAuth('/oauth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ client_name: name, redirect_uris: [REDIRECT], token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'] }),
  })
  expect(response.status).toBe(201)
  return ((await response.json()) as { client_id: string }).client_id
}

/** Starts an authorization: returns the page, its single-use handle and the browser's cookies. */
async function begin(clientId: string, scope = 'mcp:read') {
  const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)))
  const challenge = base64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)))
  const query = new URLSearchParams({
    response_type: 'code', client_id: clientId, redirect_uri: REDIRECT, state: 'state-123',
    code_challenge: challenge, code_challenge_method: 'S256', scope, resource: MCP,
  })
  const page = await fetchAuth(`/authorize?${query}`)
  const html = await page.text()
  return { page, html, verifier, clientId, ...pageState(page, html) }
}

function pageState(page: Response, html: string) {
  const handle = html.match(/name="handle" value="([^"]+)"/)?.[1] ?? ''
  const cookie = page.headers.getSetCookie().map(c => c.split(';')[0]).filter(c => !c.endsWith('=')).join('; ')
  return { handle, cookie }
}

function submit(state: { handle: string; cookie: string }, fields: Record<string, string>, ip = freshIp()) {
  return fetchAuth('/authorize', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Cookie: state.cookie, 'cf-connecting-ip': ip },
    body: new URLSearchParams({ handle: state.handle, decision: 'approve', timezone: 'America/Chicago', ...fields }),
  })
}

async function exchange(location: string, clientId: string, verifier: string) {
  const code = new URL(location).searchParams.get('code')!
  const response = await fetchAuth('/oauth/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: REDIRECT, client_id: clientId, code_verifier: verifier, resource: MCP }),
  })
  expect(response.status).toBe(200)
  return (await response.json()) as { access_token: string; refresh_token?: string; scope: string }
}

describe('accountIdFor', () => {
  it('is a stable base64url HMAC that depends on the secret', async () => {
    const secret = 'a'.repeat(32)
    const id = await accountIdFor(secret, 'pk_123')
    expect(id).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(await accountIdFor(secret, 'pk_123')).toBe(id)
    expect(await accountIdFor('b'.repeat(32), 'pk_123')).not.toBe(id)
    expect(await accountIdFor(secret, 'pk_124')).not.toBe(id)
  })

  it('refuses a short secret', async () => {
    await expect(accountIdFor('short', 'pk')).rejects.toThrow(/32 characters/)
  })
})

describe('GET /authorize', () => {
  it('renders the key page with the client, its redirect host and anti-framing headers', async () => {
    const { page, html, handle } = await begin(await registerClient())
    expect(page.status).toBe(200)
    expect(html).toContain('Connect Test Client to your Parcel deliveries')
    expect(html).toContain('<strong>localhost</strong>')
    expect(html).toContain('This sends access to an app on your computer')
    expect(html).toContain('type="password"')
    expect(handle.length).toBeGreaterThan(16)
    expect(page.headers.get('Content-Security-Policy')).toContain("frame-ancestors 'none'")
    expect(page.headers.get('X-Frame-Options')).toBe('DENY')
    expect(page.headers.get('Cache-Control')).toContain('no-store')
    expect(html).toContain('<link rel="icon" href="/favicon.svg"')
    const icon = await fetchAuth('/favicon.svg')
    expect(icon.status).toBe(200)
    expect(icon.headers.get('Content-Type')).toBe('image/svg+xml')
  })

  it('escapes a client name chosen by the client', async () => {
    const { html } = await begin(await registerClient('<img src=x onerror=alert(1)>'))
    expect(html).not.toContain('<img src=x')
    expect(html).toContain('&lt;img src=x')
  })

  it('renders an error, and never redirects, for an unknown client', async () => {
    const response = await fetchAuth(`/authorize?response_type=code&client_id=nope&redirect_uri=${encodeURIComponent(REDIRECT)}&state=s`)
    expect(response.status).toBe(400)
    expect(response.headers.get('Location')).toBeNull()
  })
})

describe('POST /authorize', () => {
  it('completes with a valid key: redirects with a code whose token carries accountId, key and time zone', async () => {
    const clientId = await registerClient()
    const state = await begin(clientId)
    const response = await submit(state, { parcelKey: FAKE_KEYS.valid, allowWrite: 'on' })
    expect(response.status).toBe(302)
    const location = response.headers.get('Location')!
    expect(location.startsWith(REDIRECT)).toBe(true)
    expect(new URL(location).searchParams.get('state')).toBe('state-123')

    const tokens = await exchange(location, clientId, state.verifier)
    expect(tokens.scope.split(' ')).toEqual(expect.arrayContaining(['mcp:read', 'mcp:write']))
    expect(tokens.refresh_token).toBeTruthy()

    const validated = await authorizationServer.validateToken(MCP, tokens.access_token, env)
    const accountId = await accountIdFor(env.ACCOUNT_ID_SECRET, FAKE_KEYS.valid)
    expect(validated?.props).toEqual({ accountId, parcelKey: FAKE_KEYS.valid, timezone: 'America/Chicago' })
    expect(validated?.userId).toBe(accountId)
    // A token is bound to the MCP resource and nothing else.
    expect(await authorizationServer.validateToken('http://localhost:9999/other', tokens.access_token, env).catch(() => null)).toBeNull()
  })

  it('grants only mcp:read when the user unticks adding packages', async () => {
    const clientId = await registerClient()
    const state = await begin(clientId, 'mcp:read mcp:write')
    const response = await submit(state, { parcelKey: FAKE_KEYS.valid })
    const tokens = await exchange(response.headers.get('Location')!, clientId, state.verifier)
    expect(tokens.scope.split(' ')).toContain('mcp:read')
    expect(tokens.scope.split(' ')).not.toContain('mcp:write')
  })

  it('falls back to UTC for a time zone that is not IANA', async () => {
    const clientId = await registerClient()
    const state = await begin(clientId)
    const response = await submit(state, { parcelKey: FAKE_KEYS.valid, timezone: 'Not/AZone' })
    const tokens = await exchange(response.headers.get('Location')!, clientId, state.verifier)
    expect((await authorizationServer.validateToken(MCP, tokens.access_token, env))?.props.timezone).toBe('UTC')
  })

  it.each([
    ['an invalid key', FAKE_KEYS.wrong, /accept that API key/],
    ['a malformed key', 'not a key at all', /look like a Parcel API key/],
    ['a rate-limited key', FAKE_KEYS.limited, /hourly limit for it is used up. Try again after 12:40 PM CST/],
    ['a key without Premium', FAKE_KEYS.premium, /needs an active Parcel Premium subscription/],
    ['an empty key', '', /Paste your Parcel API key/],
  ])('re-renders the page with an error for %s, and the new page works', async (_case, parcelKey, message) => {
    const clientId = await registerClient()
    const state = await begin(clientId)
    const failed = await submit(state, { parcelKey })
    expect(failed.status).toBe(400)
    const html = await failed.text()
    expect(html).toMatch(message)
    expect(html).not.toContain(parcelKey || 'never-empty')
    const retry = pageState(failed, html)
    expect(retry.handle).not.toBe(state.handle)
    const ok = await submit(retry, { parcelKey: FAKE_KEYS.valid })
    expect(ok.status).toBe(302)
  })

  it('refuses a reused handle', async () => {
    const state = await begin(await registerClient())
    expect((await submit(state, { parcelKey: FAKE_KEYS.valid })).status).toBe(302)
    const again = await submit(state, { parcelKey: FAKE_KEYS.valid })
    expect(again.status).toBe(400)
    expect(await again.text()).toMatch(/Start again from your app/)
  })

  it('refuses a handle without its browser cookie (CSRF)', async () => {
    const state = await begin(await registerClient())
    const response = await submit({ handle: state.handle, cookie: '' }, { parcelKey: FAKE_KEYS.valid })
    expect(response.status).toBe(400)
  })

  it('refuses a missing handle without checking the key', async () => {
    const response = await submit({ handle: '', cookie: '' }, { parcelKey: FAKE_KEYS.valid })
    expect(response.status).toBe(400)
  })

  it('redirects back with access_denied when the user cancels', async () => {
    const state = await begin(await registerClient())
    const response = await submit(state, { decision: 'deny' })
    expect(response.status).toBe(302)
    expect(new URL(response.headers.get('Location')!).searchParams.get('error')).toBe('access_denied')
  })

  it('rate-limits POSTs per IP', async () => {
    const ip = freshIp()
    const statuses: number[] = []
    for (let i = 0; i < 11; i++) statuses.push((await submit({ handle: 'x'.repeat(20), cookie: '' }, { parcelKey: 'pk' }, ip)).status)
    expect(statuses.slice(0, 10).every(status => status === 400)).toBe(true)
    expect(statuses[10]).toBe(429)
  })
})

describe('metadata', () => {
  it('advertises the scopes, the endpoints and both registration styles', async () => {
    const response = await fetchAuth('/.well-known/oauth-authorization-server')
    const metadata = (await response.json()) as Record<string, unknown>
    expect(metadata).toMatchObject({
      issuer: AUTH,
      authorization_endpoint: `${AUTH}/authorize`,
      registration_endpoint: `${AUTH}/oauth/register`,
      scopes_supported: ['mcp:read', 'mcp:write', 'offline_access'],
      client_id_metadata_document_supported: true,
    })
  })
})
