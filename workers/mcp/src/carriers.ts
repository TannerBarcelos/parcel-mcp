import { CarrierMap, bundledCarriers, carrierUrl } from '@parcel-mcp/parcel'

const DAY_SECONDS = 86_400
const ISOLATE_TTL = 10 * 60_000
let memo: { carriers: CarrierMap; until: number } | undefined

/**
 * Parcel's public carrier list, cached for a day at the edge and for a few minutes in the isolate.
 * It doesn't count against anyone's quota. Any failure falls back to the bundled snapshot.
 */
export async function loadCarriers(now = Date.now()): Promise<CarrierMap> {
  if (memo && memo.until > now) return memo.carriers
  let carriers = bundledCarriers
  try {
    const response = await fetch(carrierUrl, {
      redirect: 'manual',
      signal: AbortSignal.timeout(3_000),
      cf: { cacheEverything: true, cacheTtl: DAY_SECONDS },
    })
    const parsed = response.ok ? CarrierMap.safeParse(await response.json()) : undefined
    if (parsed?.success) carriers = parsed.data
  } catch {
    // keep the snapshot
  }
  memo = { carriers, until: now + ISOLATE_TTL }
  return carriers
}

/** Test seam: forget the isolate copy. */
export function resetCarrierCache() {
  memo = undefined
}
