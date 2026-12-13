import {
  AuthorizationError,
  CimdFetchError,
  OAuthAuthorizationServer,
  type AuthRequest,
  type ConsentTransaction,
} from '@cloudflare/workers-oauth-provider'
import { getAgentByName, type Agent } from 'agents'
import { WorkerEntrypoint, env } from 'cloudflare:workers'
import { Hono } from 'hono'
import { z } from 'zod'
import { PARCEL_KEY_SHAPE, iconResponse, log, requestId, validTimezone, type AuthProps, type KeyValidation, type ParcelAccountKeyCheck } from '@parcel-mcp/parcel'
import { accountIdFor } from './account-id'
import { pageHeaders, renderAuthorize } from './authorize'

export const SCOPES = ['mcp:read', 'mcp:write', 'offline_access']

export const authorizationServer = new OAuthAuthorizationServer<AuthBindings>({
  issuer: env.ISSUER,
  resources: [env.MCP_SERVER_URL],
  scopesSupported: SCOPES,
  // Both on, so Claude and Claude Code can each use what they support.
  clientIdMetadataDocumentEnabled: true,
  clientRegistrationEndpoint: '/oauth/register',
})

const AuthorizeForm = z.object({
  handle: z.string().min(16).max(512),
  decision: z.enum(['approve', 'deny']),
  // Only needed to approve; checked below so that Cancel works with an empty field.
  parcelKey: z.string().trim().max(256).default(''),
  timezone: z.string().refine(validTimezone).catch('UTC'),
  allowWrite: z.literal('on').optional(),
})

type AccountAgent = Agent<Cloudflare.Env> & ParcelAccountKeyCheck

const app = new Hono<{ Bindings: AuthBindings }>()

async function showPage(
  consentFor: AuthRequest,
  transaction: ConsentTransaction,
  options: { allowWrite: boolean; error?: string; status?: number; extraHeaders?: Headers },
) {
  const oauth = authorizationServer.getOAuthApi(env)
  const consent = await oauth.describeConsent(consentFor)
  const scriptNonce = crypto.randomUUID().replaceAll('-', '')
  const headers = new Headers(transaction.headers)
  for (const cookie of options.extraHeaders?.getSetCookie() ?? []) headers.append('Set-Cookie', cookie)
  // The library's consent headers already forbid framing; a second CSP header is enforced alongside its own.
  for (const [name, value] of Object.entries(pageHeaders(scriptNonce))) {
    if (name === 'Content-Security-Policy') headers.append(name, value)
    else headers.set(name, value)
  }
  const html = await renderAuthorize({ consent, handle: transaction.handle, scriptNonce, allowWrite: options.allowWrite, error: options.error })
  return new Response(html, { status: options.status ?? 200, headers })
}

function plainError(message: string, status = 400) {
  return new Response(message, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } })
}

/** AuthorizationError without a safe redirect, and CIMD failures, are shown here, never redirected. */
function authorizationFailure(error: unknown) {
  if (error instanceof AuthorizationError && error.redirectTo) return Response.redirect(error.redirectTo, 302)
  if (error instanceof AuthorizationError) return plainError(`${error.description} Start again from your app.`)
  if (error instanceof CimdFetchError) return plainError('This app could not be verified. Start again from your app.')
  throw error
}

function validationMessage(result: Exclude<KeyValidation, { kind: 'ok' }>, timezone: string): string {
  switch (result.kind) {
    case 'key_invalid':
      return "Parcel didn't accept that API key. Check it at web.parcelapp.net and paste it again."
    case 'premium_required':
      return 'The Parcel API needs an active Parcel Premium subscription.'
    case 'read_limit':
    case 'add_limit':
    case 'rate_limited': {
      const after = 'retryAt' in result
        ? ` after ${new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', timeZone: timezone, timeZoneName: 'short' }).format(result.retryAt)}`
        : ' in an hour'
      return `The key may be fine, but Parcel's hourly limit for it is used up. Try again${after}.`
    }
    case 'rejected':
    case 'upstream_error':
      return "Parcel didn't respond. Try again in a few minutes."
  }
}

