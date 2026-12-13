import { getAgentByName } from 'agents'
import { runInDurableObject } from 'cloudflare:test'
import { env } from 'cloudflare:workers'
import { HttpResponse } from 'msw'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import type { ParcelAccount } from '../src/account'
import { resetCarrierCache } from '../src/carriers'
import { MCP_URL, TEST_KEY, callWorker, connect, deliveries, mockParcel, network, newProps, testEnv } from './helpers'

beforeAll(() => network.enable())
afterEach(() => { network.resetHandlers(); resetCarrierCache() })
afterAll(() => network.disable())

const tokens = { read: { scope: ['mcp:read'] }, write: { scope: ['mcp:read', 'mcp:write'] }, none: { scope: [] } }

describe('HTTP layer', () => {
  it('answers /health without a token', async () => {
    const response = await callWorker(new Request('http://localhost:8787/health'), testEnv(newProps(), tokens))
    expect(response.status).toBe(200)
  })

  it('answers 401 with protected resource metadata when there is no token', async () => {
    const response = await callWorker(new Request(MCP_URL, { method: 'POST' }), testEnv(newProps(), tokens))
    expect(response.status).toBe(401)
    expect(response.headers.get('WWW-Authenticate')).toContain('resource_metadata=')
  })

  it('serves the icon without a token', async () => {
    const response = await callWorker(new Request('http://localhost:8787/favicon.ico'), testEnv(newProps(), tokens))
    expect(response.status).toBe(200)
    expect(response.headers.get('Content-Type')).toBe('image/x-icon')
  })

  it('advertises its icons in serverInfo', async () => {
    mockParcel()
    const client = await connect(testEnv(newProps(), tokens), 'read')
    expect(client.getServerVersion()).toMatchObject({
      name: 'parcel', title: 'Parcel',
      icons: [{ src: 'http://localhost:8787/icon.svg', mimeType: 'image/svg+xml' }, { src: 'http://localhost:8787/icon.png', sizes: ['192x192'] }],
    })
  })

  it('lists three tools for a read token and four for a write token', async () => {
    mockParcel()
    const workerEnv = testEnv(newProps(), tokens)
    const reader = await connect(workerEnv, 'read')
    expect((await reader.listTools()).tools.map(t => t.name).sort()).toEqual(['arriving_today', 'list_deliveries', 'lookup_carrier'])
    const writer = await connect(workerEnv, 'write')
    expect((await writer.listTools()).tools.map(t => t.name)).toContain('add_delivery')
  })
})

type ToolResult = { isError?: boolean; content: Array<{ type: string; text?: string }>; structuredContent?: Record<string, any> }

async function call(token: string, name: string, args: Record<string, unknown> = {}, props = newProps()) {
  const client = await connect(testEnv(props, tokens), token)
  return (await client.callTool({ name, arguments: args })) as ToolResult
}

/** Shifts one account's clock, so cache expiry can be tested through the tools. */
async function shiftClock(accountId: string, offsetMs: number) {
  const stub = await getAgentByName(env.PARCEL_ACCOUNT, accountId)
  await runInDurableObject(stub, async (account: ParcelAccount) => { account.now = () => Date.now() + offsetMs })
}

describe('HTTP layer, scopes', () => {
  it('answers 403 insufficient_scope for a token without mcp:read', async () => {
    const response = await callWorker(new Request(MCP_URL, {
      method: 'POST', headers: { Authorization: 'Bearer none', 'Content-Type': 'application/json' }, body: '{}',
    }), testEnv(newProps(), tokens))
    expect(response.status).toBe(403)
    expect(response.headers.get('WWW-Authenticate')).toContain('insufficient_scope')
  })

  it('publishes protected resource metadata that names the auth Worker', async () => {
    const response = await callWorker(new Request('http://localhost:8787/.well-known/oauth-protected-resource/mcp'), testEnv(newProps(), tokens))
    expect(await response.json()).toMatchObject({ resource: MCP_URL, authorization_servers: ['http://localhost:8788'] })
  })
})

