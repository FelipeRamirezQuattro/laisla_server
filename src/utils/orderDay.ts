import { localEndOfDay, localStartOfDay, parseLocalDateInput } from './timezone';

/**
 * Pedidos de un día (`YYYY-MM-DD`). `serviceDate` se guarda como medianoche UTC
 * del día elegido, así que se compara con límites UTC; con los de Colombia
 * (05:00Z) el pedido caía en el día anterior. `createdAt` cubre pedidos viejos.
 */
export function orderDayFilter(day: string) {
  const date = parseLocalDateInput(day);
  return {
    $or: [
      { serviceDate: { $gte: new Date(`${day}T00:00:00.000Z`), $lte: new Date(`${day}T23:59:59.999Z`) } },
      { serviceDate: { $exists: false }, createdAt: { $gte: localStartOfDay(date), $lte: localEndOfDay(date) } },
    ],
  };
}

/**
 * Reservas entre dos días (`YYYY-MM-DD`). La web las guarda a las 00:00Z y el
 * administrador a las 05:00Z: el día UTC cubre ambas formas, el de Colombia no.
 */
export function reservationDayRange(from?: string, to?: string) {
  return {
    ...(from && { $gte: new Date(`${from.slice(0, 10)}T00:00:00.000Z`) }),
    ...(to && { $lte: new Date(`${to.slice(0, 10)}T23:59:59.999Z`) }),
  };
}
