import express from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import SiteImage from '../../models/SiteImage';
import { errorHandler } from '../../middleware/errorHandler';
import adminImages from './images';
import publicImages from '../public/images';

vi.mock('../../models/SiteImage', () => ({ default: { create: vi.fn(), findById: vi.fn() } }));

const app = express();
app.use(express.json({ limit: '1mb' }));
app.use('/admin/images', adminImages);
app.use('/public/images', publicImages);
app.use(errorHandler);

const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
const id = '64b000000000000000000001';
const upload = (body: Buffer) => request(app).post('/admin/images').set('Content-Type', 'image/jpeg').send(body);

beforeEach(() => vi.clearAllMocks());

describe('imágenes del sitio', () => {
  it('guarda un JPEG y devuelve su id', async () => {
    vi.mocked(SiteImage.create).mockResolvedValue({ _id: id } as never);
    const response = await upload(jpeg);
    expect(response.status).toBe(201);
    expect(response.body).toEqual({ _id: id });
    expect(SiteImage.create).toHaveBeenCalledWith(expect.objectContaining({ kind: 'event', contentType: 'image/jpeg' }));
  });

  it('rechaza un archivo que no es imagen', async () => {
    const response = await upload(Buffer.from('esto no es una foto'));
    expect(response.status).toBe(400);
    expect(response.body.error).toBe('El archivo no es una imagen JPG, PNG o WebP');
    expect(SiteImage.create).not.toHaveBeenCalled();
  });

  it('rechaza más de 2 MB', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const response = await upload(Buffer.concat([jpeg, Buffer.alloc(2 * 1024 * 1024)]));
    expect(response.status).toBe(413);
  });

  it('entrega la imagen con su tipo y caché', async () => {
    vi.mocked(SiteImage.findById).mockResolvedValue({ data: jpeg, contentType: 'image/jpeg' } as never);
    const response = await request(app).get(`/public/images/${id}`);
    expect(response.status).toBe(200);
    expect(response.headers['content-type']).toBe('image/jpeg');
    expect(response.headers['cache-control']).toBe('public, max-age=31536000, immutable');
    expect(response.headers['x-content-type-options']).toBe('nosniff');
    expect(Buffer.compare(response.body, jpeg)).toBe(0);
  });

  it('responde 404 con un id inválido', async () => {
    const response = await request(app).get('/public/images/abc');
    expect(response.status).toBe(404);
    expect(SiteImage.findById).not.toHaveBeenCalled();
  });
});
