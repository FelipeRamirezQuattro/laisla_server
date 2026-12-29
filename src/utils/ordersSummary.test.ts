import { describe, expect, it } from 'vitest';
import { buildMonthlySeries, lastMonths, summarizeVolume } from './ordersSummary';

describe('summarizeVolume', () => {
  it('calcula productos por pedido y ticket promedio', () => {
    expect(summarizeVolume({ orders: 200, units: 893, revenue: 5_000_000 })).toEqual({
      orders: 200, units: 893, revenue: 5_000_000, unitsPerOrder: 4.47, avgTicket: 25_000,
    });
  });
  it('sin pedidos todo es cero (sin dividir entre 0)', () => {
    expect(summarizeVolume()).toEqual({ orders: 0, units: 0, revenue: 0, unitsPerOrder: 0, avgTicket: 0 });
  });
  it('redondea el ticket a pesos enteros', () => {
    expect(summarizeVolume({ orders: 3, units: 4, revenue: 10_000 }).avgTicket).toBe(3_333);
  });
});

describe('lastMonths', () => {
  it('termina en el mes actual, del más antiguo al más reciente', () => {
    expect(lastMonths(new Date('2026-11-18T15:00:00Z'), 3)).toEqual(['2026-09', '2026-10', '2026-11']);
  });
  it('cruza el cambio de año', () => {
    expect(lastMonths(new Date('2027-02-10T15:00:00Z'), 4)).toEqual(['2026-11', '2026-12', '2027-01', '2027-02']);
  });
  it('usa el mes de Colombia: 1-dic 02:00 UTC todavía es 30-nov allá', () => {
    expect(lastMonths(new Date('2026-12-01T02:00:00Z'), 2)).toEqual(['2026-10', '2026-11']);
  });
});

describe('buildMonthlySeries', () => {
  it('rellena con ceros los meses sin ventas y conserva el orden pedido', () => {
    const series = buildMonthlySeries(['2026-09', '2026-10', '2026-11'], [
      { month: '2026-10', orders: 200, units: 893, revenue: 5_000_000 },
    ]);
    expect(series.map((s) => s.month)).toEqual(['2026-09', '2026-10', '2026-11']);
    expect(series[0]).toMatchObject({ orders: 0, unitsPerOrder: 0, avgTicket: 0 });
    expect(series[1]).toMatchObject({ orders: 200, unitsPerOrder: 4.47, avgTicket: 25_000 });
    expect(series[2].orders).toBe(0);
  });
});
