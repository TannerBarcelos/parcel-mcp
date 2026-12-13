/**
 * accountId = base64url(HMAC-SHA256(secret, parcelKey)). Stable per key, names the user's
 * ParcelAccount, safe to log in short form, and useless without the server secret.
 */
export async function accountIdFor(secret: string, parcelKey: string): Promise<string> {
  if (secret.length < 32) throw new Error('ACCOUNT_ID_SECRET must be at least 32 characters')
  const encoder = new TextEncoder()
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(parcelKey)))
  return btoa(String.fromCharCode(...mac)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
}