app.get('/authorize', async c => {
  const oauth = authorizationServer.getOAuthApi(c.env)
  try {
    const request = await oauth.parseAuthRequest(c.req.raw)
    await oauth.describeConsent(request) // first: a failed client lookup leaves nothing behind
    const transaction = await oauth.beginConsent(request)
    return showPage(request, transaction, { allowWrite: true })
  } catch (error) {
    return authorizationFailure(error)
  }
})

app.post('/authorize', async c => {
  const reqId = requestId(c.req.raw)
  const ip = c.req.header('cf-connecting-ip') ?? 'unknown'
  if (!(await c.env.AUTHORIZE_LIMITER.limit({ key: ip })).success) {
    log('warn', 'authorize.rate_limited', { reqId })
    return plainError('Too many attempts. Wait a minute, then try again.', 429)
  }
  const form = AuthorizeForm.safeParse(await c.req.parseBody())
  if (!form.success) return plainError('Bad request.')
  const { handle, decision, parcelKey, timezone, allowWrite } = form.data
  const oauth = authorizationServer.getOAuthApi(c.env)

  try {
    if (decision === 'deny') {
      const denied = await oauth.denyConsent(c.req.raw, handle)
      return new Response(null, { status: 302, headers: denied.headers })
    }
    // Consumes the single-use handle, which is bound to this browser: covers CSRF and replay.
    const scope = ['mcp:read', ...(allowWrite ? ['mcp:write'] : []), 'offline_access']
    const approved = await oauth.approveConsent(c.req.raw, handle, { scope })

    // A malformed key is caught here, so a paste mistake doesn't spend one of Parcel's hourly reads.
    const keyProblem = !parcelKey ? 'Paste your Parcel API key.'
      : !PARCEL_KEY_SHAPE.test(parcelKey) ? "That doesn't look like a Parcel API key. Copy it again from web.parcelapp.net."
      : undefined
    let result: KeyValidation | undefined
    let accountId = ''
    if (!keyProblem) {
      accountId = await accountIdFor(c.env.ACCOUNT_ID_SECRET, parcelKey)
      const account = await getAgentByName(c.env.PARCEL_ACCOUNT as DurableObjectNamespace<AccountAgent>, accountId)
      result = await account.validateKey(parcelKey, reqId) // spends 1 read and seeds the active cache
      log(result.kind === 'ok' ? 'info' : 'warn', 'authorize.key_checked', { reqId, account: accountId, code: result.kind })
    }
    if (keyProblem || (result && result.kind !== 'ok')) {
      const retry = await oauth.beginConsent(approved.request)
      const error = keyProblem ?? validationMessage(result as Exclude<KeyValidation, { kind: 'ok' }>, timezone)
      return showPage(approved.request, retry, { allowWrite: !!allowWrite, error, status: 400, extraHeaders: approved.headers })
    }

    const { redirectTo } = await oauth.completeAuthorization({
      request: approved.request,
      userId: accountId,
      metadata: { label: `Parcel key ending ${parcelKey.slice(-4)}` },
      scope: approved.request.scope.filter(s => SCOPES.includes(s)),
      props: { accountId, parcelKey, timezone } satisfies AuthProps,
    })
    log('info', 'authorize.completed', { reqId, account: accountId })
    approved.headers.set('Location', redirectTo)
    return new Response(null, { status: 302, headers: approved.headers })
  } catch (error) {
    return authorizationFailure(error)
  }
})

// Metadata, registration, token and revocation endpoints belong to the library.
// Hono types its own narrower ExecutionContext; the runtime object is the Workers one.
app.all('*', c => authorizationServer.fetch(c.req.raw, c.env, c.executionCtx as unknown as ExecutionContext))

export default class AuthServer extends WorkerEntrypoint<AuthBindings> {
  fetch(request: Request) {
    return iconResponse(request) ?? app.fetch(request, this.env, this.ctx)
  }

  /** Called by the MCP Worker over the AUTH_SERVER service binding. */
  validateToken(resource: string, token: string) {
    return authorizationServer.validateToken<AuthProps>(resource, token, this.env)
  }
}
