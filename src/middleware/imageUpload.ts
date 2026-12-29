import express, { RequestHandler } from 'express';
import { detectImageType } from '../utils/imageType';

const validate: RequestHandler = (req, res, next) => {
  const type = Buffer.isBuffer(req.body) ? detectImageType(req.body) : null;
  if (!type) {
    res.status(400).json({ error: 'El archivo no es una imagen JPG, PNG o WebP' });
    return;
  }
  res.locals.contentType = type;
  next();
};

/** Cuerpo binario de una imagen: deja el Buffer en req.body y el tipo en res.locals.contentType. */
export const imageBody: RequestHandler[] = [
  express.raw({ type: ['image/jpeg', 'image/png', 'image/webp'], limit: '2mb' }),
  validate,
];
