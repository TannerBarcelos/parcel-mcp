import { cloudflareTest } from '@cloudflare/vitest-plugin'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  plugins: [
    cloudflareTest({
      wrangler: { configPath: './wrangler.jsonc' },
      miniflare: {
        bindings: {
          MCP_SERVER_URL: 'http://localhost:8787/mcp',
          AUTH_SERVER_URL: 'http://localhost:8788',
        },
        // Tests pass their own AUTH_SERVER with a fixed validateToken (see test/helpers.ts), which keeps
        // them independent of the OAuth library's token format. This stub only satisfies the binding.
        serviceBindings: {
          AUTH_SERVER: () => new Response('AUTH_SERVER is stubbed in tests', { status: 501 }),
        },
      },
    }),
  ],
  test: { include: ['test/**/*.test.ts'] },
})
