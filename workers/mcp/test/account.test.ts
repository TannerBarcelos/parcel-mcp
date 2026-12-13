import { getAgentByName } from 'agents'
import { runInDurableObject } from 'cloudflare:test'
import { env } from 'cloudflare:workers'
import { HttpResponse } from 'msw'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { AddDeliveryInput } from '@parcel-mcp/parcel'
import type { ParcelAccount } from '../src/account'
import { AccountStorage, day, hour } from '../src/storage'
import { TEST_KEY, deliveries, mockParcel, network } from './helpers'

beforeAll(() => network.enable())
afterEach(() => network.resetHandlers())
afterAll(() => network.disable())

const START = Date.parse('2026-12-13T12:00:00Z')
const MINUTE = 60_000
type Clock = { now: number }

/** Runs `fn` inside a fresh ParcelAccount whose clock the test controls. */
async function withAccount<R>(fn: (account: ParcelAccount, clock: Clock, sql: SqlStorage) => Promise<R>): Promise<R> {
  const stub = await getAgentByName(env.PARCEL_ACCOUNT, `acct-${crypto.randomUUID()}`)
  return runInDurableObject(stub, async (account: ParcelAccount, state) => {
    const clock = { now: START }
    account.now = () => clock.now
    return fn(account, clock, state.storage.sql)
  })
}

const add = (tracking: string) => AddDeliveryInput.parse({ tracking_number: tracking, carrier_code: 'ups', description: 'Thing' })
const slow = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

describe('caching', () => {
  it('serves active from cache for 5 minutes, then reads again', () => withAccount(async (account, clock) => {
    const parcel = mockParcel()
    expect((await account.listDeliveries(TEST_KEY, 'active', 'r')).kind).toBe('ok')
    clock.now = START + 5 * MINUTE - 1
    await account.listDeliveries(TEST_KEY, 'active', 'r')
    expect(parcel.reads).toBe(1)
    clock.now = START + 5 * MINUTE
    await account.listDeliveries(TEST_KEY, 'active', 'r')
    expect(parcel.reads).toBe(2)
  }))

  it('serves recent from cache for 15 minutes, separately from active', () => withAccount(async (account, clock) => {
    const parcel = mockParcel()
    await account.listDeliveries(TEST_KEY, 'recent', 'r')
    clock.now = START + 14 * MINUTE
    await account.listDeliveries(TEST_KEY, 'recent', 'r')
    expect(parcel.reads).toBe(1)
    await account.listDeliveries(TEST_KEY, 'active', 'r')
    expect(parcel.reads).toBe(2)
    clock.now = START + 15 * MINUTE
    await account.listDeliveries(TEST_KEY, 'recent', 'r')
    expect(parcel.reads).toBe(3)
  }))

  it('makes one upstream call for two concurrent misses', () => withAccount(async account => {
    // The delay keeps the first request in flight while the second call arrives.
    const parcel = mockParcel({ list: async () => { await slow(20); return HttpResponse.json({ success: true, deliveries }) } })
    const first = account.listDeliveries(TEST_KEY, 'active', 'a')
    const second = account.listDeliveries(TEST_KEY, 'active', 'b')
    const [a, b] = await Promise.all([first, second])
    expect(parcel.reads).toBe(1)
    expect(a).toEqual(b)
  }))

  it('seeds the active cache when validating a key', () => withAccount(async account => {
    const parcel = mockParcel()
    expect(await account.validateKey(TEST_KEY, 'r')).toEqual({ kind: 'ok' })
    await account.listDeliveries(TEST_KEY, 'active', 'r')
    expect(parcel.reads).toBe(1)
  }))

  it('deletes cached deliveries after 24 hours without calls', () => withAccount(async (account, clock) => {
    mockParcel()
    await account.listDeliveries(TEST_KEY, 'active', 'r')
    clock.now = START + day - 1
    await account.cleanup()
    expect(account.peek('active')).not.toBeNull()
    clock.now = START + day
    await account.cleanup()
    expect(account.peek('active')).toBeNull()
  }))
})

