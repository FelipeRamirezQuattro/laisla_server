import SiteImage from '../models/SiteImage';

// Solo ids: los binarios se piden uno por uno en /public/images/:id.
export const listMenuImages = () =>
  SiteImage.find({ kind: 'menu' }).sort({ order: 1, createdAt: 1 }).select('_id').lean();
