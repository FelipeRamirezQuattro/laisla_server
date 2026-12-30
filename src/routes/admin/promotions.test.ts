import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { env } from '../../config/env';
import { authMiddleware } from '../../middleware/auth';
import Recipe from '../../costs/models/Recipe';
import Order from '../../models/Order';
import Promotion from '../../models/Promotion';
import { todayBogota } from '../../utils/promotions/rules';
import { localDaysAgo } from '../../utils/timezone';
import promotions from './promotions';

vi.mock('../../models/Promotion', () => ({
  default: { find: vi.fn(), findById: vi.fn(), create: vi.fn() },
}));
vi.mock('../../costs/models/Recipe', () => ({ default: { find: vi.fn() } }));
vi.mock('../../models/Order', () => ({ default: { find: vi.fn(), aggregate: vi.fn() } }));

const app = express();
app.use(express.json());
app.use('/admin/promotions', authMiddleware, promotions);

const bearer = (role: string) => `Bearer ${jwt.sign({ id: 'u1', email: 'qa@laisla.test', role }, env.JWT_SECRET)}`;
const admin = () => ({ Authorization: bearer('admin') });
const ID = '64b000000000000000000001';
const A = '64b00000000000000000000a';
const B = '64b00000000000000000000b';

/** Imita las cadenas sort/select/populate/lean de mongoose. */
const query = (value: unknown) => {
  const chain = { sort: () => chain, select: () => chain, populate: () => chain, lean: () => Promise.resolve(value) };
  return chain as never;
};

const fakeDoc = (over: Record<string, unknown> = {}) => ({
  _id: ID,
  name: 'Torta del día',
  kind: 'daily',
  active: true,
  groups: [{ quantity: 1, options: [{ recipeId: A }, { recipeId: B }] }],
  benefit: { type: 'percent', value: 20 },
  set: vi.fn(),
  save: vi.fn(),
  deleteOne: vi.fn(),
  ...over,
});

const input = {
  name: 'Coronas',
  kind: 'standard',
  groups: [{ quantity: 2, options: [{ recipeId: A }] }],
  benefit: { type: 'fixed_price', value: 15000 },
};

const createdAt = '2026-12-30T10:00:00.000Z';
const openOrders = [
  { _id: 'o1', tableId: { name: 'Mesa 3' }, createdAt },
  { _id: 'o2', tableId: null, createdAt },
];
const blocked = {
  error: 'La promoción está en pedidos abiertos',
  orders: [{ _id: 'o1', tableName: 'Mesa 3', createdAt }, { _id: 'o2', tableName: 'Para llevar', createdAt }],
};

const url = `/admin/promotions/${ID}`;
const changes = {
  'PATCH active:false': () => request(app).patch(`${url}/active`).set(admin()).send({ active: false }),
  PUT: () => request(app).put(url).set(admin()).send(input),
  DELETE: () => request(app).delete(url).set(admin()),
};

let current: ReturnType<typeof fakeDoc>;

beforeEach(() => {
  vi.resetAllMocks();
  current = fakeDoc();
  vi.mocked(Promotion.findById).mockResolvedValue(current as never);
  vi.mocked(Order.find).mockReturnValue(query([]));
  vi.mocked(Recipe.find).mockReturnValue(query([{ _id: A }, { _id: B }]));
});

