import { z } from 'zod';
import { validTimezone } from './today';

export const FilterMode = z.enum(['active', 'recent']);
export type FilterMode = z.infer<typeof FilterMode>;

function optionalField<Schema extends z.ZodType>(schema: Schema) {
  return schema.optional().catch(() => {
    console.warn(JSON.stringify({ level: 'warn', msg: 'parcel.optional_field_drift' }));
    return undefined;
  });
}

export const ParcelEvent = z.looseObject({
  event: z.string(), date: z.string(),
  location: optionalField(z.string()), additional: optionalField(z.string()),
});
export const ParcelDelivery = z.looseObject({
  carrier_code: z.string(), description: z.string(), status_code: z.int(),
  tracking_number: z.string(), events: z.array(ParcelEvent),
  extra_information: optionalField(z.string()),
  date_expected: optionalField(z.string()), date_expected_end: optionalField(z.string()),
  timestamp_expected: optionalField(z.number()), timestamp_expected_end: optionalField(z.number()),
});
export type ParcelDelivery = z.infer<typeof ParcelDelivery>;
export const DeliveriesResponse = z.looseObject({
  success: z.boolean(), error_message: optionalField(z.string()),
  deliveries: z.array(ParcelDelivery).optional(),
});

export const normalizeTracking = (value: string) => value.replace(/\s+/g, '');
export const AddDeliveryInput = z.object({
  tracking_number: z.string().transform(normalizeTracking).pipe(z.string().min(4).max(64))
    .describe('Tracking number exactly as shown by the carrier'),
  carrier_code: z.string().trim().toLowerCase().min(2).max(32)
    .describe('Code from lookup_carrier, or pholder for a placeholder'),
  description: z.string().trim().min(1).max(100).describe('Short name for the package'),
  postcode: z.string().trim().min(1).max(16).optional().describe('Only if required by the carrier'),
  email: z.email().optional().describe('Only if required by the carrier'),
  language: z.string().regex(/^[a-zA-Z]{2}$/).toLowerCase().default('en'),
  send_push_confirmation: z.boolean().default(false),
});
export type AddDeliveryInput = z.infer<typeof AddDeliveryInput>;

export const ListDeliveriesInput = z.object({
  filter: FilterMode.default('active')
    .describe('active: packages still on their way (default). recent: also includes recently delivered ones'),
  include_events: z.boolean().default(false).describe('Include tracking history. Costs more tokens'),
  max_events: z.int().min(1).max(20).default(3).describe('Events per package when include_events is true'),
});
export type ListDeliveriesInput = z.infer<typeof ListDeliveriesInput>;

export const ArrivingTodayInput = z.object({
  timezone: z.string().trim().refine(validTimezone, 'Not an IANA time zone such as America/Chicago').optional()
    .describe("IANA time zone for 'today'. Defaults to the zone saved when the user connected"),
});

export const LookupCarrierInput = z.object({
  query: z.string().trim().min(1).max(64).describe('Carrier name or code, such as "UPS", "Royal Mail" or "dhl"'),
  limit: z.int().min(1).max(20).default(5),
});

/**
 * Parcel keys seen so far are 75 characters of letters, digits and underscores. The range is kept loose
 * so a format change doesn't lock users out, while still catching an obvious paste mistake before it
 * costs a read.
 */
export const PARCEL_KEY_SHAPE = /^[A-Za-z0-9_-]{32,128}$/;

/** What the OAuth grant stores for each user, and what the MCP Worker receives on every request. */
export type AuthProps = { accountId: string; parcelKey: string; timezone: string };
