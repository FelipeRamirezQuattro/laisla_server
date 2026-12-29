import express from 'express';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import Recipe from '../../costs/models/Recipe';
import SiteImage from '../../models/SiteImage';
import menu from './menu';

vi.mock('../../costs/models/Recipe', () => ({ default: { find: vi.fn() } }));
vi.mock('../../models/SiteImage', () => ({ default: { find: vi.fn() } }));

const app = express();
app.use('/public/menu', menu);

const query = (value: unknown) => {
  const chain = { sort: () => chain, select: () => chain, lean: () => Promise.resolve(value) };
  return chain as never;
};

describe('carta pública', () => {
  it('envía solo las imágenes, nunca productos', async () => {
    vi.mocked(SiteImage.find).mockReturnValue(query([{ _id: 'img1' }]));
    const response = await request(app).get('/public/menu');
    // recipes y categories vacíos: el sitio publicado hoy todavía los lee.
    expect(response.body).toEqual({ recipes: [], categories: [], images: [{ _id: 'img1' }] });
    expect(Recipe.find).not.toHaveBeenCalled();
  });
});