describe('administrar promociones', () => {
  it('un usuario sin rol admin recibe 403', async () => {
    const response = await request(app).get('/admin/promotions').set('Authorization', bearer('user'));
    expect(response.status).toBe(403);
  });

  it('el superadmin lista las promociones', async () => {
    vi.mocked(Promotion.find).mockReturnValue(query([{ _id: ID }]));
    const response = await request(app).get('/admin/promotions').set('Authorization', bearer('superadmin'));
    expect(response.body).toEqual([{ _id: ID }]);
  });

  it('crea la promoción sin aceptar dailyPick', async () => {
    vi.mocked(Promotion.create).mockResolvedValue({ _id: ID } as never);
    const response = await request(app).post('/admin/promotions').set(admin())
      .send({ ...input, dailyPick: { date: todayBogota(), recipeId: A } });
    expect(response.status).toBe(201);
    expect(vi.mocked(Promotion.create).mock.calls[0][0]).not.toHaveProperty('dailyPick');
  });

  it.each(['post', 'put'] as const)('%s con datos inválidos responde 400', async (method) => {
    const path = method === 'put' ? url : '/admin/promotions';
    const response = await request(app)[method](path).set(admin()).send({ ...input, name: '' });
    expect(response.status).toBe(400);
    expect(response.body.error).toEqual(expect.any(String));
  });

  it.each(Object.entries(changes))('%s con pedido abierto responde 409', async (_name, send) => {
    vi.mocked(Order.find).mockReturnValue(query(openOrders));
    const response = await send();
    expect(response.status).toBe(409);
    expect(response.body).toEqual(blocked);
    expect(Order.find).toHaveBeenCalledWith({ status: { $nin: ['billed', 'cancelled'] }, 'promotions.promotionId': ID });
    expect(current.save).not.toHaveBeenCalled();
    expect(current.deleteOne).not.toHaveBeenCalled();
  });

  const upper = `/admin/promotions/${ID.toUpperCase()}`;
  it.each([
    ['PATCH active:false', () => request(app).patch(`${upper}/active`).set(admin()).send({ active: false })],
    ['PUT', () => request(app).put(upper).set(admin()).send(input)],
    ['DELETE', () => request(app).delete(upper).set(admin())],
  ] as const)('%s con el id en mayúsculas también se bloquea', async (_name, send) => {
    // Como Mongo: la comparación con el id guardado distingue mayúsculas.
    vi.mocked(Order.find).mockImplementation(((filter: Record<string, unknown>) =>
      query(filter['promotions.promotionId'] === ID ? openOrders : [])) as never);
    expect((await send()).status).toBe(409);
    expect(current.save).not.toHaveBeenCalled();
    expect(current.deleteOne).not.toHaveBeenCalled();
  });

  it.each(Object.entries(changes))('%s sin pedidos abiertos responde 2xx', async (name, send) => {
    const response = await send();
    expect(response.status).toBe(name === 'DELETE' ? 204 : 200);
    expect(name === 'DELETE' ? current.deleteOne : current.save).toHaveBeenCalled();
  });

  it('activar no consulta los pedidos abiertos', async () => {
    const response = await request(app).patch(`${url}/active`).set(admin()).send({ active: true });
    expect(response.status).toBe(200);
    expect(current.set).toHaveBeenCalledWith({ active: true });
    expect(Order.find).not.toHaveBeenCalled();
  });

  it('active debe ser booleano', async () => {
    const response = await request(app).patch(`${url}/active`).set(admin()).send({ active: 'no' });
    expect(response.status).toBe(400);
  });

  it('PUT quita fechas omitidas y la torta que ya no aplica', async () => {
    current.set.mockClear();
    Object.assign(current, { dailyPick: { date: todayBogota(), recipeId: B } });
    await changes.PUT();
    expect(current.set).toHaveBeenCalledWith(expect.objectContaining({
      startDate: undefined, endDate: undefined, dailyPick: undefined,
    }));
  });

  it('PUT conserva la torta que sigue siendo candidata', async () => {
    Object.assign(current, { dailyPick: { date: todayBogota(), recipeId: B } });
    await request(app).put(url).set(admin()).send({ ...fakeDoc(), name: 'Otra' });
    expect(current.set.mock.calls[0][0]).not.toHaveProperty('dailyPick');
  });

  it('responde 404 si la promoción no existe o el id es inválido', async () => {
    vi.mocked(Promotion.findById).mockResolvedValue(null);
    expect((await changes.DELETE()).status).toBe(404);
    expect((await request(app).delete('/admin/promotions/x').set(admin())).status).toBe(404);
  });
});

