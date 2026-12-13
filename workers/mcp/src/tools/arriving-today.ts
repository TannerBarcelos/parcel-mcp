import type { McpServer } from '@modelcontextprotocol/server'
import { ArrivingTodayInput, arrivingToday, log, normalizeTracking, type ParcelDelivery } from '@parcel-mcp/parcel'
import { loadCarriers } from '../carriers'
import type { Session } from '../server'
import { account, listingMeta, problemResult, quotaLine, shaper } from './common'
import { toolOk } from './result'

export function registerArrivingToday(server: McpServer, session: Session) {
  server.registerTool(
    'arriving_today',
    {
      title: 'Arriving today',
      description:
        "Packages expected today in the user's time zone (out for delivery, or an expected window that includes " +
        'today), and packages already delivered today. Uses the same cached data as list_deliveries.',
      inputSchema: ArrivingTodayInput,
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ timezone }) => {
      const zone = timezone ?? session.timezone
      const stub = await account(session)
      const listing = await stub.listDeliveries(session.parcelKey, 'active', session.reqId)
      if (listing.kind !== 'ok') return problemResult(listing, session)
      // Delivered packages may only be in the 'recent' list. Use a cached copy if there is one; never spend a read on it.
      const recent = await stub.peek('recent')
      const seen = new Set(listing.deliveries.map(d => normalizeTracking(d.tracking_number)))
      const extra = (recent?.deliveries ?? []).filter((d: ParcelDelivery) => d.status_code === 0 && !seen.has(normalizeTracking(d.tracking_number)))
      const { arriving, delivered_today } = arrivingToday([...listing.deliveries, ...extra], zone)
      const shape = shaper(await loadCarriers())
      const meta = listingMeta(listing, { ...session, timezone: zone })
      const structured = { timezone: zone, arriving: arriving.map(shape), delivered_today: delivered_today.map(shape), ...meta }
      log('info', 'tool.done', { reqId: session.reqId, tool: 'arriving_today', account: session.accountId, readsLeft: listing.quota.reads_left })
      const summary = `${arriving.length} arriving and ${delivered_today.length} delivered today (${zone}), as of ${meta.as_of}. ` +
        (meta.note ?? quotaLine(listing.quota))
      return toolOk(`${summary}\n${JSON.stringify({ arriving: structured.arriving, delivered_today: structured.delivered_today })}`, structured)
    },
  )
}
