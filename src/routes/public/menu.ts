import { Router } from 'express';
import { listMenuImages } from '../../utils/siteMenu';

const router = Router();

// La carta son solo imágenes: ningún producto ni receta sale por esta ruta.
router.get('/', async (_req, res) => {
  try {
    // recipes y categories van vacíos porque el sitio publicado antes de este cambio los lee.
    res.json({ recipes: [], categories: [], images: await listMenuImages() });
  } catch {
    res.status(500).json({ error: 'Error al obtener menú público' });
  }
});

export default router;
