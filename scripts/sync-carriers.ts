import { CarrierMap, carrierUrl } from '@parcel-mcp/parcel';

const response = await fetch(carrierUrl, { redirect: 'error', signal: AbortSignal.timeout(8000) });
if (!response.ok) throw new Error(`Carrier download failed: ${response.status}`);
const carriers = CarrierMap.parse(await response.json());
await Bun.write(new URL('../packages/parcel/src/carriers.snapshot.json', import.meta.url), JSON.stringify(carriers, null, 2) + '\n');
console.log(`Synced ${Object.keys(carriers).length} carriers`);
