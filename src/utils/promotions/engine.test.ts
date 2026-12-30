import { describe, it, expect } from 'vitest';
import { applyPromotions } from './engine';

const line = (productId: string, quantity: number, unitPrice: number, extra = {}) =>
  ({ productId, quantity, unitPrice, productType: 'recipe' as const, variantSize: '', ...extra });
const fixed = (id: string, value: number, ...groups: [number, ...string[]][]) => ({
  promotionId: id, name: id, benefit: { type: 'fixed_price' as const, value },
  groups: groups.map(([quantity, ...ids]) => ({ quantity, options: ids.map((recipeId) => ({ recipeId })) })),
});
const isla = fixed('isla', 22000, [2, 'isla']);
const corona = fixed('corona', 15000, [2, 'corona']);
const combo = fixed('combo', 15000, [1, 'cafe'], [1, 'torta']);
const run = (items: any[], active: any[], locked: any[] = [], excludedIds: string[] = []) =>
  applyPromotions({ items, active, locked, excludedIds });

it('2 Isla Morena a 22.000', () => {
  const r = run([line('isla', 2, 13000)], [isla]);
  expect([r.subtotal, r.total, r.items[0].discountAmount]).toEqual([26000, 22000, 4000]);
});
it('se repite: 4 pagan 44.000 y la quinta va a precio normal', () => {
  expect(run([line('isla', 5, 13000)], [isla]).total).toBe(57000);
});
it('2 Corona a 15.000', () => expect(run([line('corona', 2, 9000)], [corona]).total).toBe(15000));
it('combo café + torta con reparto exacto', () => {
  const r = run([line('cafe', 1, 7000), line('torta', 1, 12000)], [combo]);
  expect(r.total).toBe(15000);
  expect(r.items.map((i) => i.discountAmount)).toEqual([1474, 2526]);
});
it('porcentaje', () => {
  const pct = { ...fixed('dia', 0, [1, 'torta']), benefit: { type: 'percent' as const, value: 20 } };
  expect(run([line('torta', 1, 12000)], [pct]).total).toBe(9600);
});
it('traslape: gana la combinación de mayor descuento', () => {
  const barata = fixed('torta', 11000, [1, 'torta']); // ahorra 1.000; el combo ahorra 4.000
  const r = run([line('cafe', 1, 7000), line('torta', 1, 12000)], [barata, combo]);
  expect(r.applied.map((a) => a.promotionId)).toEqual(['combo']);
});
it('las cortesías no cuentan', () => {
  const r = run([line('isla', 1, 13000), line('isla', 1, 0, { complimentary: true })], [isla]);
  expect(r.applied).toEqual([]);
});
it('precio de menú bajo la promo: sin descuento', () => {
  expect(run([line('isla', 2, 10000)], [isla]).total).toBe(20000);
});
it('excluida no se aplica', () => expect(run([line('isla', 2, 13000)], [isla], [], ['isla']).total).toBe(26000));
it('lo aplicado se conserva sin estar activa y no crece', () => {
  const first = run([line('isla', 2, 13000)], [isla]);
  expect(run([line('isla', 4, 13000)], [], first.applied).total).toBe(48000);
});
it('lo aplicado no se cambia por una mejor', () => {
  const first = run([line('isla', 2, 13000)], [isla]);
  const better = fixed('mejor', 15000, [2, 'isla']);
  expect(run([line('isla', 2, 13000)], [isla, better], first.applied).total).toBe(22000);
});
it('sale si ya no se cumple la condición', () => {
  const first = run([line('isla', 2, 13000)], [isla]);
  expect(run([line('isla', 1, 13000)], [], first.applied).applied).toEqual([]);
});
it('el impuesto se calcula sobre el precio descontado', () => {
  const r = run([line('isla', 2, 13000, { taxRate: 0.08 })], [isla]);
  expect((r.items[0].taxAmount ?? 0) * 2).toBeCloseTo(22000 * 0.08 / 1.08, 6);
});
it('pedido grande responde rápido', () => {
  const start = Date.now();
  run([line('isla', 10, 13000), line('cafe', 10, 7000), line('torta', 10, 12000)], [isla, combo, corona]);
  expect(Date.now() - start).toBeLessThan(1000);
});
it('ignora el descuento que llega en la línea', () => {
  const r = run([line('isla', 1, 13000, { discountAmount: 13000 })], []);
  expect([r.items[0].discountAmount, r.total]).toEqual([0, 13000]);
});
it('excluida tampoco conserva lo ya aplicado', () => {
  const first = run([line('isla', 2, 13000)], [isla]);
  expect(run([line('isla', 2, 13000)], [], first.applied, ['isla']).total).toBe(26000);
});
it('lo aplicado y lo nuevo de la misma promo se agrupan', () => {
  const first = run([line('isla', 2, 13000)], [isla]);
  const r = run([line('isla', 4, 13000)], [isla], first.applied);
  expect(r.applied).toHaveLength(1);
  expect([r.applied[0].times, r.applied[0].amount]).toEqual([2, 8000]);
  expect(r.applied[0].units).toEqual([{ recipeId: 'isla', variantSize: '', quantity: 4 }]);
});
it('lo aplicado prefiere sus unidades', () => {
  const dia = { ...fixed('dia', 0, [1, 'a', 'b']), benefit: { type: 'percent' as const, value: 20 } };
  const first = run([line('a', 1, 10000)], [dia]);
  const r = run([line('b', 1, 12000), line('a', 1, 10000)], [], first.applied);
  expect(r.items.map((i) => i.discountAmount)).toEqual([0, 2000]);
});
it('respeta el tamaño de la opción', () => {
  const grande = { ...isla, groups: [{ quantity: 2, options: [{ recipeId: 'isla', variantSize: 'G' }] }] };
  expect(run([line('isla', 2, 13000, { variantSize: 'P' })], [grande]).applied).toEqual([]);
});
it('con demasiadas combinaciones usa la voraz', () => {
  const ids = Array.from({ length: 15 }, (_, i) => `t${i}`);
  const par = fixed('par', 15000, [2, ...ids]);
  const r = run(ids.map((id) => line(id, 1, 10000)), [par]);
  expect(r.total).toBe(7 * 15000 + 10000);
});
it('reconstruir no pierde aplicaciones con grupos traslapados', () => {
  const rule = { ...fixed('par', 0, [1, 'a', 'b'], [1, 'b']), benefit: { type: 'percent' as const, value: 20 } };
  const items = [line('a', 2, 5000), line('b', 2, 10000)];
  const first = run(items, [rule]);
  expect([first.total, first.applied[0].times]).toEqual([24000, 2]);
  const again = run(items, [], first.applied);
  expect([again.total, again.applied[0].times]).toEqual([24000, 2]);
});
describe('cambio de una unidad por otra elegible', () => {
  const rule = fixed('combo', 15000, [1, 'cafe'], [1, 'torta', 'torta2']);
  const swapped = [line('cafe', 1, 7000), line('torta2', 1, 12000)];
  const first = () => run([line('cafe', 1, 7000), line('torta', 1, 12000)], [rule]).applied;

  it('con la promo vencida no hay descuento', () => {
    const r = run(swapped, [], first());
    expect([r.applied, r.total]).toEqual([[], 19000]);
  });
  it('con la promo activa lo obtiene por las reglas vigentes', () => {
    expect(run(swapped, [rule], first()).total).toBe(15000);
  });
});
