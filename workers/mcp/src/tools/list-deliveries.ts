import type { McpServer } from '@modelcontextprotocol/server'
import { ListDeliveriesInput, log } from '@parcel-mcp/parcel'
import { loadCarriers } from '../carriers'
import type { Session } from '../server'
import { account, listingMeta, problemResult, quotaLine, shaper } from './common'
import { toolOk } from './result'

export function registerListDeliveries(server: McpServer, session: Session) {
  server.registerTool(
    'list_deliveries',
    {
      title: 'List deliveries',
      description:
        "List the packages in the user's Parcel app. 'active' holds packages still on their way; 'recent' also " +
        'includes recently delivered ones. Results are cached for a few minutes and Parcel allows 20 reads an hour ' +
        "per user, so don't call this repeatedly to watch for changes.",
      inputSchema: ListDeliveriesInput,
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ filter, include_events, max_events }) => {
      const listing = await (await account(session)).listDeliveries(session.parcelKey, filter, session.reqId)
      if (listing.kind !== 'ok') {
        const result = problemResult(listing, session)
        log('warn', 'tool.error', { reqId: session.reqId, tool: 'list_deliveries', account: session.accountId, code: result.structuredContent.code })
        return result
      }
      const shape = shaper(await loadCarriers(), include_events, max_events)
      const meta = listingMeta(listing, session)
      const structured = { filter, deliveries: listing.deliveries.map(shape), ...meta }
      log('info', 'tool.done', { reqId: session.reqId, tool: 'list_deliveries', account: session.accountId, readsLeft: listing.quota.reads_left })
      const summary = `${listing.deliveries.length} ${filter} deliver${listing.deliveries.length === 1 ? 'y' : 'ies'}` +
        ` as of ${meta.as_of}. ${meta.note ?? quotaLine(listing.quota)}`
      return toolOk(`${summary}\n${JSON.stringify(structured.deliveries)}`, structured)
    },
  )
}
