import { describe, expect, it } from 'vitest';
import Order from '../../models/Order';
import Promotion from '../../models/Promotion';
import { applyPromotions } from './engine';
import { PromotionDoc, suggestCandidate, toActiveRules, todayBogota, validatePromotionInput } from './rules';

const A = '64b00000000000000000000a';
const B = '64b00000000000000000000b';
const C = '64b00000000000000000000c';
const DAY = '2026-12-30';

const doc = (over: Partial<PromotionDoc> = {}): PromotionDoc => ({
  _id: 'p1',
  name: 'Dos Isla Morena',
  kind: 'standard',
  active: true,
  groups: [{ quantity: 2, options: [{ recipeId: A }] }],
  benefit: { type: 'fixed_price', value: 22000 },
  ...over,
});

const daily = (over: Partial<PromotionDoc> = {}) => doc({
  kind: 'daily',
  groups: [{ quantity: 1, options: [{ recipeId: A }, { recipeId: B }] }],
  benefit: { type: 'percent', value: 20 },
  ...over,
});

const body = (over: Record<string, unknown> = {}) => ({
  name: ' Combo ',
  kind: 'standard',
  groups: [{ quantity: 1, options: [{ recipeId: A, variantSize: '8OZ' }] }, { quantity: 1, options: [{ recipeId: B }] }],
  benefit: { type: 'fixed_price', value: 15000 },
  ...over,
});

describe('todayBogota', () => {
  it('usa el día de Bogotá', () => {
    expect(todayBogota(new Date('2026-12-31T03:00:00Z'))).toBe('2026-12-30');
  });
});

describe('toActiveRules', () => {
  it('respeta fechas inclusive', () => {
    const docs = [doc({ startDate: DAY, endDate: DAY })];
    expect(toActiveRules(docs, DAY)).toEqual([{
      promotionId: 'p1',
      name: 'Dos Isla Morena',
      groups: [{ quantity: 2, options: [{ recipeId: A }] }],
      benefit: { type: 'fixed_price', value: 22000 },
    }]);
    expect(toActiveRules(docs, '2026-12-29')).toEqual([]);
    expect(toActiveRules(docs, '2026-12-31')).toEqual([]);
  });

  it('omite las inactivas', () => {
    expect(toActiveRules([doc({ active: false })], DAY)).toEqual([]);
  });

  it('torta sin confirmar o de ayer no aplica', () => {
    expect(toActiveRules([daily()], DAY)).toEqual([]);
    expect(toActiveRules([daily({ dailyPick: { date: '2026-12-29', recipeId: B } })], DAY)).toEqual([]);
  });

  it('la torta de hoy es la única opción', () => {
    const [rule] = toActiveRules([daily({ dailyPick: { date: DAY, recipeId: B, variantSize: 'UND' } })], DAY);
    expect(rule.groups).toEqual([{ quantity: 1, options: [{ recipeId: B, variantSize: 'UND' }] }]);
  });
});

describe('suggestCandidate', () => {
  const options = [{ recipeId: A }, { recipeId: B }, { recipeId: C }];
  const sold = (recipeId: string, quantity: number, variantSize = 'UND') => ({ recipeId, variantSize, quantity });

  it('sugiere la menos vendida', () => {
    expect(suggestCandidate(options, [sold(A, 5), sold(B, 1), sold(C, 3)])).toEqual({ recipeId: B });
    expect(suggestCandidate(options, [])).toEqual({ recipeId: A });
  });

  it('cuenta solo el tamaño de la candidata, o todos si no tiene', () => {
    const sales = [sold(A, 2, '8OZ'), sold(A, 9, '12OZ'), sold(B, 3)];
    expect(suggestCandidate([{ recipeId: B }, { recipeId: A, variantSize: '8OZ' }], sales))
      .toEqual({ recipeId: A, variantSize: '8OZ' });
    expect(suggestCandidate([{ recipeId: A }, { recipeId: B }], sales)).toEqual({ recipeId: B });
  });
});

