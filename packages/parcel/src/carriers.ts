import { z } from 'zod';
import snapshot from './carriers.snapshot.json';

export const carrierUrl = 'https://api.parcel.app/external/supported_carriers.json';

export const CarrierMap = z.record(z.string(), z.looseObject({
  name: z.string(),
  name_variations: z.record(z.string(), z.string()).optional(),
  extra_required: z.int().optional(),
})).refine(entries => Object.hasOwn(entries, 'pholder'), 'pholder carrier missing');
export type CarrierMap = z.infer<typeof CarrierMap>;

/** The list bundled at build time; `bun run carriers:sync` refreshes it. */
export const bundledCarriers: CarrierMap = snapshot;

export type CarrierNeeds = 'postcode' | 'email' | null;
export type Carrier = { code: string; name: string; needs: CarrierNeeds };

/**
 * Parcel marks some carriers with `extra_required`. Apple (the only carrier documented as needing
 * an email) has 2, so 2 is read as email and 1 as postcode. That mapping is an inference until
 * milestone 0 confirms it.
 */
export function carrierNeeds(extra?: number): CarrierNeeds {
  return extra === 1 ? 'postcode' : extra === 2 ? 'email' : null;
}

const toCarrier = (code: string, entry: CarrierMap[string]): Carrier =>
  ({ code, name: entry.name, needs: carrierNeeds(entry.extra_required) });

/** Exact lookup by carrier code, case-insensitive. */
export function findCarrier(code: string, carriers: CarrierMap = bundledCarriers): Carrier | null {
  const key = code.trim().toLowerCase();
  return Object.hasOwn(carriers, key) ? toCarrier(key, carriers[key]!) : null;
}

/**
 * Search order: exact code, exact name or name variation, then names and codes that start with
 * or contain the query. Case-insensitive throughout.
 */
export function lookupCarrier(query: string, limit = 5, carriers: CarrierMap = bundledCarriers): Carrier[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [];
  const ranked: Array<Carrier & { rank: number }> = [];
  for (const [code, entry] of Object.entries(carriers)) {
    const names = [entry.name, ...Object.values(entry.name_variations ?? {})].map(name => name.toLowerCase());
    const rank = code === needle ? 0
      : names.includes(needle) ? 1
      : names.some(name => name.startsWith(needle)) || code.startsWith(needle) ? 2
      : names.some(name => name.includes(needle)) ? 3
      : -1;
    if (rank >= 0) ranked.push({ ...toCarrier(code, entry), rank });
  }
  return ranked
    .sort((left, right) => left.rank - right.rank || left.name.localeCompare(right.name))
    .slice(0, limit)
    .map(({ rank: _rank, ...carrier }) => carrier);
}

/** Up to `limit` carriers whose code or name is close to an unknown code, for CARRIER_UNKNOWN. */
export function closeCarriers(code: string, carriers: CarrierMap = bundledCarriers, limit = 3): Carrier[] {
  const found = lookupCarrier(code, limit, carriers);
  if (found.length) return found;
  const needle = code.trim().toLowerCase();
  return Object.entries(carriers)
    .map(([key, entry]) => ({ carrier: toCarrier(key, entry), distance: editDistance(needle, key) }))
    .filter(({ distance }) => distance <= 2)
    .sort((left, right) => left.distance - right.distance)
    .slice(0, limit)
    .map(({ carrier }) => carrier);
}

function editDistance(left: string, right: string): number {
  let previous = Array.from({ length: right.length + 1 }, (_, index) => index);
  for (let i = 1; i <= left.length; i++) {
    const current = [i];
    for (let j = 1; j <= right.length; j++) {
      current[j] = Math.min(previous[j]! + 1, current[j - 1]! + 1, previous[j - 1]! + (left[i - 1] === right[j - 1] ? 0 : 1));
    }
    previous = current;
  }
  return previous[right.length]!;
}