describe('list_deliveries', () => {
  it('returns trimmed deliveries, freshness and quota, then serves the cache', async () => {
    const parcel = mockParcel()
    const props = newProps()
    const first = await call('read', 'list_deliveries', {}, props)
    expect(first.isError).toBeFalsy()
    expect(first.structuredContent).toMatchObject({
      filter: 'active', stale: false, quota: { reads_left: 15, adds_left: 18 },
      deliveries: [
        { tracking_number: '1Z999AA10123456784', carrier: { code: 'ups', name: 'UPS' }, status: { code: 4, label: 'out_for_delivery' } },
        { carrier: { code: 'usps', name: 'USPS' }, status: { label: 'in_transit' } },
      ],
    })
    expect(first.structuredContent?.deliveries[0]).not.toHaveProperty('events')
    expect(first.content[0]?.text).toContain('2 active deliveries')
    await call('read', 'list_deliveries', {}, props)
    expect(parcel.reads).toBe(1)
  })

  it('includes up to max_events events when asked', async () => {
    mockParcel()
    const result = await call('read', 'list_deliveries', { include_events: true, max_events: 1 })
    expect(result.structuredContent?.deliveries[0].events).toHaveLength(1)
  })

  it('returns a stale copy with a note when Parcel is rate limited', async () => {
    mockParcel({ list: (_mode, n) => n === 1 ? HttpResponse.json({ success: true, deliveries }) : new HttpResponse(null, { status: 429 }) })
    const props = newProps()
    await shiftClock(props.accountId, -10 * 60_000) // the first read happened ten minutes ago
    await call('read', 'list_deliveries', {}, props)
    await shiftClock(props.accountId, 0)
    const result = await call('read', 'list_deliveries', {}, props)
    expect(result.isError).toBeFalsy()
    expect(result.structuredContent).toMatchObject({ stale: true, quota: { reads_left: 0 } })
    expect(result.structuredContent?.note).toMatch(/hourly limit is used up; this is from 10 minutes ago; the next refresh is possible at/)
  })

  it.each([
    ['KEY_INVALID', () => HttpResponse.json({ success: false, error_message: 'Account not found' }, { status: 401 }), /web\.parcelapp\.net/],
    ['PREMIUM_REQUIRED', () => HttpResponse.json({ success: false, error_message: 'Premium subscription required' }, { status: 403 }), /Premium/],
    ['READ_LIMIT', () => new HttpResponse(null, { status: 429 }), /hourly limit is used up/],
    ['UPSTREAM_UNAVAILABLE', () => new HttpResponse('oops', { status: 502 }), /didn't respond/],
    ['UPSTREAM_UNAVAILABLE', () => HttpResponse.json({ success: true, deliveries: [{ description: 'no tracking number' }] }), /didn't respond/],
  ])('maps a Parcel failure to %s', async (code, answer, message) => {
    mockParcel({ list: answer })
    const result = await call('read', 'list_deliveries')
    expect(result.isError).toBe(true)
    expect(result.structuredContent?.code).toBe(code)
    expect(result.content[0]?.text).toMatch(message)
    expect(result.content[0]?.text).not.toContain(TEST_KEY)
  })

  it('returns the result when an optional field drifts', async () => {
    mockParcel({ list: () => HttpResponse.json({ success: true, deliveries: [{ ...deliveries[0], date_expected: 20261213 }] }) })
    const result = await call('read', 'list_deliveries')
    expect(result.isError).toBeFalsy()
    expect(result.structuredContent?.deliveries[0].expected).toBeNull()
  })
})

describe('arriving_today', () => {
  it('lists out-for-delivery packages and uses the requested time zone', async () => {
    mockParcel()
    const result = await call('read', 'arriving_today', { timezone: 'Europe/London' })
    expect(result.structuredContent).toMatchObject({ timezone: 'Europe/London', arriving: [{ tracking_number: '1Z999AA10123456784' }] })
    expect(result.structuredContent?.delivered_today).toEqual([])
  })

  it('defaults to the time zone saved at connect', async () => {
    mockParcel()
    const result = await call('read', 'arriving_today', {}, newProps({ timezone: 'Asia/Tokyo' }))
    expect(result.structuredContent?.timezone).toBe('Asia/Tokyo')
  })

  it('rejects a time zone that is not IANA', async () => {
    mockParcel()
    const result = await call('read', 'arriving_today', { timezone: 'Mars/Base' })
    expect(result.isError).toBe(true)
  })
})

describe('lookup_carrier', () => {
  it('finds carriers by name and says what extra field they need, without Parcel quota', async () => {
    const parcel = mockParcel()
    const royal = await call('read', 'lookup_carrier', { query: 'royal mail' })
    expect(royal.structuredContent?.carriers[0]).toEqual({ code: 'rm', name: 'Royal Mail', needs: null })
    const apple = await call('read', 'lookup_carrier', { query: 'apple' })
    expect(apple.structuredContent?.carriers[0]).toMatchObject({ code: 'apple', needs: 'email' })
    expect(parcel.reads).toBe(0)
  })
})

describe('add_delivery', () => {
  const lamp = { tracking_number: 'NEW 0000 0001', carrier_code: 'UPS', description: 'Chair' }

  it('is not listed without mcp:write', async () => {
    mockParcel()
    await expect(call('read', 'add_delivery', lamp)).rejects.toThrow(/add_delivery not found/)
  })

  it('adds a delivery with the normalized number and reports the adds left', async () => {
    const parcel = mockParcel()
    const result = await call('write', 'add_delivery', lamp)
    expect(result.isError).toBeFalsy()
    expect(result.structuredContent).toMatchObject({ status: 'added', delivery: { tracking_number: 'NEW00000001', status: { label: 'pending' } }, quota: { adds_left: 17 } })
    expect(parcel.lastAddBody).toEqual({ tracking_number: 'NEW00000001', carrier_code: 'ups', description: 'Chair', language: 'en', send_push_confirmation: false })
  })

  it('returns the existing delivery for a tracked number and spends nothing', async () => {
    const parcel = mockParcel()
    const props = newProps()
    await call('read', 'list_deliveries', {}, props)
    const result = await call('write', 'add_delivery', { ...lamp, tracking_number: '1Z999AA10123456784' }, props)
    expect(result.structuredContent).toMatchObject({ status: 'duplicate', delivery: { description: 'Desk lamp' }, quota: { adds_left: 18 } })
    expect(parcel.adds).toBe(0)
  })

  it('answers CARRIER_UNKNOWN with close matches, spending nothing', async () => {
    const parcel = mockParcel()
    const result = await call('write', 'add_delivery', { ...lamp, carrier_code: 'upz' })
    expect(result.structuredContent?.code).toBe('CARRIER_UNKNOWN')
    expect(result.structuredContent?.suggestions.map((c: { code: string }) => c.code)).toContain('ups')
    expect(result.structuredContent?.suggestions.length).toBeLessThanOrEqual(3)
    expect(parcel.adds).toBe(0)
  })

  it('answers CARRIER_NEEDS_EXTRA when Apple has no email, spending nothing', async () => {
    const parcel = mockParcel()
    const result = await call('write', 'add_delivery', { ...lamp, carrier_code: 'apple' })
    expect(result.structuredContent).toEqual({ code: 'CARRIER_NEEDS_EXTRA', missing: 'email' })
    expect(parcel.adds).toBe(0)
    const ok = await call('write', 'add_delivery', { ...lamp, carrier_code: 'apple', email: 'me@example.com' })
    expect(ok.structuredContent?.status).toBe('added')
  })

  it('answers CARRIER_NEEDS_EXTRA when a postcode carrier has no postcode', async () => {
    mockParcel()
    const result = await call('write', 'add_delivery', { ...lamp, carrier_code: 'allied' })
    expect(result.structuredContent).toEqual({ code: 'CARRIER_NEEDS_EXTRA', missing: 'postcode' })
  })

  it.each([
    ['TRACKING_REJECTED', () => HttpResponse.json({ success: false, error_message: 'Unsupported carrier code was submitted' }, { status: 400 }), /Parcel rejected it: Unsupported carrier code was submitted/],
    ['ADD_LIMIT', () => new HttpResponse(null, { status: 429 }), /daily add limit is used up/],
    ['KEY_INVALID', () => HttpResponse.json({ success: false, error_message: 'Account not found' }, { status: 401 }), /reconnect/],
    ['UPSTREAM_UNAVAILABLE', () => new HttpResponse(null, { status: 500 }), /didn't respond/],
  ])('maps a Parcel failure to %s', async (code, answer, message) => {
    mockParcel({ add: answer })
    const result = await call('write', 'add_delivery', lamp)
    expect(result.structuredContent?.code).toBe(code)
    expect(result.content[0]?.text).toMatch(message)
  })
})
