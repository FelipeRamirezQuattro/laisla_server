import { RequestHandler, Router } from 'express';
import { isValidObjectId } from 'mongoose';
import SiteImage from '../../models/SiteImage';
import { requireRole } from '../../middleware/requireRole';
import { imageBody } from '../../middleware/imageUpload';
import { listMenuImages } from '../../utils/siteMenu';

const router = Router();
router.use(requireRole('admin', 'superadmin'));

const handle = (message: string, action: RequestHandler): RequestHandler => async (req, res, next) => {
  try {
    await action(req, res, next);
  } catch {
    res.status(500).json({ error: message });
  }
};

router.get('/', handle('Error al obtener la carta', async (_req, res) => {
  res.json({ images: await listMenuImages() });
}));

router.post('/', ...imageBody, handle('Error al guardar la imagen', async (req, res) => {
  const last = await SiteImage.findOne({ kind: 'menu' }).sort({ order: -1 }).select('order').lean();
  const image = await SiteImage.create({
    data: req.body,
    contentType: res.locals.contentType,
    kind: 'menu',
    order: last ? last.order + 1 : 0,
  });
  res.status(201).json({ _id: image._id });
}));

router.put('/order', handle('Error al ordenar la carta', async (req, res) => {
  const ids: unknown = req.body?.ids;
  if (!Array.isArray(ids) || !ids.every((id) => typeof id === 'string' && isValidObjectId(id))) {
    res.status(400).json({ error: 'Lista de imágenes inválida' });
    return;
  }
  await SiteImage.bulkWrite(
    ids.map((id, order) => ({ updateOne: { filter: { _id: id, kind: 'menu' }, update: { order } } })),
  );
  res.status(204).end();
}));

router.delete('/:id', handle('Error al borrar la imagen', async (req, res) => {
  if (!isValidObjectId(req.params.id)) {
    res.status(404).json({ error: 'Imagen no encontrada' });
    return;
  }
  await SiteImage.deleteOne({ _id: req.params.id, kind: 'menu' });
  res.status(204).end();
}));

export default router;
