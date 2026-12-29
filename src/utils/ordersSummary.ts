// Pedidos, unidades, productos por pedido y ticket promedio. Lógica pura (sin Mongoose).
// "Pedido" = pedido facturado con al menos una unidad vendida (los de solo cortesías no cuentan),
// el mismo criterio que usa la sugerencia de clientes/mes de Parámetros MOD/GIF.
import { formatInTimeZone } from 'date-fns-tz';
import { TZ } from './timezone';

export interface VolumeRow {
  orders: number;
  units: number;
  revenue: number;
}

export interface VolumeSummary extends VolumeRow {
  unitsPerOrder: number; // 2 decimales; 0 si no hay pedidos
  avgTicket: number; // pesos enteros; 0 si no hay pedidos
}

export function summarizeVolume(row: Partial<VolumeRow> = {}): VolumeSummary {
  const orders = row.orders ?? 0;
  const units = row.units ?? 0;
  const revenue = row.revenue ?? 0;
  return {
    orders,
    units,
    revenue,
    unitsPerOrder: orders > 0 ? Math.round((units / orders) * 100) / 100 : 0,
    avgTicket: orders > 0 ? Math.round(revenue / orders) : 0,
  };
}

// Últimos `count` meses ('yyyy-MM') terminando en el mes de `now` (hora de Colombia), del más antiguo al actual.
export function lastMonths(now: Date, count: number): string[] {
  const [y, m] = formatInTimeZone(now, TZ, 'yyyy-MM').split('-').map(Number);
  const months: string[] = [];
  for (let i = count - 1; i >= 0; i--) {
    const index = y * 12 + (m - 1) - i;
    months.push(`${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}`);
  }
  return months;
}

// Una fila por mes pedido; los meses sin ventas salen en cero.
export function buildMonthlySeries(months: string[], rows: Array<VolumeRow & { month: string }>) {
  const byMonth = new Map(rows.map((r) => [r.month, r]));
  return months.map((month) => ({ month, ...summarizeVolume(byMonth.get(month)) }));
}
