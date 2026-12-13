# Parcel API notes (milestone 0)

Recorded on 2026-12-13 with a real Premium key (`packages/parcel/test/fixtures/recorded-*.json`, scrubbed).
The account had one delivery with one event, so some questions are still open.

## Settled

| Question | Answer |
| --- | --- |
| Invalid key | HTTP 401, `{"success":false,"error_message":"Account not found"}` |
| Missing key | HTTP 401, `{"success":false,"error_message":"No API key provided"}` |
| Rejected add | HTTP 400 with Parcel's reason, e.g. `"Unsupported carrier code was submitted"`. It counts against the 20 a day. |
| Event `date` format | `2026-12-11 16:05`: date first, minutes, no time zone |
| Key format | 75 characters of letters, digits and `_`. The key page accepts `[A-Za-z0-9_-]{32,128}`, and the logger drops any line with a run of 48+ such characters. |
| Rate-limit headers | None on a normal answer (no `x-ratelimit-*`), so the server can't read Parcel's remaining budget and keeps its own ledger |

## Still assumed

| Question | Assumed | Where | Why it's open |
| --- | --- | --- | --- |
| Rate-limit answer (either endpoint) | HTTP 429, or a message mentioning a limit | `ParcelClient` | Recording it means burning the key's hour; skipped on purpose. Use a throwaway key. |
| Premium lapsed | `success: false` with a message mentioning Premium or subscription | `ParcelClient` | Needs a lapsed account |
| `date_expected` format | Same shape as event dates | `arrivingToday` | No delivery with an expected date at recording time |
| Event order | Newest first | `shapeDelivery` | Only one event recorded |
| `recent` contains every `active` delivery | Unknown; modes cached separately | `ParcelAccount` TTLs | One delivery, present in both |
| `active` excludes delivered | Yes; `arriving_today` also peeks the cached `recent` list | `arriving-today.ts` | No delivered package at recording time |
| `extra_required` meaning | 1 = postcode, 2 = email | `carrierNeeds` | Undocumented |
| Add limit window | Rolling 24 hours (safer) | `AccountStorage.budget` | Undocumented |

Re-run the probe whenever the account has a delivery with an expected date and several events, or a
delivered package: `scripts/contract.ts` checks that a live read still parses.

## Parcel's terms

Parcel's docs and terms (parcelapp.net/help/api.html, parcel.app/privacy-with-terms.html, read 2026-12-13)
say nothing about hosted services, third-party integrations or sharing API keys. The API is described as
letting "premium users see their upcoming and active deliveries on other devices and platforms (e.g. Home
Assistant)", and the app terms say it "is not intended to be used for business purposes" and that a
subscription is for a single account. **Decision: this server stays personal.** Parcel support was not
contacted; ask support@parcelapp.net before inviting anyone else.

## OAuth library (milestone 2)

- Token lifetimes are the library defaults: access tokens 1 hour, grants 30 days fixed. `refreshTokenIdleTTL`
  would make grants slide while in use.
- Revoking the refresh token at `/oauth/token` (RFC 7009) removes the grant and its stored key, and the access
  token stops working immediately (checked by `bun run e2e`). Removing a connector in a client may not revoke,
  leaving the grant until it expires.
