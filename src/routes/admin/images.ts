import { Router } from 'express';
import SiteImage from '../../models/SiteImage';
import { imageBody } from '../../middleware/imageUpload';

const router = Router();

// Fotos de eventos: disponible para los mismos usuarios que editan eventos.
router.post('/', ...imageBody, async (req, res) => {
  try {
    const image = await SiteImage.create({ data: req.body, contentType: res.locals.contentType, kind: 'event' });
    res.status(201).json({ _id: image._id });
  } catch {
    res.status(500).json({ error: 'Error al guardar la imagen' });
  }
});

export default router;
