import { describe, expect, it } from 'vitest';
import { orderDayFilter, reservationDayRange } from './orderDay';

describe('orderDayFilter', () => {
  // La app guarda serviceDate como medianoche UTC del día elegido.
  it('incluye un pedido fechado a medianoche UTC del día pedido', () => {
    const [byService] = orderDayFilter('2026-12-29').$or;
    const range = byService.serviceDate as { $gte: Date; $lte: Date };
    const stored = new Date('2026-12-29');
    expect(stored >= range.$gte && stored <= range.$lte).toBe(true);
    expect(new Date('2026-12-30') <= range.$lte).toBe(false);
  });
});

describe('reservationDayRange', () => {
  it('incluye la reserva web (00:00Z) y la del administrador (05:00Z) solo en su día', () => {
    const { $gte, $lte } = reservationDayRange('2026-12-29', '2026-12-29');
    for (const stored of ['2026-12-29T00:00:00.000Z', '2026-12-29T05:00:00.000Z']) {
      const date = new Date(stored);
      expect(date >= $gte! && date <= $lte!).toBe(true);
    }
    expect(new Date('2026-12-30T00:00:00.000Z') <= $lte!).toBe(false);
  });
  it('admite un solo extremo', () => {
    expect(reservationDayRange('2026-12-29', undefined)).toEqual({ $gte: new Date('2026-12-29T00:00:00.000Z') });
  });
});
