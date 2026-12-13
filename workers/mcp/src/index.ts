import {
  OAuthResourceServer,
  insufficientScope,
  type AuthorizationServerBinding,
  type OAuthResourceContext,
} from '@cloudflare/workers-oauth-provider'
import { createMcpHandler } from 'agents/mcp/server'
import { env } from 'cloudflare:workers'
import { iconResponse, requestId, type AuthProps } from '@parcel-mcp/parcel'
import { createServer, type Session } from './server'

export { ParcelAccount } from './account'

const mcpUrl = new URL(env.MCP_SERVER_URL)

/** Browser Origins allowed to call /mcp. Most MCP clients send none, which is always allowed. */
const allowedOriginHostnames = ['localhost', '127.0.0.1', mcpUrl.hostname]

/** The protected resource: every request has a valid token for MCP_SERVER_URL by the time it gets here. */
async function handleMcp(request: Request, workerEnv: McpBindings, ctx: OAuthResourceContext<AuthProps>) {
  // requiredScopes is advertised, not enforced, so the read scope is checked here.
  if (!ctx.auth.scope.includes('mcp:read')) return insufficientScope(ctx.auth, ['mcp:read'])
  const session: Session = { ...ctx.props, scopes: ctx.auth.scope, reqId: requestId(request) }
  const handler = createMcpHandler(createServer, {
    route: mcpUrl.pathname,
    allowedOriginHostnames,
    authContext: { props: session },
  })
  return handler(request, workerEnv, ctx)
}

const resourceServer = new OAuthResourceServer<McpBindings, AuthProps>({
  resourceMetadata: {
    resource: env.MCP_SERVER_URL,
    authorization_servers: [env.AUTH_SERVER_URL],
    resource_name: 'Parcel',
  },
  requiredScopes: ['mcp:read'],
  // Tokens are checked by the auth Worker over the service binding, so this Worker needs no KV.
  validateToken: workerEnv => (workerEnv.AUTH_SERVER as unknown as AuthorizationServerBinding<AuthProps>).validateToken,
  handler: { fetch: handleMcp },
})

export default {
  fetch(request, workerEnv, ctx) {
    // The health check and the icon are public, so they're routed before the resource server.
    if (new URL(request.url).pathname === '/health') return Response.json({ ok: true })
    const icon = iconResponse(request)
    if (icon) return icon
    return resourceServer.fetch(request, workerEnv, ctx)
  },
} satisfies ExportedHandler<McpBindings>
