import { Agent } from 'agents'
import { ParcelClient, normalizeTracking, log, type AccountProblem, type AddDeliveryInput, type KeyValidation, type ParcelAccountKeyCheck, type ParcelDelivery } from '@parcel-mcp/parcel'
import { AccountStorage, day, type Kind, type Mode } from './storage'

const ttl = { active: 300_000, recent: 900_000 }
export type Quota = { reads_left: number; adds_left: number }
export type Problem = AccountProblem
/** `retryAt` is set when the copy is stale because the read budget is used up. */
export type Listing = Problem | { kind: 'ok'; deliveries: ParcelDelivery[]; fetchedAt: number; retryAt?: number; quota: Quota }
export type Added = Problem | { kind: 'ok'; duplicate: boolean; delivery: ParcelDelivery; quota: Quota }

/**
 * One per Parcel key (named by its HMAC), so every client using that key shares one budget. The
 * key is passed in on each call and never stored. Only the public methods are reachable over RPC.
 */
export class ParcelAccount extends Agent<McpBindings> implements ParcelAccountKeyCheck {
  #storage?: AccountStorage
  #reads = new Map<Mode, Promise<Listing>>()
  #writes = new Map<string, Promise<Added>>()
  /** Replaced in tests, so hour and day windows can be tested without sleeping. */
  now = () => Date.now()

  get #store() {
    return this.#storage ??= new AccountStorage(this.ctx.storage.sql)
  }

  async #touch() {
    const now = this.now()
    this.#store.prune(now)
    this.#store.touch(now)
    if (!this.getSchedules().some(schedule => schedule.callback === 'cleanup')) {
      await this.schedule(new Date(now + day), 'cleanup')
    }
  }

  async cleanup() {
    this.#store.prune(this.now())
    const last = this.#store.lastActivity()
    if (last !== undefined) await this.schedule(new Date(last + day), 'cleanup')
  }

  #budget(kind: Kind) {
    const reserve = kind === 'read' ? this.env.READ_RESERVE : this.env.ADD_RESERVE
    return this.#store.budget(kind, 20 - Number(reserve), this.now())
  }

  #quota() {
    return { reads_left: this.#budget('read').left, adds_left: this.#budget('add').left }
  }

  #cached(mode: Mode) {
    const row = this.#store.cached(mode)
    if (row) return { deliveries: JSON.parse(row.body) as ParcelDelivery[], fetchedAt: row.fetched_at }
  }

  /** Spends one read (unless a fresh copy exists) and keeps the answer as the first active cache fill. */
  async validateKey(key: string, reqId: string): Promise<KeyValidation> {
    const result = await this.listDeliveries(key, 'active', reqId)
    if (result.kind !== 'ok') return result
    return result.retryAt ? { kind: 'read_limit', retryAt: result.retryAt } : { kind: 'ok' }
  }

  /** The cached copy for a mode, however old, without spending a read. */
  peek(mode: Mode): { deliveries: ParcelDelivery[]; fetchedAt: number } | null {
    return this.#cached(mode) ?? null
  }

  /** Quota left right now, without spending any. */
  quota(): Quota {
    return this.#quota()
  }

  async listDeliveries(key: string, mode: Mode, reqId: string): Promise<Listing> {
    await this.#touch()
    const cached = this.#cached(mode)
    const fields = { reqId, account: this.name, readsLeft: this.#budget('read').left }
    if (cached && this.now() - cached.fetchedAt < ttl[mode]) {
      log('info', 'parcel.list', { ...fields, cache: 'hit' })
      return { kind: 'ok', ...cached, quota: this.#quota() }
    }
    const running = this.#reads.get(mode)
    if (running) {
      log('info', 'parcel.list', { ...fields, cache: 'coalesced' })
      return running
    }
    const promise = this.#refresh(key, mode, reqId).finally(() => this.#reads.delete(mode))
    this.#reads.set(mode, promise)
    return promise
  }

  async #refresh(key: string, mode: Mode, reqId: string): Promise<Listing> {
    if (this.#budget('read').left) {
      const start = this.now()
      this.#store.record('read', start)
      const result = await new ParcelClient(key).listDeliveries(mode)
      const fetchedAt = this.now()
      log(result.kind === 'ok' ? 'info' : 'warn', 'parcel.list', { reqId, account: this.name,
        cache: 'miss', upstreamStatus: result.status, upstreamMs: fetchedAt - start, code: result.kind })
      if (result.kind === 'ok') {
        this.#store.save(mode, JSON.stringify(result.value), fetchedAt)
        return { kind: 'ok', deliveries: result.value, fetchedAt, quota: this.#quota() }
      }
      if (result.kind !== 'rate_limited') return result
      this.#store.block('read', fetchedAt)
    }
    const retryAt = this.#budget('read').until
    const cached = this.#cached(mode)
    if (!cached) return { kind: 'read_limit', retryAt }
    log('warn', 'parcel.list', { reqId, account: this.name, cache: 'stale', readsLeft: 0 })
    return { kind: 'ok', ...cached, retryAt, quota: this.#quota() }
  }

  async addDelivery(key: string, input: AddDeliveryInput, reqId: string): Promise<Added> {
    await this.#touch()
    const tracking = normalizeTracking(input.tracking_number)
    const running = this.#writes.get(tracking)
    if (running) {
      const result = await running
      return result.kind === 'ok' ? { ...result, duplicate: true } : result
    }
    for (const mode of ['active', 'recent'] as const) {
      const delivery = this.#cached(mode)?.deliveries.find(item => normalizeTracking(item.tracking_number) === tracking)
      if (delivery) return { kind: 'ok', duplicate: true, delivery, quota: this.#quota() }
    }
    const previous = this.#store.added(tracking, this.now())
    if (previous) return { kind: 'ok', duplicate: true, delivery: JSON.parse(previous), quota: this.#quota() }
    const promise = this.#add(key, input, reqId).finally(() => this.#writes.delete(tracking))
    this.#writes.set(tracking, promise)
    return promise
  }

  async #add(key: string, input: AddDeliveryInput, reqId: string): Promise<Added> {
    const budget = this.#budget('add')
    if (!budget.left) return { kind: 'add_limit', retryAt: budget.until }
    const start = this.now()
    this.#store.record('add', start)
    const result = await new ParcelClient(key).addDelivery(input)
    const now = this.now()
    log(result.kind === 'ok' ? 'info' : 'warn', 'parcel.add', { reqId, account: this.name,
      tracking: input.tracking_number, upstreamStatus: result.status, upstreamMs: now - start, code: result.kind })
    if (result.kind === 'rate_limited') {
      this.#store.block('add', now)
      return { kind: 'add_limit', retryAt: this.#budget('add').until }
    }
    if (result.kind !== 'ok') return result
    const { tracking_number, carrier_code, description } = input
    const delivery = { tracking_number, carrier_code, description, status_code: -1, events: [] }
    this.#store.remember(tracking_number, JSON.stringify(delivery), now)
    return { kind: 'ok', duplicate: false, delivery, quota: this.#quota() }
  }
}
