import { cloudflareTest } from '@cloudflare/vitest-plugin'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  plugins: [
    cloudflareTest({
      // Re-exports the real Worker next to a fake ParcelAccount, so the cross-Worker Durable Object
      // binding resolves locally and key checks are deterministic.
      main: './test/entry.ts',
      wrangler: { configPath: './wrangler.jsonc' },
      miniflare: {
        bindings: {
          ISSUER: 'http://localhost:8788',
          MCP_SERVER_URL: 'http://localhost:8787/mcp',
          ACCOUNT_ID_SECRET: 'test-secret-test-secret-test-secret-0123',
        },
        durableObjects: { PARCEL_ACCOUNT: { className: 'FakeParcelAccount', useSQLite: true } },
      },
    }),
  ],
  test: { include: ['test/**/*.test.ts'] },
})
