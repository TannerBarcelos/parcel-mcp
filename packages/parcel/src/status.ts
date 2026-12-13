/** Parcel's status_code values, in order, as the labels the tools return. */
export const statusLabels = ['delivered', 'stalled', 'in_transit', 'ready_for_pickup', 'out_for_delivery',
  'not_found', 'failed_attempt', 'exception', 'info_received'] as const;

export type StatusLabel = (typeof statusLabels)[number] | 'pending' | 'unknown';

/** -1 marks a delivery this server just added, before Parcel has fetched any tracking data. */
export function statusLabel(code: number): StatusLabel {
  if (code === -1) return 'pending';
  return statusLabels[code] ?? 'unknown';
}
