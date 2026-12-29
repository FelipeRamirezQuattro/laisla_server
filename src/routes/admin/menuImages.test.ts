import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { env } from '../../config/env';
import { authMiddleware } from '../../middleware/auth';
import SiteImage from '../../models/SiteImage';
import menuImages from './menuImages';

vi.mock('../../models/SiteImage', () => ({
  default: { find: vi.fn(), findOne: vi.fn(), create: vi.fn(), bulkWrite: vi.fn(), deleteOne: vi.fn() },
}));

const app = express();
app.use(express.json());
app.use('/admin/menu-images', authMiddleware, menuImages);

const bearer = (role: string) => `Bearer ${jwt.sign({ id: 'u1', email: 'qa@laisla.test', role }, env.JWT_SECRET)}`;
const admin = () => ({ Authorization: bearer('admin') });
const ids = ['64b000000000000000000001', '64b000000000000000000002'];
const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2]);

/** Imita la cadena find().sort().select().lean() de mongoose. */
const query = (value: unknown) => {
  const chain = { sort: () => chain, select: () => chain, lean: () => Promise.resolve(value) };
  return chain as never;
};
describe('administrar la carta en imágenes', () => {
  it('un usuario sin rol admin recibe 403', async () => {
    const response = await request(app).get('/admin/menu-images').set('Authorization', bearer('user'));
    expect(response.status).toBe(403);
  });

  it('lista las imágenes', async () => {
    vi.mocked(SiteImage.find).mockReturnValue(query(ids.map((_id) => ({ _id }))));
    const response = await request(app).get('/admin/menu-images').set(admin());
    expect(response.body).toEqual({ images: ids.map((_id) => ({ _id })) });
  });

  it('agrega la imagen al final del orden', async () => {
    vi.mocked(SiteImage.findOne).mockReturnValue(query({ order: 4 }));
    vi.mocked(SiteImage.create).mockResolvedValue({ _id: ids[0] } as never);
    const response = await request(app).post('/admin/menu-images').set(admin()).set('Content-Type', 'image/jpeg').send(jpeg);
    expect(response.status).toBe(201);
    expect(SiteImage.create).toHaveBeenCalledWith(expect.objectContaining({ kind: 'menu', order: 5 }));
  });

  it('guarda el nuevo orden', async () => {
    const response = await request(app).put('/admin/menu-images/order').set(admin()).send({ ids: [ids[1], ids[0]] });
    expect(response.status).toBe(204);
    expect(SiteImage.bulkWrite).toHaveBeenCalledWith([
      { updateOne: { filter: { _id: ids[1], kind: 'menu' }, update: { order: 0 } } },
      { updateOne: { filter: { _id: ids[0], kind: 'menu' }, update: { order: 1 } } },
    ]);
  });

  it('rechaza un orden con ids inválidos', async () => {
    const response = await request(app).put('/admin/menu-images/order').set(admin()).send({ ids: ['x'] });
    expect(response.status).toBe(400);
  });

  it('borra solo imágenes de la carta', async () => {
    const response = await request(app).delete(`/admin/menu-images/${ids[0]}`).set(admin());
    expect(response.status).toBe(204);
    expect(SiteImage.deleteOne).toHaveBeenCalledWith({ _id: ids[0], kind: 'menu' });
  });
});
