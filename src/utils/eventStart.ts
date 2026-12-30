import { fromZonedTime } from 'date-fns-tz';
import { TZ } from './timezone';

/** `date` guarda el día elegido (medianoche UTC) y `time` la hora de Colombia ("14:00").
 *  Sin una hora legible, las reservas siguen abiertas hasta terminar el día. */
export function bookingClosed(event: { date: Date; time: string }, now: Date = new Date()): boolean {
  const day = event.date.toISOString().slice(0, 10);
  const match = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(event.time);
  const clock = match ? `${match[1].padStart(2, '0')}:${match[2]}:00` : '23:59:59.999';
  return now >= fromZonedTime(`${day}T${clock}`, TZ);
}

export const BOOKING_CLOSED_MESSAGE = 'Las reservas para este evento ya cerraron';
