import { DeliveriesResponse, type AddDeliveryInput, type FilterMode, type ParcelDelivery } from './schemas';

export type Failure = { kind: 'rate_limited' | 'key_invalid' | 'premium_required' | 'upstream_error' }
  | { kind: 'rejected'; message: string };
export type Result<Value> = ({ kind: 'ok'; value: Value } | Failure) & { status?: number };

export class ParcelClient {
  constructor(private readonly key: string) {}

  async #request(path: string, input?: AddDeliveryInput): Promise<Result<ParcelDelivery[]>> {
    let status: number | undefined;
    try {
      const response = await fetch(`https://api.parcel.app/external/${path}`, {
        // Workers only support 'follow' and 'manual'; a redirect from Parcel is treated as an upstream error.
        method: input ? 'POST' : 'GET', redirect: 'manual', signal: AbortSignal.timeout(8000),
        headers: { 'api-key': this.key, ...(input && { 'Content-Type': 'application/json' }) },
        body: input ? JSON.stringify(input) : undefined,
      });
      status = response.status;
      if (status === 429) return { kind: 'rate_limited', status };
      if (status >= 500 || (status >= 300 && status < 400)) return { kind: 'upstream_error', status };
      const parsed = DeliveriesResponse.safeParse(await response.json().catch(() => null));
      const message = parsed.success ? parsed.data.error_message : undefined;
      if (!response.ok || !parsed.success || !parsed.data.success) {
        if (/rate limit|too many requests|quota|limit exceeded/i.test(message ?? '')) return { kind: 'rate_limited', status };
        if (/premium|subscription/i.test(message ?? '')) return { kind: 'premium_required', status };
        if (status === 401 || status === 403 || /api[ -]?key|unauthori[sz]ed/i.test(message ?? '')) return { kind: 'key_invalid', status };
        if (input && message) return { kind: 'rejected', message: message.replaceAll(this.key, '[redacted]').slice(0, 250), status };
        return { kind: 'upstream_error', status };
      }
      if (!input && !parsed.data.deliveries) return { kind: 'upstream_error', status };
      return { kind: 'ok', value: parsed.data.deliveries ?? [], status };
    } catch {
      return { kind: 'upstream_error', status };
    }
  }

  listDeliveries(mode: FilterMode) {
    return this.#request(`deliveries/?filter_mode=${mode}`);
  }

  async addDelivery(input: AddDeliveryInput): Promise<Result<null>> {
    const result = await this.#request('add-delivery/', input);
    return result.kind === 'ok' ? { ...result, value: null } : result;
  }
}
