import type { ParcelDelivery } from './schemas';

export function validTimezone(zone: string) {
  try {
    return !!zone && !/^[+-]/.test(zone) && !!new Intl.DateTimeFormat('en', { timeZone: zone });
  } catch { return false; }
}

export function arrivingToday(deliveries: ParcelDelivery[], timezone: string, now = Date.now()) {
  const formatter = new Intl.DateTimeFormat('sv-SE', { timeZone: timezone, dateStyle: 'short' });
  const today = formatter.format(now);
  function day(date?: string, timestamp?: number) {
    if (timestamp != null) {
      const millis = timestamp < 1e12 ? timestamp * 1000 : timestamp;
      if (Number.isFinite(new Date(millis).getTime())) return formatter.format(millis);
    }
    if (!date) return undefined;
    if (/^\d{4}-\d{2}-\d{2}$/.test(date)) return date;
    if (!/(Z|[+-]\d\d:?\d\d)$/i.test(date)) return date.match(/^\d{4}-\d{2}-\d{2}/)?.[0];
    const millis = Date.parse(date);
    return Number.isFinite(millis) ? formatter.format(millis) : undefined;
  }
  const arriving: ParcelDelivery[] = [];
  const delivered_today: ParcelDelivery[] = [];
  for (const delivery of deliveries) {
    if (delivery.status_code === 0) {
      if (day(delivery.events[0]?.date) === today) delivered_today.push(delivery);
      continue;
    }
    const start = day(delivery.date_expected, delivery.timestamp_expected);
    const end = day(delivery.date_expected_end, delivery.timestamp_expected_end) ?? start;
    if (delivery.status_code === 4 || (start && start <= today && end && today <= end)) arriving.push(delivery);
  }
  return { arriving, delivered_today };
}