describe('read budget', () => {
  it('allows 16 reads per rolling hour', () => withAccount(async (account, _clock, sql) => {
    const store = new AccountStorage(sql)
    for (let i = 0; i < 15; i++) store.record('read', START + i * 1000)
    expect(store.budget('read', 16, START + 20_000)).toEqual({ left: 1, until: 0 })
    store.record('read', START + 15_000)
    expect(store.budget('read', 16, START + 20_000)).toEqual({ left: 0, until: START + hour })
    // The first read leaves the window one hour after it was made.
    expect(store.budget('read', 16, START + hour).left).toBe(1)
  }))

  it('answers read_limit without calling Parcel when the budget is spent and nothing is cached', () => withAccount(async (account, _clock, sql) => {
    const parcel = mockParcel()
    const store = new AccountStorage(sql)
    for (let i = 0; i < 16; i++) store.record('read', START - i * MINUTE)
    const result = await account.listDeliveries(TEST_KEY, 'active', 'r')
    expect(result).toEqual({ kind: 'read_limit', retryAt: START - 15 * MINUTE + hour })
    expect(parcel.reads).toBe(0)
  }))

  it('returns the cached copy as stale when the budget is spent', () => withAccount(async (account, clock, sql) => {
    mockParcel()
    const fresh = await account.listDeliveries(TEST_KEY, 'active', 'r')
    const store = new AccountStorage(sql)
    for (let i = 0; i < 15; i++) store.record('read', START + 1000)
    clock.now = START + 10 * MINUTE
    const stale = await account.listDeliveries(TEST_KEY, 'active', 'r')
    expect(stale).toMatchObject({ kind: 'ok', fetchedAt: START, retryAt: START + hour, quota: { reads_left: 0 } })
    expect(fresh.kind === 'ok' && stale.kind === 'ok' && stale.deliveries).toEqual(fresh.kind === 'ok' && fresh.deliveries)
  }))

  it('blocks reads for an hour after Parcel answers with a rate limit', () => withAccount(async (account, clock) => {
    const parcel = mockParcel({ list: (_mode, call) => call === 1 ? new HttpResponse(null, { status: 429 }) : HttpResponse.json({ success: true, deliveries }) })
    expect(await account.listDeliveries(TEST_KEY, 'active', 'r')).toEqual({ kind: 'read_limit', retryAt: START + hour })
    clock.now = START + 30 * MINUTE
    expect((await account.listDeliveries(TEST_KEY, 'active', 'r')).kind).toBe('read_limit')
    expect(parcel.reads).toBe(1)
    clock.now = START + hour
    expect((await account.listDeliveries(TEST_KEY, 'active', 'r')).kind).toBe('ok')
    expect(parcel.reads).toBe(2)
  }))

  it('counts a read that Parcel rejects, and reports the bad key', () => withAccount(async account => {
    mockParcel({ list: () => HttpResponse.json({ success: false, error_message: 'Account not found' }, { status: 401 }) })
    expect((await account.listDeliveries(TEST_KEY, 'active', 'r')).kind).toBe('key_invalid')
    expect(account.quota().reads_left).toBe(15)
  }))
})

describe('adds', () => {
  it('allows 18 adds per rolling 24 hours', () => withAccount(async (account, _clock, sql) => {
    const store = new AccountStorage(sql)
    for (let i = 0; i < 18; i++) store.record('add', START + i * hour)
    expect(store.budget('add', 18, START + 18 * hour)).toEqual({ left: 0, until: START + day })
    expect(store.budget('add', 18, START + day).left).toBe(1)
  }))

  it('spends nothing on a tracking number that is already in a cached list', () => withAccount(async account => {
    const parcel = mockParcel()
    await account.listDeliveries(TEST_KEY, 'active', 'r')
    const result = await account.addDelivery(TEST_KEY, add('1Z999AA10123456784'), 'r')
    expect(result).toMatchObject({ kind: 'ok', duplicate: true, delivery: { description: 'Desk lamp' }, quota: { adds_left: 18 } })
    expect(parcel.adds).toBe(0)
  }))

  it('remembers an added tracking number for 24 hours', () => withAccount(async (account, clock) => {
    const parcel = mockParcel()
    expect(await account.addDelivery(TEST_KEY, add('NEW0000001'), 'r')).toMatchObject({ kind: 'ok', duplicate: false, quota: { adds_left: 17 } })
    expect(await account.addDelivery(TEST_KEY, add('NEW0000001'), 'r')).toMatchObject({ kind: 'ok', duplicate: true })
    expect(parcel.adds).toBe(1)
    clock.now = START + day
    expect(await account.addDelivery(TEST_KEY, add('NEW0000001'), 'r')).toMatchObject({ kind: 'ok', duplicate: false })
    expect(parcel.adds).toBe(2)
  }))

  it('sends one request for two concurrent adds of the same number', () => withAccount(async account => {
    const parcel = mockParcel({ add: async () => { await slow(20); return HttpResponse.json({ success: true }) } })
    const [a, b] = await Promise.all([account.addDelivery(TEST_KEY, add('SAME000001'), 'a'), account.addDelivery(TEST_KEY, add('SAME000001'), 'b')])
    expect(parcel.adds).toBe(1)
    expect([a, b].map(r => r.kind === 'ok' && r.duplicate).sort()).toEqual([false, true])
  }))

  it('counts an add that Parcel rejects and passes its message on', () => withAccount(async account => {
    mockParcel({ add: () => HttpResponse.json({ success: false, error_message: 'Invalid tracking number' }, { status: 400 }) })
    expect(await account.addDelivery(TEST_KEY, add('BAD0000001'), 'r')).toEqual({ kind: 'rejected', message: 'Invalid tracking number', status: 400 })
    expect(account.quota().adds_left).toBe(17)
  }))

  it('blocks adds for 24 hours after Parcel answers with a rate limit', () => withAccount(async (account, clock) => {
    const parcel = mockParcel({ add: () => new HttpResponse(null, { status: 429 }) })
    expect(await account.addDelivery(TEST_KEY, add('LIM0000001'), 'r')).toEqual({ kind: 'add_limit', retryAt: START + day })
    clock.now = START + hour
    expect((await account.addDelivery(TEST_KEY, add('LIM0000002'), 'r')).kind).toBe('add_limit')
    expect(parcel.adds).toBe(1)
  }))

  it('never writes the Parcel key to storage', () => withAccount(async (account, _clock, sql) => {
    mockParcel()
    await account.listDeliveries(TEST_KEY, 'active', 'r')
    await account.addDelivery(TEST_KEY, add('KEY0000001'), 'r')
    const tables = sql.exec<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE '_cf_%'").toArray()
    for (const { name } of tables) {
      const rows = JSON.stringify(sql.exec(`SELECT * FROM "${name}"`).toArray())
      expect(rows).not.toContain(TEST_KEY)
    }
  }))
})
