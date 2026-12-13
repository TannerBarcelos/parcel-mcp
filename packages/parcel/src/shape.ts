import type { ParcelDelivery } from './schemas';
import { statusLabel } from './status';

export type ShapedEvent = { event: string; date: string; location?: string };
export type ShapedDelivery = {
  tracking_number: string;
  carrier: { code: string; name: string };
  description: string;
  status: { code: number; label: string };
  expected: { start: string | null; end: string | null; timestamp: number | null } | null;
  last_event: ShapedEvent | null;
  events?: ShapedEvent[];
};

export type ShapeOptions = {
  carrierName: (code: string) => string | undefined;
  includeEvents?: boolean;
  maxEvents?: number;
};

const event = ({ event, date, location }: ParcelDelivery['events'][number]): ShapedEvent =>
  location ? { event, date, location } : { event, date };

/**
 * Trims a Parcel delivery to what a model needs. Parcel lists events newest first (to confirm in
 * milestone 0), so `events[0]` is the last event.
 */
export function shapeDelivery(delivery: ParcelDelivery, options: ShapeOptions): ShapedDelivery {
  const { date_expected, date_expected_end, timestamp_expected } = delivery;
  const hasExpected = date_expected != null || date_expected_end != null || timestamp_expected != null;
  const shaped: ShapedDelivery = {
    tracking_number: delivery.tracking_number,
    carrier: { code: delivery.carrier_code, name: options.carrierName(delivery.carrier_code) ?? delivery.carrier_code },
    description: delivery.description,
    status: { code: delivery.status_code, label: statusLabel(delivery.status_code) },
    expected: hasExpected
      ? { start: date_expected ?? null, end: date_expected_end ?? null, timestamp: timestamp_expected ?? null }
      : null,
    last_event: delivery.events[0] ? event(delivery.events[0]) : null,
  };
  if (options.includeEvents) shaped.events = delivery.events.slice(0, options.maxEvents ?? 3).map(event);
  return shaped;
}