describe('torta del día', () => {
  it('lista las activas y vigentes sin confirmar hoy', async () => {
    const today = todayBogota();
    vi.mocked(Promotion.find).mockReturnValue(query([
      fakeDoc({ _id: 'sin', name: 'Sin confirmar' }),
      fakeDoc({ _id: 'ayer', name: 'De ayer', dailyPick: { date: '2000-01-01', recipeId: A } }),
      fakeDoc({ _id: 'hoy', dailyPick: { date: today, recipeId: A } }),
      fakeDoc({ _id: 'vencida', endDate: '2000-01-01' }),
    ]));
    const response = await request(app).get('/admin/promotions/pending-daily').set(admin());
    expect(response.body).toEqual([{ _id: 'sin', name: 'Sin confirmar' }, { _id: 'ayer', name: 'De ayer' }]);
    expect(Promotion.find).toHaveBeenCalledWith({ kind: 'daily', active: true });
  });

  it('sugiere la menos vendida de los últimos 7 días', async () => {
    vi.mocked(Order.aggregate).mockResolvedValue([
      { _id: { recipeId: A, variantSize: 'UND' }, quantity: 4 },
      { _id: { recipeId: B, variantSize: 'UND' }, quantity: 1 },
    ]);
    const response = await request(app).get(`${url}/daily-suggestion`).set(admin());
    expect(response.body).toEqual({ recipeId: B });
    const pipeline = vi.mocked(Order.aggregate).mock.calls[0][0] as unknown as Record<string, unknown>[];
    expect(pipeline[0]).toMatchObject({ $match: { closedAt: { $gte: localDaysAgo(7) } } });
    expect(pipeline).toContainEqual({ $match: { 'items.complimentary': { $ne: true } } });
  });

  it('no sugiere recetas borradas o que ya no se venden', async () => {
    vi.mocked(Recipe.find).mockReturnValue(query([{ _id: A }]));
    vi.mocked(Order.aggregate).mockResolvedValue([{ _id: { recipeId: A }, quantity: 4 }]);
    const response = await request(app).get(`${url}/daily-suggestion`).set(admin());
    expect(response.body).toEqual({ recipeId: A });
    expect(Recipe.find).toHaveBeenCalledWith({
      _id: { $in: [A, B] }, active: true, isProduct: true, isSubRecipe: false,
    });
  });

  it('sin candidatas a la venta responde 409 con el motivo', async () => {
    vi.mocked(Recipe.find).mockReturnValue(query([]));
    vi.mocked(Order.aggregate).mockResolvedValue([]);
    const response = await request(app).get(`${url}/daily-suggestion`).set(admin());
    expect(response.status).toBe(409);
    expect(response.body).toEqual({ error: 'Ninguna de las tortas candidatas está disponible' });
  });

  it('guarda la torta elegida con el día de hoy', async () => {
    const response = await request(app).put(`${url}/daily-pick`).set(admin()).send({ recipeId: B });
    expect(response.status).toBe(200);
    expect(current.set).toHaveBeenCalledWith({ dailyPick: { date: todayBogota(), recipeId: B } });
    expect(current.save).toHaveBeenCalled();
  });

  it('rechaza una receta que no es candidata', async () => {
    const response = await request(app).put(`${url}/daily-pick`).set(admin()).send({ recipeId: ID });
    expect(response.status).toBe(400);
    expect(current.save).not.toHaveBeenCalled();
  });

  it('rechaza promociones que no son del día', async () => {
    Object.assign(current, { kind: 'standard' });
    expect((await request(app).get(`${url}/daily-suggestion`).set(admin())).status).toBe(400);
    expect((await request(app).put(`${url}/daily-pick`).set(admin()).send({ recipeId: A })).status).toBe(400);
  });
});
