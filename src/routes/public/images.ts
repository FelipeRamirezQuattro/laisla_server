import { Router } from 'express';
import { isValidObjectId } from 'mongoose';
import SiteImage from '../../models/SiteImage';

const router = Router();

router.get('/:id', async (req, res) => {
  try {
    const image = isValidObjectId(req.params.id) ? await SiteImage.findById(req.params.id) : null;
    if (!image) { res.status(404).json({ error: 'Imagen no encontrada' }); return; }
    res.set({
      'Content-Type': image.contentType,
      // Cada subida tiene un id nuevo, así que el contenido de una URL nunca cambia.
      'Cache-Control': 'public, max-age=31536000, immutable',
      'X-Content-Type-Options': 'nosniff',
    });
    res.send(image.data);
  } catch {
    res.status(500).json({ error: 'Error al obtener la imagen' });
  }
});

export default router;
