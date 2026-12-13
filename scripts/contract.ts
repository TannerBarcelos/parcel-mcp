import { ParcelClient } from '@parcel-mcp/parcel';

const key = process.env.PARCEL_API_KEY;
if (!key) throw new Error('Set PARCEL_API_KEY for one live active-deliveries request');
const result = await new ParcelClient(key).listDeliveries('active');
console.log({ kind: result.kind, status: result.status, count: result.kind === 'ok' ? result.value.length : undefined });
if (result.kind !== 'ok') process.exitCode = 1;
