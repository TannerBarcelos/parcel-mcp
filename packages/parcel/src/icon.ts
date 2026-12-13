import { FAVICON_ICO_BASE64, ICON_PNG_192_BASE64, ICON_SVG } from './icon.generated';

const decode = (base64: string) => Uint8Array.from(atob(base64), char => char.charCodeAt(0));

const ASSETS: Record<string, { type: string; body: () => string | Uint8Array }> = {
  '/favicon.ico': { type: 'image/x-icon', body: () => decode(FAVICON_ICO_BASE64) },
  '/favicon.svg': { type: 'image/svg+xml', body: () => ICON_SVG },
  '/icon.svg': { type: 'image/svg+xml', body: () => ICON_SVG },
  '/icon.png': { type: 'image/png', body: () => decode(ICON_PNG_192_BASE64) },
};

/** The connector icon at a well-known path, or null. Public and cacheable: it's the same for everyone. */
export function iconResponse(request: Request): Response | null {
  if (request.method !== 'GET' && request.method !== 'HEAD') return null;
  const asset = ASSETS[new URL(request.url).pathname];
  if (!asset) return null;
  return new Response(request.method === 'HEAD' ? null : asset.body(), {
    headers: { 'Content-Type': asset.type, 'Cache-Control': 'public, max-age=86400', 'X-Content-Type-Options': 'nosniff' },
  });
}

/** MCP `icons` for serverInfo (SEP-973), served from `origin`. */
export function mcpIcons(origin: string) {
  return [
    { src: `${origin}/icon.svg`, mimeType: 'image/svg+xml', sizes: ['any'] },
    { src: `${origin}/icon.png`, mimeType: 'image/png', sizes: ['192x192'] },
  ];
}
