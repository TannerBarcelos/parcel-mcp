import { getAgentByName } from 'agents'
import { env } from 'cloudflare:workers'
import { findCarrier, shapeDelivery, type CarrierMap, type ParcelDelivery } from '@parcel-mcp/parcel'
import type { Listing, ParcelAccount, Problem, Quota } from '../account'
import type { Session } from '../server'
import { formatTime, minutesAgo, toolError, type ToolError } from './result'

type Promisified<T> = { [K in keyof T]: T[K] extends (...args: infer A) => infer R ? (...args: A) => Promise<Awaited<R>> : never }

/**
 * The RPC surface tools use. Typed by hand because Rpc's serializable mapping turns Parcel's loose
 * delivery objects (an index signature of unknown) into never; structured clone copies them fine.
 */
export type AccountRpc = Promisified<Pick<ParcelAccount, 'listDeliveries' | 'addDelivery' | 'peek' | 'quota'>>

/** The caller's ParcelAccount. Every call that spends Parcel quota goes through it. */
export async function account(session: Session): Promise<AccountRpc> {
  return (await getAgentByName(env.PARCEL_ACCOUNT, session.accountId)) as unknown as AccountRpc
}

export type OkListing = Extract<Listing, { kind: 'ok' }>

/** Freshness and quota, carried by every list result. */
export function listingMeta(listing: OkListing, session: Session, now = Date.now()) {
  const stale = listing.retryAt !== undefined
  const note = stale
    ? `Parcel's hourly limit is used up; this is from ${minutesAgo(listing.fetchedAt, now)}; ` +
      `the next refresh is possible at ${formatTime(listing.retryAt!, session.timezone, now)}.`
    : undefined
  return {
    as_of: new Date(listing.fetchedAt).toISOString(),
    stale,
    ...(note && { note }),
    quota: listing.quota,
  }
}

export function quotaLine(quota: Quota) {
  return `${quota.reads_left} Parcel reads left this hour, ${quota.adds_left} adds left today.`
}

/** The error table: one sentence the model can pass on, and a stable code. */
export function problemResult(problem: Problem, session: Session, now = Date.now()): ToolError {
  switch (problem.kind) {
    case 'key_invalid':
      return toolError('KEY_INVALID', 'Parcel rejected the saved API key. Make a new key at web.parcelapp.net, then reconnect the Parcel connector.')
    case 'premium_required':
      return toolError('PREMIUM_REQUIRED', 'The Parcel API needs an active Parcel Premium subscription.')
    case 'read_limit':
    case 'rate_limited':
      return toolError('READ_LIMIT', `Parcel's hourly limit is used up and nothing is cached yet. Try again after ${
        'retryAt' in problem ? formatTime(problem.retryAt, session.timezone, now) : 'an hour'}.`,
        'retryAt' in problem ? { retry_at: new Date(problem.retryAt).toISOString() } : {})
    case 'add_limit':
      return toolError('ADD_LIMIT', `Parcel's daily add limit is used up. The next add is possible after ${
        formatTime(problem.retryAt, session.timezone, now)}.`, { retry_at: new Date(problem.retryAt).toISOString() })
    case 'rejected':
      return toolError('TRACKING_REJECTED', `Parcel rejected it: ${problem.message}`)
    case 'upstream_error':
      return toolError('UPSTREAM_UNAVAILABLE', "Parcel didn't respond. Try again in a few minutes.")
  }
}

export function shaper(carriers: CarrierMap, includeEvents = false, maxEvents = 3) {
  const carrierName = (code: string) => findCarrier(code, carriers)?.name
  return (delivery: ParcelDelivery) => shapeDelivery(delivery, { carrierName, includeEvents, maxEvents })
}
