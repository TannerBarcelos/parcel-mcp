import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { setupNetwork } from '@msw/cloudflare'
import { createExecutionContext } from 'cloudflare:test'
import { env } from 'cloudflare:workers'
import { http, HttpResponse } from 'msw'
import type { AuthProps } from '@parcel-mcp/parcel'
import worker from '../src/index'

export const network = setupNetwork()
export const MCP_URL = 'http://localhost:8787/mcp'
export const PARCEL = 'https://api.parcel.app/external'
export const TEST_KEY = 'pk_test_0123456789abcdef'

/** Synthetic until milestone 0 records real responses; the shapes follow Parcel's docs. */
export const deliveries = [
  {
    carrier_code: 'ups', description: 'Desk lamp', status_code: 4, tracking_number: '1Z999AA10123456784',
    date_expected: '2026-12-13', events: [{ event: 'Out for delivery', date: '2026-12-13 07:02', location: 'Springfield, IL' }],
  },
  {
    carrier_code: 'usps', description: 'Books', status_code: 2, tracking_number: '9400100000000000000000',
    date_expected: '2026-12-15', events: [{ event: 'In transit', date: '2026-12-12 18:00' }],
  },
]

export type ParcelMock = { reads: number; adds: number; lastAddBody?: unknown }

/**
 * Parcel's API under msw. `list` and `add` decide each answer; the counters show how much quota a
 * test would have spent. The carriers JSON answers 503 so the bundled snapshot is used.
 */
export function mockParcel(options: {
  list?: (mode: string, call: number) => Response | Promise<Response>
  add?: (body: unknown, call: number) => Response | Promise<Response>
} = {}): ParcelMock {
  const counts: ParcelMock = { reads: 0, adds: 0 }
  network.use(
    http.get(`${PARCEL}/deliveries/`, async ({ request }) => {
      counts.reads++
      const mode = new URL(request.url).searchParams.get('filter_mode') ?? 'recent'
      return (await options.list?.(mode, counts.reads)) ?? HttpResponse.json({ success: true, deliveries })
    }),
    http.post(`${PARCEL}/add-delivery/`, async ({ request }) => {
      counts.adds++
      counts.lastAddBody = await request.json()
      return (await options.add?.(counts.lastAddBody, counts.adds)) ?? HttpResponse.json({ success: true })
    }),
    http.get(`${PARCEL}/supported_carriers.json`, () => new HttpResponse(null, { status: 503 })),
  )
  return counts
}

type FakeToken = { scope: string[] }

/** The MCP Worker's env with an AUTH_SERVER whose validateToken returns fixed props. */
export function testEnv(props: AuthProps, tokens: Record<string, FakeToken>) {
  const AUTH_SERVER = {
    validateToken: async (resource: string, token: string) => {
      const found = tokens[token]
      if (!found) return null
      return {
        props, audience: resource, scope: found.scope, userId: props.accountId, clientId: 'test-client',
        expiresAt: Math.floor(Date.now() / 1000) + 3600,
      }
    },
  }
  return { ...env, AUTH_SERVER } as unknown as McpBindings
}

/** Calls the Worker in-process. Adds the Host header a real request always carries. */
export async function callWorker(request: Request, workerEnv: McpBindings): Promise<Response> {
  const withHost = new Request(request)
  if (!withHost.headers.has('Host')) withHost.headers.set('Host', new URL(request.url).host)
  return worker.fetch(withHost as Parameters<typeof worker.fetch>[0], workerEnv, createExecutionContext())
}

/** An MCP SDK client talking to the Worker in-process. */
export async function connect(workerEnv: McpBindings, token: string) {
  const client = new Client({ name: 'parcel-mcp-test', version: '0.0.0' })
  const transport = new StreamableHTTPClientTransport(new URL(MCP_URL), {
    fetch: (url, init) => callWorker(new Request(url, init), workerEnv),
    requestInit: { headers: { Authorization: `Bearer ${token}` } },
  })
  await client.connect(transport)
  return client
}

export function newProps(overrides: Partial<AuthProps> = {}): AuthProps {
  return { accountId: `acct-${crypto.randomUUID()}`, parcelKey: TEST_KEY, timezone: 'America/Chicago', ...overrides }
}
