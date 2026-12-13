import type { McpServer } from '@modelcontextprotocol/server'
import { LookupCarrierInput, log, lookupCarrier } from '@parcel-mcp/parcel'
import { loadCarriers } from '../carriers'
import type { Session } from '../server'
import { toolOk } from './result'

export function registerLookupCarrier(server: McpServer, session: Session) {
  server.registerTool(
    'lookup_carrier',
    {
      title: 'Look up a carrier',
      description:
        "Find Parcel's carrier code by name or code before calling add_delivery. 'needs' says whether the carrier " +
        "also requires the delivery postcode or the order email; ask the user for it first. Costs no Parcel quota.",
      inputSchema: LookupCarrierInput,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ query, limit }) => {
      const carriers = lookupCarrier(query, limit, await loadCarriers())
      log('info', 'tool.done', { reqId: session.reqId, tool: 'lookup_carrier', account: session.accountId })
      const text = carriers.length
        ? `${carriers.length} match${carriers.length === 1 ? '' : 'es'}: ${carriers.map(c => `${c.name} (${c.code}${c.needs ? `, needs ${c.needs}` : ''})`).join('; ')}`
        : `No Parcel carrier matches "${query}". Try another spelling, or use pholder for a placeholder delivery.`
      return toolOk(text, { carriers })
    },
  )
}
