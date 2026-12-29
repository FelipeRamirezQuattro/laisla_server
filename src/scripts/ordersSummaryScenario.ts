/**
 * Escenario del reporte de pedidos / productos por pedido (SOLO LOCAL): carga los pedidos demo de
 * seedTrendsDemo, llama al controlador real y compara con un cálculo independiente hecho en JS.
 *   npx ts-node --transpile-only src/scripts/seedTrendsDemo.ts
 *   npx ts-node --transpile-only src/scripts/ordersSummaryScenario.ts
 *   npx ts-node --transpile-only src/scripts/seedTrendsDemo.ts --clean
 */
import mongoose from 'mongoose';
import { formatInTimeZone } from 'date-fns-tz';
import Order from '../models/Order';
import { getOrdersSummaryReport } from '../controllers/reportController';
import { getBilledOrderMatch } from '../utils/orderQueries';
import { lastMonths } from '../utils/ordersSummary';
import { TZ } from '../utils/timezone';

const URI = 'mongodb://localhost:27017/alma-origen';
let failures = 0;
const check = (name: string, ok: boolean, detail = '') => {
  console.log(`${ok ? '✅' : '❌'} ${name}${ok ? '' : ` ${detail}`}`);
  if (!ok) failures++;
};

async function call(query: Record<string, string>) {
  let body: any;
  await getOrdersSummaryReport({ query } as any, { json: (b: any) => (body = b), status: () => ({ json: (b: any) => (body = b) }) } as any);
  return body;
}

async function main() {
  await mongoose.connect(URI);
  const orders = await Order.find(getBilledOrderMatch()).lean();
  const rows = orders
    .map((o: any) => ({
      day: formatInTimeZone(o.closedAt, TZ, 'yyyy-MM-dd'),
      month: formatInTimeZone(o.closedAt, TZ, 'yyyy-MM'),
      units: o.items.reduce((a: number, i: any) => a + (i.complimentary ? 0 : i.quantity), 0),
      total: o.total,
    }))
    .filter((r) => r.units > 0);
  console.log(`Pedidos facturados con unidades en la base: ${rows.length}`);

  const days = rows.map((r) => r.day).sort();
  const from = days[0];
  const to = days[days.length - 1];
  const expect = (list: typeof rows) => {
    const units = list.reduce((a, r) => a + r.units, 0);
    const revenue = list.reduce((a, r) => a + r.total, 0);
    return {
      orders: list.length, units, revenue,
      unitsPerOrder: list.length ? Math.round((units / list.length) * 100) / 100 : 0,
      avgTicket: list.length ? Math.round(revenue / list.length) : 0,
    };
  };

  const full = await call({ dateFrom: from, dateTo: to, months: '6' });
  check('rango completo coincide', JSON.stringify(full.range) === JSON.stringify(expect(rows)), JSON.stringify([full.range, expect(rows)]));

  // El último día del rango debe quedar incluido y el primero también (regresión del desfase de un día).
  const lastDay = await call({ dateFrom: to, dateTo: to });
  check('un solo día (el último) coincide', JSON.stringify(lastDay.range) === JSON.stringify(expect(rows.filter((r) => r.day === to))), JSON.stringify(lastDay.range));
  const firstDay = await call({ dateFrom: from, dateTo: from });
  check('un solo día (el primero) coincide', JSON.stringify(firstDay.range) === JSON.stringify(expect(rows.filter((r) => r.day === from))), JSON.stringify(firstDay.range));

  const months = lastMonths(new Date(), 6);
  check('6 meses, del más antiguo al actual', JSON.stringify(full.monthly.map((m: any) => m.month)) === JSON.stringify(months));
  for (const m of full.monthly) {
    const e = expect(rows.filter((r) => r.month === m.month));
    const got = { orders: m.orders, units: m.units, revenue: m.revenue, unitsPerOrder: m.unitsPerOrder, avgTicket: m.avgTicket };
    check(`mes ${m.month}`, JSON.stringify(got) === JSON.stringify(e), JSON.stringify([got, e]));
  }
  console.log(failures ? `\n${failures} fallos` : '\nTodo cuadra');
}

main().catch((e) => { console.error(e); failures++; }).finally(async () => { await mongoose.disconnect(); process.exit(failures ? 1 : 0); });
