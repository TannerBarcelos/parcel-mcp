import type { McpServer } from '@modelcontextprotocol/server'
import { AddDeliveryInput, closeCarriers, findCarrier, log } from '@parcel-mcp/parcel'
import { loadCarriers } from '../carriers'
import type { Session } from '../server'
import { account, problemResult, quotaLine, shaper } from './common'
import { toolError, toolOk } from './result'

export function registerAddDelivery(server: McpServer, session: Session) {
  server.registerTool(
    'add_delivery',
    {
      title: 'Add a delivery',
      description:
        "Add a package to the user's Parcel app. Parcel allows 20 adds a day per user and failed adds count, so " +
        'confirm the carrier code with lookup_carrier first. Tracking data appears after Parcel next updates the ' +
        'package, not immediately.',
      inputSchema: AddDeliveryInput,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    async (input) => {
      const fields = { reqId: session.reqId, tool: 'add_delivery', account: session.accountId, tracking: input.tracking_number }
      const carriers = await loadCarriers()
      const carrier = findCarrier(input.carrier_code, carriers)
      if (!carrier) {
        const suggestions = closeCarriers(input.carrier_code, carriers)
        log('info', 'tool.error', { ...fields, code: 'CARRIER_UNKNOWN' })
        return toolError('CARRIER_UNKNOWN',
          `No Parcel carrier has the code "${input.carrier_code}".` +
          (suggestions.length ? ` Close matches: ${suggestions.map(c => `${c.name} (${c.code})`).join(', ')}.` : ' Use lookup_carrier to find it.'),
          { suggestions })
      }
      if (carrier.needs === 'postcode' && !input.postcode) {
        return toolError('CARRIER_NEEDS_EXTRA', `${carrier.name} needs the delivery postcode. Ask the user for it, then try again.`, { missing: 'postcode' })
      }
      if (carrier.needs === 'email' && !input.email) {
        return toolError('CARRIER_NEEDS_EXTRA', `${carrier.name} needs the email address used for the order. Ask the user for it, then try again.`, { missing: 'email' })
      }

      const result = await (await account(session)).addDelivery(session.parcelKey, { ...input, carrier_code: carrier.code }, session.reqId)
      if (result.kind !== 'ok') {
        const error = problemResult(result, session)
        log('warn', 'tool.error', { ...fields, code: error.structuredContent.code })
        return error
      }
      const delivery = shaper(carriers)(result.delivery)
      log('info', 'tool.done', { ...fields, addsLeft: result.quota.adds_left })
      if (result.duplicate) {
        return toolOk(`Already tracked: ${result.delivery.description}. Nothing was added and no quota was spent.`,
          { status: 'duplicate', delivery, quota: result.quota })
      }
      return toolOk(
        `Added "${input.description}" (${carrier.name}). It shows up in list_deliveries after Parcel's next update and ` +
        `the next cache refresh. ${quotaLine(result.quota)}`,
        { status: 'added', delivery, quota: result.quota },
      )
    },
  )
}
