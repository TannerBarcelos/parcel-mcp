/**
 * End-to-end check against running Workers: OAuth (DCR + PKCE + the key page), then every tool over MCP.
 * Spends at most 1 Parcel read (the key check, which seeds the cache) and no adds: add_delivery is only
 * tried with a tracking number that is already in the cached list, which is answered locally.
 * The grant is revoked at the end, so the key isn't left stored.
 *
 *   PARCEL_API_KEY=... bun run e2e                         # production URLs from the wrangler configs
 *   PARCEL_API_KEY=... E2E_MCP_URL=http://localhost:8787/mcp E2E_AUTH_URL=http://localhost:8788 bun run e2e
 */
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';

const key = process.env.PARCEL_API_KEY?.trim();
if (!key) throw new Error('Set PARCEL_API_KEY');
const MCP = process.env.E2E_MCP_URL ?? 'https://parcel-mcp.barcelos-m-tanner.workers.dev/mcp';
const AUTH = process.env.E2E_AUTH_URL ?? 'https://parcel-mcp-auth.barcelos-m-tanner.workers.dev';
const REDIRECT = 'http://localhost:33418/callback';

let failures = 0;
function check(name: string, ok: boolean, detail = '') {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? `  (${detail})` : ''}`);
  if (!ok) failures++;
}
const b64url = (bytes: ArrayBuffer | Uint8Array) => Buffer.from(new Uint8Array(bytes)).toString('base64url');

const health = await fetch(new URL('/health', MCP));
check('GET /health', health.status === 200);
const unauth = await fetch(MCP, { method: 'POST' });
check('POST /mcp without a token is 401', unauth.status === 401, unauth.headers.get('www-authenticate') ?? '');

const metadata = (await (await fetch(`${AUTH}/.well-known/oauth-authorization-server`)).json()) as Record<string, string>;
const registered = await fetch(metadata.registration_endpoint!, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ client_name: 'parcel-mcp e2e', redirect_uris: [REDIRECT], token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'] }),
});
const { client_id } = (await registered.json()) as { client_id: string };
check('dynamic client registration', registered.status === 201);

const verifier = b64url(crypto.getRandomValues(new Uint8Array(32)));
const challenge = b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
const query = new URLSearchParams({ response_type: 'code', client_id, redirect_uri: REDIRECT, state: 'e2e', code_challenge: challenge, code_challenge_method: 'S256', scope: 'mcp:read mcp:write offline_access', resource: MCP });
const page = await fetch(`${metadata.authorization_endpoint}?${query}`, { redirect: 'manual' });
const html = await page.text();
const handle = html.match(/name="handle" value="([^"]+)"/)?.[1];
const cookie = page.headers.getSetCookie().map(c => c.split(';')[0]).join('; ');
check('GET /authorize renders the key page', page.status === 200 && !!handle);

const submitted = await fetch(metadata.authorization_endpoint!, {
  method: 'POST',
  redirect: 'manual',
  headers: { 'Content-Type': 'application/x-www-form-urlencoded', Cookie: cookie },
  body: new URLSearchParams({ handle: handle!, decision: 'approve', parcelKey: key, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone, allowWrite: 'on' }),
});
const location = submitted.headers.get('location') ?? '';
check('POST /authorize accepts the key and redirects with a code', submitted.status === 302 && location.startsWith(REDIRECT),
  submitted.status === 302 ? '' : `status ${submitted.status}: ${(await submitted.text()).match(/role="alert">([^<]+)/)?.[1] ?? ''}`);
if (!location.startsWith(REDIRECT)) process.exit(1);

const tokenResponse = await fetch(metadata.token_endpoint!, {
  method: 'POST',
  headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams({ grant_type: 'authorization_code', code: new URL(location).searchParams.get('code')!, redirect_uri: REDIRECT, client_id, code_verifier: verifier, resource: MCP }),
});
const tokens = (await tokenResponse.json()) as { access_token: string; refresh_token: string; scope: string };
check('token exchange', tokenResponse.status === 200, `scope: ${tokens.scope}`);

const client = new Client({ name: 'parcel-mcp-e2e', version: '0.0.0' });
await client.connect(new StreamableHTTPClientTransport(new URL(MCP), { requestInit: { headers: { Authorization: `Bearer ${tokens.access_token}` } } }));
const tools = (await client.listTools()).tools.map(t => t.name).sort();
check('tools/list has all four tools', tools.join() === 'add_delivery,arriving_today,list_deliveries,lookup_carrier', tools.join(', '));

type Result = { isError?: boolean; structuredContent?: Record<string, any> };
const call = async (name: string, args: Record<string, unknown> = {}) => (await client.callTool({ name, arguments: args })) as Result;

const list = await call('list_deliveries', { include_events: true });
const deliveries = (list.structuredContent?.deliveries ?? []) as Array<{ tracking_number: string; carrier: { code: string }; status: { label: string } }>;
check('list_deliveries', !list.isError, `${deliveries.length} deliveries [${deliveries.map(d => d.status.label).join(', ')}], reads left ${list.structuredContent?.quota?.reads_left}`);

const today = await call('arriving_today');
check('arriving_today', !today.isError, `zone ${today.structuredContent?.timezone}, ${today.structuredContent?.arriving?.length} arriving, ${today.structuredContent?.delivered_today?.length} delivered today`);

const carrier = await call('lookup_carrier', { query: 'ups' });
check('lookup_carrier', carrier.structuredContent?.carriers?.[0]?.code === 'ups');

const unknown = await call('add_delivery', { tracking_number: 'E2E0000000', carrier_code: 'upz', description: 'e2e' });
check('add_delivery rejects an unknown carrier locally', unknown.structuredContent?.code === 'CARRIER_UNKNOWN');

if (deliveries[0]) {
  const duplicate = await call('add_delivery', { tracking_number: deliveries[0].tracking_number, carrier_code: deliveries[0].carrier.code, description: 'e2e duplicate check' });
  check('add_delivery answers a tracked number as a duplicate, spending nothing', duplicate.structuredContent?.status === 'duplicate', `adds left ${duplicate.structuredContent?.quota?.adds_left}`);
}
await client.close();

const revocation = metadata.revocation_endpoint ?? metadata.token_endpoint!;
const revoked = await fetch(revocation, {
  method: 'POST',
  headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams({ token: tokens.refresh_token, token_type_hint: 'refresh_token', client_id }),
});
check('grant revoked', revoked.ok, `status ${revoked.status}`);
const after = await fetch(MCP, { method: 'POST', headers: { Authorization: `Bearer ${tokens.access_token}`, 'Content-Type': 'application/json' }, body: '{}' });
check('the access token stops working after revocation', after.status === 401, `status ${after.status}`);

console.log(failures ? `\n${failures} check(s) failed` : '\nall checks passed');
process.exit(failures ? 1 : 0);
