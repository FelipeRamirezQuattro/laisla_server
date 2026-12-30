import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Response } from 'express';
import { closeOrder, createOrder, previewPromotions, updateOrder } from './orderController';
import type { AuthRequest } from '../types';

const { createOrderDoc, findOrder, findPromotions, findFiscalConfig, findShift, findTable } = vi.hoisted(() => ({
  createOrderDoc: vi.fn(),
  findOrder: vi.fn(),
  findPromotions: vi.fn(),
  findFiscalConfig: vi.fn(),
  findShift: vi.fn(),
  findTable: vi.fn(),
}));

vi.mock('../models/Order', () => ({ default: { create: createOrderDoc, findById: findOrder } }));
vi.mock('../models/Promotion', () => ({ default: { find: findPromotions } }));
vi.mock('../models/Table', () => ({ default: { findByIdAndUpdate: findTable } }));
vi.mock('../models/Client', () => ({ default: { findById: vi.fn() } }));
vi.mock('../costs/services/InventoryDeductionService', () => ({ deductFromOrder: vi.fn() }));
vi.mock('../inventario/services/StockAlertOrchestration', () => ({
  evaluarAlertasDePedido: vi.fn(async () => undefined),
}));
vi.mock('../fiscal/models/FiscalConfig', () => ({ default: { findOne: findFiscalConfig } }));
vi.mock('../fiscal/models/FiscalDocument', () => ({ default: {} }));
vi.mock('../fiscal/services/FiscalDocumentService', () => ({ createPendingFiscalDocument: vi.fn() }));
vi.mock('../printing/services/PrintJobService', () => ({
  createKitchenJobIfNeeded: vi.fn(),
  createReceiptJobIfNeeded: vi.fn(),
}));
vi.mock('../caja/models/CashShift', () => ({ default: { findOne: findShift } }));

const ISLA = 'a'.repeat(24);
const ORDER_ID = 'c'.repeat(24);
const islaPromo = {
  _id: 'promo-isla',
  name: '2 Isla Morena',
  kind: 'standard',
  active: true,
  groups: [{ quantity: 2, options: [{ recipeId: ISLA }] }],
  benefit: { type: 'fixed_price', value: 22000 },
};
const item = {
  productId: ISLA,
  productName: 'Isla Morena',
  productType: 'recipe',
  variantSize: '',
  quantity: 2,
  unitPrice: 13000,
};

function orderDoc(data: Record<string, any>) {
  const doc: Record<string, any> = {
    _id: ORDER_ID,
    status: 'in-progress',
    statusHistory: [],
    excludedPromotions: [],
    save: vi.fn(),
    set: vi.fn((values) => Object.assign(doc, values)),
    ...data,
  };
  doc.toObject = () => {
    const { save, set, toObject, ...plain } = doc;
    return structuredClone(plain);
  };
  return doc;
}

function responseMock() {
  const response = { status: vi.fn(), json: vi.fn() };
  response.status.mockReturnValue(response);
  return response;
}

async function call(
  handler: (req: AuthRequest, res: Response) => Promise<void>,
  body: unknown,
  id = ORDER_ID,
) {
  const response = responseMock();
  await handler({ body, params: { id }, user: { id: 'u1' } } as unknown as AuthRequest, response as unknown as Response);
  return { response, body: response.json.mock.calls[0]?.[0] };
}

/** El pedido tal como lo deja `createOrder`. */
async function createdOrder() {
  const { body } = await call(createOrder, { items: [item] });
  return orderDoc(body);
}

beforeEach(() => {
  [createOrderDoc, findOrder, findPromotions, findFiscalConfig, findShift, findTable].forEach((m) => m.mockReset());
  findPromotions.mockReturnValue({ lean: async () => [islaPromo] });
  findShift.mockReturnValue({ select: async () => null });
  createOrderDoc.mockImplementation(async (data) => ({ _id: ORDER_ID, ...data }));
});

describe('createOrder', () => {
  it('guarda el subtotal normal y el total con la promoción', async () => {
    await call(createOrder, { items: [{ ...item, discountAmount: 99999 }], promotions: [{ amount: 1 }] });

    const saved = createOrderDoc.mock.calls[0][0];
    expect(saved).toMatchObject({ subtotal: 26000, total: 22000, excludedPromotions: [] });
    expect(saved.items[0].discountAmount).toBe(4000);
    expect(saved.promotions).toMatchObject([{ promotionId: 'promo-isla', amount: 4000 }]);
  });

  it('registra las promociones quitadas al crear', async () => {
    await call(createOrder, { items: [item], excludedPromotionIds: ['promo-isla'] });

    expect(createOrderDoc.mock.calls[0][0]).toMatchObject({
      total: 26000,
      excludedPromotions: [{ promotionId: 'promo-isla', by: 'u1' }],
    });
  });

  it.each([0, -1, 1.5, 501, '2', null, undefined])('rechaza la cantidad %s', async (quantity) => {
    const { response, body } = await call(createOrder, { items: [{ ...item, quantity }] });

    expect(response.status).toHaveBeenCalledWith(400);
    expect(body).toEqual({ error: 'La cantidad de cada producto debe ser un entero entre 1 y 500' });
    expect(createOrderDoc).not.toHaveBeenCalled();
  });

  it('rechaza un precio que no es un número', async () => {
    const { response } = await call(createOrder, { items: [{ ...item, unitPrice: '13000' }] });
    expect(response.status).toHaveBeenCalledWith(400);
  });

  it('rechaza ids de promociones mal formados', async () => {
    const { response } = await call(createOrder, { items: [item], excludedPromotionIds: 'promo-isla' });
    expect(response.status).toHaveBeenCalledWith(400);
  });
});

