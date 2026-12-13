import type { ConsentDescription } from '@cloudflare/workers-oauth-provider'
import type { FC } from 'hono/jsx'

export type AuthorizePageProps = {
  consent: ConsentDescription
  handle: string
  scriptNonce: string
  allowWrite: boolean
  error?: string
}

const styles = `
  :root { color-scheme: light dark; --fg: #1a1a1a; --muted: #5c5c5c; --bg: #fafaf7; --card: #fff; --line: #ddd; --accent: #2f5bd3; --warn: #8a4b00; --err: #b42318; }
  @media (prefers-color-scheme: dark) { :root { --fg: #ececec; --muted: #a3a3a3; --bg: #151515; --card: #1f1f1f; --line: #333; --accent: #7fa2ff; --warn: #f0b25a; --err: #ff8a80; } }
  * { box-sizing: border-box; }
  body { margin: 0; font: 16px/1.5 system-ui, sans-serif; color: var(--fg); background: var(--bg); }
  main { max-width: 32rem; margin: 2rem auto; padding: 1.5rem; background: var(--card); border: 1px solid var(--line); border-radius: 12px; }
  h1 { font-size: 1.35rem; margin: 0 0 .75rem; }
  p, li { color: var(--muted); }
  strong { color: var(--fg); }
  label { display: block; font-weight: 600; margin: 1rem 0 .35rem; }
  input[type=password] { width: 100%; padding: .6rem .7rem; font: inherit; border: 1px solid var(--line); border-radius: 8px; background: var(--bg); color: var(--fg); }
  .check { display: flex; gap: .5rem; align-items: flex-start; font-weight: 400; color: var(--fg); }
  .warn { color: var(--warn); }
  .error { color: var(--err); font-weight: 600; }
  .actions { display: flex; gap: .75rem; margin-top: 1.25rem; }
  button { font: inherit; padding: .6rem 1.1rem; border-radius: 8px; border: 1px solid var(--line); background: var(--card); color: var(--fg); cursor: pointer; }
  button.primary { background: var(--accent); border-color: var(--accent); color: #fff; }
  @media (max-width: 36rem) { main { margin: 0; border-radius: 0; border-width: 0 0 1px; } }
`

// Fills the hidden time zone field from the browser, so arriving_today knows what "today" is.
const timezoneScript = `document.getElementById('timezone').value = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'`

/** hono/jsx escapes every interpolated value, which matters: client names come from the client. */
const AuthorizePage: FC<AuthorizePageProps> = ({ consent, handle, scriptNonce, allowWrite, error }) => (
  <html lang="en">
    <head>
      <meta charset="utf-8" />
      <meta name="viewport" content="width=device-width, initial-scale=1" />
      <meta name="referrer" content="no-referrer" />
      <title>Connect Parcel</title>
      <link rel="icon" href="/favicon.svg" type="image/svg+xml" />
      <link rel="icon" href="/favicon.ico" sizes="48x48" />
      <style>{styles}</style>
    </head>
    <body>
      <main>
        <h1>Connect {consent.clientName} to your Parcel deliveries</h1>
        <p>
          {consent.clientDomain
            ? <>Published by <strong>{consent.clientDomain}</strong>. </>
            : <>This app registered itself, so its name is not verified. </>}
          Access will be sent to <strong>{consent.redirectHost}</strong>.
        </p>
        {consent.redirectIsLoopback && (
          <p class="warn"><strong>This sends access to an app on your computer.</strong> Continue only if you just started connecting from it.</p>
        )}
        <p>It will be able to read your deliveries in Parcel. Your API key is stored encrypted with this connection and is never shown back to the app.</p>
        {error && <p class="error" role="alert">{error}</p>}
        <form method="post" action="/authorize">
          <input type="hidden" name="handle" value={handle} />
          <input type="hidden" name="timezone" id="timezone" value="UTC" />
          <label for="parcelKey">Parcel API key</label>
          <input type="password" name="parcelKey" id="parcelKey" required minlength={32} maxlength={128} autocomplete="off" spellcheck={false} autofocus />
          <p>Make one at <strong>web.parcelapp.net</strong> (needs Parcel Premium). Checking it uses 1 of Parcel's 20 hourly reads for your key.</p>
          <label class="check">
            <input type="checkbox" name="allowWrite" value="on" checked={allowWrite} />
            <span>Also let it add packages to Parcel (Parcel allows 20 adds a day)</span>
          </label>
          <div class="actions">
            <button type="submit" name="decision" value="approve" class="primary">Connect</button>
            <button type="submit" name="decision" value="deny" formnovalidate>Cancel</button>
          </div>
        </form>
      </main>
      <script nonce={scriptNonce} dangerouslySetInnerHTML={{ __html: timezoneScript }} />
    </body>
  </html>
)

export async function renderAuthorize(props: AuthorizePageProps): Promise<string> {
  return `<!doctype html>${await (<AuthorizePage {...props} />).toString()}`
}

/** Headers for every response that shows the page, on top of the library's consent headers. */
export function pageHeaders(scriptNonce: string): Record<string, string> {
  return {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Security-Policy': `default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${scriptNonce}'; img-src 'self'; base-uri 'none'; frame-ancestors 'none'`,
    'X-Frame-Options': 'DENY',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
  }
}