describe('validatePromotionInput', () => {
  it('normaliza una entrada válida y descarta campos ajenos', () => {
    const result = validatePromotionInput(body({
      startDate: DAY, endDate: '', active: true, dailyPick: { date: DAY, recipeId: A }, _id: 'x',
    }));
    expect(result).toEqual({
      ok: true,
      value: {
        name: 'Combo',
        kind: 'standard',
        active: true,
        startDate: DAY,
        endDate: undefined,
        groups: body().groups,
        benefit: { type: 'fixed_price', value: 15000 },
      },
    });
  });

  it('rechaza entradas inválidas', () => {
    const group = (quantity: unknown, options: unknown = [{ recipeId: A }]) => ({ groups: [{ quantity, options }] });
    const invalid: Record<string, unknown>[] = [
      { name: '  ' },
      { kind: 'otro' },
      { active: 'true' },
      { groups: [] },
      group(1, []),
      group(0),
      group(1.5),
      group(21),
      group(1, Array(101).fill({ recipeId: A })),
      group(1, [{ recipeId: 'x' }]),
      group(1, [{ recipeId: A, variantSize: 8 }]),
      { benefit: { type: 'percent', value: 120 } },
      { benefit: { type: 'percent', value: 0 } },
      { benefit: { type: 'fixed_price', value: 0 } },
      { benefit: { type: 'fixed_price', value: 100.5 } },
      { benefit: { type: 'gratis', value: 1 } },
      { startDate: '30/12/2026' },
      { startDate: '2026-02-30' },
      { startDate: DAY, endDate: '2026-12-29' },
      { kind: 'daily' },
      { kind: 'daily', ...group(2) },
    ];
    for (const over of invalid) {
      expect(validatePromotionInput(body(over)), JSON.stringify(over)).toMatchObject({ ok: false, error: expect.any(String) });
    }
    expect(validatePromotionInput(null)).toMatchObject({ ok: false });
  });

  it('lo validado cabe en el modelo y las fechas omitidas se borran', () => {
    const result = validatePromotionInput(body({ startDate: DAY }));
    if (!result.ok) throw new Error(result.error);
    const promotion = new Promotion({ ...result.value, dailyPick: { date: DAY, recipeId: A } });
    expect(promotion.validateSync()).toBeUndefined();
    expect(promotion.active).toBe(false);

    promotion.set({ ...result.value, startDate: undefined, dailyPick: undefined });
    expect(promotion.toObject()).not.toHaveProperty('startDate', DAY);
    expect(promotion.dailyPick).toBeUndefined();
    expect(toActiveRules([{ ...promotion.toObject(), active: true }], DAY)[0].groups).toEqual(result.value.groups);
  });

  it('acepta los topes', () => {
    const groups = [{ quantity: 20, options: Array(100).fill({ recipeId: A }) }];
    expect(validatePromotionInput(body({ groups }))).toMatchObject({ ok: true });
  });
});

describe('campos de promoción en Order', () => {
  it('guarda completa la promoción aplicada por el motor', () => {
    const { items, applied } = applyPromotions({
      items: [{ productId: A, productType: 'recipe' as const, quantity: 2, unitPrice: 13000 }],
      active: toActiveRules([doc()], DAY),
      locked: [],
      excludedIds: [],
    });
    const order = new Order({
      createdBy: C,
      items: items.map((item) => ({ ...item, productName: 'Isla Morena' })),
      promotions: applied,
      excludedPromotions: [{ promotionId: 'p2', name: 'Coronas', by: C, at: new Date(0) }],
    });

    expect(order.validateSync()).toBeUndefined();
    const saved = order.toObject();
    expect(saved.items[0].discountAmount).toBe(4000);
    // variantSize vacío es válido en las unidades usadas
    expect(saved.promotions).toEqual(applied);
    expect(saved.excludedPromotions[0]).toMatchObject({ promotionId: 'p2', name: 'Coronas', at: new Date(0) });
    expect(String(saved.excludedPromotions[0].by)).toBe(C);
  });

  it('un pedido sin promociones queda con valores vacíos', () => {
    const order = new Order({ createdBy: C, items: [{ productId: A, productName: 'x', quantity: 1, unitPrice: 1 }] }).toObject();
    expect(order.items[0].discountAmount).toBe(0);
    expect(order.promotions).toEqual([]);
    expect(order.excludedPromotions).toEqual([]);
  });
});
