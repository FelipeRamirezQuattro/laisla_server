import { describe, expect, it } from 'vitest';
import { orderDayFilter } from './orderDay';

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
