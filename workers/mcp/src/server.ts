import { McpServer } from '@modelcontextprotocol/server'
import { getMcpAuthContext } from 'agents/mcp/server'
import { env } from 'cloudflare:workers'
import { mcpIcons, type AuthProps } from '@parcel-mcp/parcel'
import { registerAddDelivery } from './tools/add-delivery'
import { registerArrivingToday } from './tools/arriving-today'
import { registerListDeliveries } from './tools/list-deliveries'
import { registerLookupCarrier } from './tools/lookup-carrier'

/** What each request's tools know about the caller: the grant's props plus the token's scopes. */
export type Session = AuthProps & { scopes: string[]; reqId: string }

/** A fresh server per request; createMcpHandler never shares one between requests. */
export function createServer() {
  const server = new McpServer({
    name: 'parcel',
    title: 'Parcel',
    version: '0.1.0',
    // Clients that support SEP-973 show this; claude.ai custom connectors ignore it for now (claude-ai-mcp#152).
    icons: mcpIcons(new URL(env.MCP_SERVER_URL).origin),
  })
  const session = getMcpAuthContext()?.props as Session | undefined
  if (!session?.accountId) throw new Error('MCP request without auth props')
  registerListDeliveries(server, session)
  registerArrivingToday(server, session)
  registerLookupCarrier(server, session)
  if (session.scopes.includes('mcp:write')) registerAddDelivery(server, session)
  return server
}
