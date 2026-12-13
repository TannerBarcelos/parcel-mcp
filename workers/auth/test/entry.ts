import { Agent } from 'agents'
import type { KeyValidation, ParcelAccountKeyCheck } from '@parcel-mcp/parcel'

export { default } from '../src/index'

/** Keys the fake recognizes; anything else is invalid. */
const fake = (prefix: string) => `${prefix}_${'x'.repeat(75 - prefix.length - 1)}`
export const FAKE_KEYS = { valid: fake('valid'), limited: fake('limited'), premium: fake('premium'), wrong: fake('wrong') }
export const RETRY_AT = Date.parse('2026-12-13T18:40:00Z')

/** Stands in for the MCP Worker's ParcelAccount, which the auth Worker reaches over a cross-script binding. */
export class FakeParcelAccount extends Agent<Cloudflare.Env> implements ParcelAccountKeyCheck {
  async validateKey(parcelKey: string): Promise<KeyValidation> {
    const checks = (await this.ctx.storage.get<number>('checks')) ?? 0
    await this.ctx.storage.put('checks', checks + 1)
    if (parcelKey === FAKE_KEYS.valid) return { kind: 'ok' }
    if (parcelKey === FAKE_KEYS.limited) return { kind: 'read_limit', retryAt: RETRY_AT }
    if (parcelKey === FAKE_KEYS.premium) return { kind: 'premium_required' }
    return { kind: 'key_invalid' }
  }

  async checks(): Promise<number> {
    return (await this.ctx.storage.get<number>('checks')) ?? 0
  }
}
