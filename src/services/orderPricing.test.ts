import { beforeEach, describe, expect, it, vi } from 'vitest';
import { priceOrder } from './orderPricing';

const { findPromotions } = vi.hoisted(() => ({ findPromotions: vi.fn() }));

vi.mock('../models/Promotion', () => ({ default: { find: findPromotions } }));

const ISLA = 'a'.repeat(24);
const islaPromo = {
  _id: 'promo-isla',
  name: '2 Isla Morena',
  kind: 'standard',
  active: true,
  groups: [{ quantity: 2, options: [{ recipeId: ISLA }] }],
  benefit: { type: 'fixed_price', value: 22000 },
};

const line = (quantity: number, extra: Record<string, unknown> = {}) => ({
  productId: ISLA,
  productName: 'Isla Morena',
  productType: 'recipe' as const,
  variantSize: '',
  quantity,
  unitPrice: 13000,
  complimentary: false,
  ...extra,
});

const activePromos = (...docs: unknown[]) => findPromotions.mockReturnValue({ lean: async () => docs });

const price = (
  items: ReturnType<typeof line>[],
  extra: Partial<Parameters<typeof priceOrder>[0]> = {},
) => priceOrder({ items, excludedIds: [], userId: 'u1', ...extra });

describe('priceOrder', () => {
  beforeEach(() => {
    findPromotions.mockReset();
    activePromos();
  });

  it('ignora el descuento que envía el navegador', async () => {
    const result = await price([line(1, { discountAmount: 99999 })]);
    expect(result.items[0].discountAmount).toBe(0);
    expect(result.total).toBe(13000);
    expect(result.total).toBe(result.subtotal);
  });

  it('sin cambios en productos no agrega promos nuevas', async () => {
    const previous = await price([line(2)]);
    activePromos(islaPromo);
    findPromotions.mockClear();

    const result = await price([line(2, { discountAmount: 500 })], { previous });

    expect(result.promotions).toEqual([]);
    expect(result.total).toBe(26000);
    expect(result.items[0].discountAmount).toBe(0);
    expect(findPromotions).not.toHaveBeenCalled();
  });

  it('el orden de las líneas no cuenta como cambio y cada una conserva lo guardado', async () => {
    const other = line(1, { productId: 'b'.repeat(24), unitPrice: 5000 });
    activePromos(islaPromo);
    const previous = await price([line(2), other]);
    activePromos();

    const result = await price([other, line(2, { productName: 'Isla', discountAmount: 1 })], { previous });

    expect(result.items.map((item) => item.discountAmount)).toEqual([0, 4000]);
    expect(result.items[1].productName).toBe('Isla');
    expect(result.total).toBe(27000);
  });

  it('un pedido antiguo sin campos de promociones se conserva', async () => {
    const result = await price([line(2)], { previous: { items: [line(2)], subtotal: 26000, total: 26000 } });
    expect(result).toMatchObject({ promotions: [], excludedPromotions: [], subtotal: 26000, total: 26000 });
    expect(result.items[0].discountAmount).toBe(0);
  });

  it('agregar productos sí recalcula', async () => {
    const previous = await price([line(1)]);
    activePromos(islaPromo);

    const result = await price([line(2)], { previous });

    expect(result.total).toBe(22000);
    expect(result.subtotal).toBe(26000);
    expect(findPromotions).toHaveBeenLastCalledWith({ active: true });
  });

  it('una promoción ya aplicada se conserva aunque deje de estar activa', async () => {
    activePromos(islaPromo);
    const previous = await price([line(2)]);
    activePromos();

    const result = await price([line(3)], { previous });

    expect(result.total).toBe(35000);
    expect(result.promotions).toHaveLength(1);
  });

  it('registra quién quitó la promo', async () => {
    activePromos(islaPromo);
    const previous = await price([line(2)]);

    const result = await price([line(2)], { previous, excludedIds: ['promo-isla'] });

    expect(result.total).toBe(26000);
    expect(result.promotions).toEqual([]);
    expect(result.excludedPromotions).toEqual([
      { promotionId: 'promo-isla', name: '2 Isla Morena', by: 'u1', at: expect.any(Date) },
    ]);
  });

  it('conserva by y at de las ya quitadas', async () => {
    const at = new Date('2026-12-01T10:00:00Z');
    const excluded = { promotionId: 'promo-isla', name: '2 Isla Morena', by: 'u0', at };
    activePromos(islaPromo);

    const result = await price([line(2)], {
      excludedIds: ['promo-isla'],
      previous: { items: [line(1)], excludedPromotions: [excluded], subtotal: 13000, total: 13000 },
    });

    expect(result.excludedPromotions).toEqual([excluded]);
    expect(result.total).toBe(26000);
  });

  it('un id desconocido no se registra ni provoca recálculo', async () => {
    const previous = await price([line(2)]);
    activePromos(islaPromo);

    const result = await price([line(2)], { previous, excludedIds: ['no-existe'] });

    expect(result.excludedPromotions).toEqual([]);
    expect(result.promotions).toEqual([]);
    expect(result.total).toBe(26000);
  });
});
