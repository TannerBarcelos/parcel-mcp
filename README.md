# parcel-mcp

An MCP server for the [Parcel](https://parcelapp.net) delivery-tracking app, for Claude and Claude Code.
To run it yourself, follow [usage.md](usage.md).
It runs as two Cloudflare Workers: an OAuth authorization server that collects each user's Parcel API key,
and an MCP server whose tools sit on a per-key Durable Object that caches Parcel's data and counts its quotas.

| Tool | Does | Parcel quota |
| --- | --- | --- |
| `list_deliveries` | Active or recent deliveries, trimmed for tokens | 0 on a cache hit, 1 read on a miss |
| `arriving_today` | Out for delivery or expected today, plus delivered today, in the user's zone | same as `list_deliveries` |
| `lookup_carrier` | Carrier code by name, and whether it needs a postcode or email | none |
| `add_delivery` | Adds a package (only with the `mcp:write` scope) | 1 add, after every local check |

Parcel allows 20 reads an hour and 20 adds a day per key. This server uses at most 16 and 18, leaving room for
the key's other integrations, caches active deliveries for 5 minutes and recent ones for 15, and returns a stale
copy rather than an error when the hourly limit is used up.

## Layout

```
packages/parcel   Parcel client, Zod schemas, carriers, date math, output shaping (no cloudflare:* imports)
workers/auth      parcel-mcp-auth: OAuthAuthorizationServer, the /authorize key page, token validation RPC
workers/mcp       parcel-mcp: OAuthResourceServer -> createMcpHandler, tools, ParcelAccount Durable Object
scripts           carriers:sync (refresh the bundled carrier list), contract (one live read with a real key)
```

## Local development

Needs Bun and Node.js (Wrangler and the Vitest plugin run on Node).

```sh
bun install
cp workers/mcp/.dev.vars.example workers/mcp/.dev.vars
cp workers/auth/.dev.vars.example workers/auth/.dev.vars   # then set ACCOUNT_ID_SECRET: openssl rand -base64 32
bun run types
bun run dev          # mcp on :8787, auth on :8788
```

Connect with `claude mcp add --transport http parcel-dev http://localhost:8787/mcp`, or
`bunx @modelcontextprotocol/inspector`.

```sh
bun run typecheck
bun run test         # bun test for packages/parcel, Vitest in workerd for both Workers
bun run contract     # PARCEL_API_KEY=... spends one real read
```

## Deployed

- MCP: `https://parcel-mcp.barcelos-m-tanner.workers.dev/mcp`
- Auth: `https://parcel-mcp-auth.barcelos-m-tanner.workers.dev`

`PARCEL_API_KEY=... bun run e2e` runs the whole flow against it (OAuth, every tool, revocation) for at most one
Parcel read and no adds. Point it elsewhere with `E2E_MCP_URL` and `E2E_AUTH_URL`.

## Deploy from scratch

1. `bunx wrangler login`
2. `bunx wrangler kv namespace create OAUTH_KV` and put the id in `workers/auth/wrangler.jsonc`.
3. `bunx wrangler secret put ACCOUNT_ID_SECRET -c workers/auth/wrangler.jsonc` with 32 random bytes. Rotating it
   changes every account id, which resets caches and quota ledgers, so treat it as permanent.
4. Set the workers.dev URLs in both `wrangler.jsonc` files (they currently point at `barcelos-m-tanner`).
5. `bun run deploy` deploys `parcel-mcp` first (it defines `ParcelAccount`), then `parcel-mcp-auth`. If Wrangler
   refuses because `AUTH_SERVER` points at a Worker that doesn't exist yet, deploy the auth Worker once with its
   Durable Object binding commented out, then the MCP Worker, then the auth Worker again.
6. `claude mcp add --transport http parcel https://parcel-mcp.<subdomain>.workers.dev/mcp`, and add the same URL as
   a custom connector in Claude.

Moving to a custom domain means updating `ISSUER`, `MCP_SERVER_URL`, `AUTH_SERVER_URL` and `allowedHostnames` on
`createMcpHandler`. Tokens are bound to the old resource URL, so every user reconnects once.

## Personal use only

Parcel's terms don't cover hosted services, and its API is described as a way for Premium users to reach their
own deliveries. This deployment is for one user; ask support@parcelapp.net before inviting anyone else.

See [docs/parcel-api-notes.md](docs/parcel-api-notes.md) for the API behaviour still to confirm with a real key.