describe('updateOrder', () => {
  it('solo con tableId deja las promociones igual', async () => {
    const order = await createdOrder();
    const promotions = order.promotions;
    findOrder.mockResolvedValue(order);
    findPromotions.mockClear();

    await call(updateOrder, { tableId: 'd'.repeat(24) });

    expect(order.save).toHaveBeenCalled();
    expect(order.promotions).toBe(promotions);
    expect(order.total).toBe(22000);
    expect(findPromotions).not.toHaveBeenCalled();
  });

  it('quita una promoción sin enviar productos', async () => {
    const order = await createdOrder();
    findOrder.mockResolvedValue(order);

    await call(updateOrder, { excludedPromotionIds: ['promo-isla'] });

    expect(order).toMatchObject({ subtotal: 26000, total: 26000, promotions: [] });
    expect(order.items[0].discountAmount).toBe(0);
    expect(order.excludedPromotions).toMatchObject([{ promotionId: 'promo-isla', by: 'u1' }]);
  });

  it('conserva las promociones quitadas si no se envían', async () => {
    const order = await createdOrder();
    findOrder.mockResolvedValue(order);
    await call(updateOrder, { excludedPromotionIds: ['promo-isla'] });

    await call(updateOrder, { items: [{ ...item, quantity: 4 }] });

    expect(order).toMatchObject({ total: 52000, promotions: [] });
    expect(order.excludedPromotions).toHaveLength(1);
  });

  it('rechaza una cantidad inválida sin guardar', async () => {
    const order = await createdOrder();
    findOrder.mockResolvedValue(order);

    const { response } = await call(updateOrder, { items: [{ ...item, quantity: 501 }] });

    expect(response.status).toHaveBeenCalledWith(400);
    expect(order.save).not.toHaveBeenCalled();
  });
});

describe('closeOrder', () => {
  it('valida los pagos contra el total con descuento y no consulta promociones', async () => {
    const order = await createdOrder();
    order.status = 'delivered';
    order.inventoryDeductedAt = new Date();
    findOrder.mockResolvedValue(order);
    findPromotions.mockClear();

    const rejected = await call(closeOrder as any, { payments: [{ method: 'cash', amount: 26000 }] });
    expect(rejected.response.status).toHaveBeenCalledWith(400);

    const { response } = await call(closeOrder as any, { payments: [{ method: 'cash', amount: 22000 }] });
    expect(response.status).not.toHaveBeenCalled();
    expect(order).toMatchObject({ status: 'billed', total: 22000 });
    expect(findPromotions).not.toHaveBeenCalled();
  });
});

describe('previewPromotions', () => {
  it('calcula sin guardar', async () => {
    const { body } = await call(previewPromotions, { items: [item] });

    expect(Object.keys(body).sort()).toEqual(['excludedPromotions', 'items', 'promotions', 'subtotal', 'total']);
    expect(body).toMatchObject({ subtotal: 26000, total: 22000 });
    expect(createOrderDoc).not.toHaveBeenCalled();
    expect(findOrder).not.toHaveBeenCalled();
  });

  it('usa lo guardado del pedido indicado', async () => {
    const order = await createdOrder();
    findOrder.mockReturnValue({ lean: async () => order.toObject() });
    findPromotions.mockClear();

    const { body } = await call(previewPromotions, { orderId: ORDER_ID, items: [item] });

    expect(body.total).toBe(22000);
    expect(findPromotions).not.toHaveBeenCalled();
    expect(order.save).not.toHaveBeenCalled();
  });

  it.each([
    ['cantidad', { items: [{ ...item, quantity: 0 }] }, 400],
    ['lista vacía', { items: [] }, 400],
    ['orderId', { orderId: 'x', items: [item] }, 400],
  ])('rechaza %s inválida', async (_label, payload, status) => {
    const { response } = await call(previewPromotions, payload);
    expect(response.status).toHaveBeenCalledWith(status);
  });

  it('responde 404 si el pedido no existe', async () => {
    findOrder.mockReturnValue({ lean: async () => null });
    const { response } = await call(previewPromotions, { orderId: ORDER_ID, items: [item] });
    expect(response.status).toHaveBeenCalledWith(404);
  });

  it('no calcula sobre un pedido facturado', async () => {
    findOrder.mockReturnValue({ lean: async () => ({ status: 'billed', items: [] }) });
    const { response } = await call(previewPromotions, { orderId: ORDER_ID, items: [item] });
    expect(response.status).toHaveBeenCalledWith(400);
  });
});
