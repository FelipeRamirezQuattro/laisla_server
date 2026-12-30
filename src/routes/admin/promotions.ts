import { RequestHandler, Response, Router } from 'express';
import { isValidObjectId } from 'mongoose';
import Recipe from '../../costs/models/Recipe';
import Order from '../../models/Order';
import Promotion, { IPromotion } from '../../models/Promotion';
import { requireRole } from '../../middleware/requireRole';
import { getBilledOrderMatch } from '../../utils/orderQueries';
import {
  isCandidate, isInDateRange, suggestCandidate, todayBogota, validatePromotionInput,
} from '../../utils/promotions/rules';
import { localDaysAgo } from '../../utils/timezone';

const router = Router();
router.use(requireRole('admin', 'superadmin'));

const handle = (message: string, action: RequestHandler): RequestHandler => async (req, res, next) => {
  try {
    await action(req, res, next);
  } catch {
    res.status(500).json({ error: message });
  }
};

/** Busca la promoción; si no existe responde 404 y devuelve null. */
async function findPromotion(id: string, res: Response): Promise<IPromotion | null> {
  const promotion = isValidObjectId(id) ? await Promotion.findById(id) : null;
  if (!promotion) res.status(404).json({ error: 'Promoción no encontrada' });
  return promotion;
}

async function findDailyPromotion(id: string, res: Response): Promise<IPromotion | null> {
  const promotion = await findPromotion(id, res);
  if (!promotion || promotion.kind === 'daily') return promotion;
  res.status(400).json({ error: 'La promoción no es de torta del día' });
  return null;
}

/** Con pedidos abiertos que la usan no se puede cambiar: responde 409 y devuelve true. */
async function blockedByOpenOrders(id: string, res: Response): Promise<boolean> {
  const orders = await Order.find({ status: { $nin: ['billed', 'cancelled'] }, 'promotions.promotionId': id })
    .populate('tableId', 'name')
    .select('tableId createdAt')
    .lean();
  if (!orders.length) return false;
  res.status(409).json({
    error: 'La promoción está en pedidos abiertos',
    orders: orders.map((order) => ({
      _id: order._id,
      tableName: (order.tableId as unknown as { name?: string } | null)?.name ?? 'Para llevar',
      createdAt: order.createdAt,
    })),
  });
  return true;
}

router.get('/', handle('Error al obtener las promociones', async (_req, res) => {
  res.json(await Promotion.find().sort({ createdAt: -1 }).lean());
}));

router.get('/pending-daily', handle('Error al obtener la torta del día pendiente', async (_req, res) => {
  const today = todayBogota();
  const daily = await Promotion.find({ kind: 'daily', active: true }).lean();
  res.json(daily
    .filter((p) => isInDateRange(p, today) && p.dailyPick?.date !== today)
    .map(({ _id, name }) => ({ _id, name })));
}));

router.post('/', handle('Error al crear la promoción', async (req, res) => {
  const input = validatePromotionInput(req.body);
  if (!input.ok) { res.status(400).json({ error: input.error }); return; }
  res.status(201).json(await Promotion.create(input.value));
}));

router.put('/:id', handle('Error al actualizar la promoción', async (req, res) => {
  const input = validatePromotionInput(req.body);
  if (!input.ok) { res.status(400).json({ error: input.error }); return; }
  const promotion = await findPromotion(req.params.id, res);
  if (!promotion || await blockedByOpenOrders(String(promotion._id), res)) return;

  const { kind, groups } = input.value;
  const pick = promotion.dailyPick;
  const stalePick = pick && (kind !== 'daily' || !isCandidate(groups, pick));
  promotion.set({ ...input.value, ...(stalePick ? { dailyPick: undefined } : {}) });
  await promotion.save();
  res.json(promotion);
}));

router.patch('/:id/active', handle('Error al cambiar el estado de la promoción', async (req, res) => {
  const active: unknown = req.body?.active;
  if (typeof active !== 'boolean') { res.status(400).json({ error: 'El estado activo no es válido' }); return; }
  const promotion = await findPromotion(req.params.id, res);
  if (!promotion || (!active && await blockedByOpenOrders(String(promotion._id), res))) return;
  promotion.set({ active });
  await promotion.save();
  res.json(promotion);
}));

router.delete('/:id', handle('Error al eliminar la promoción', async (req, res) => {
  const promotion = await findPromotion(req.params.id, res);
  if (!promotion || await blockedByOpenOrders(String(promotion._id), res)) return;
  await promotion.deleteOne();
  res.status(204).end();
}));

router.get('/:id/daily-suggestion', handle('Error al sugerir la torta del día', async (req, res) => {
  const promotion = await findDailyPromotion(req.params.id, res);
  if (!promotion) return;
  // Mismo filtro que la pantalla de pedidos: solo se sugiere lo que se puede vender.
  const { options } = promotion.groups[0];
  const sellable = await Recipe.find({
    _id: { $in: options.map((o) => String(o.recipeId)) }, active: true, isProduct: true, isSubRecipe: false,
  }).select('_id').lean();
  const sellableIds = new Set(sellable.map((recipe) => String(recipe._id)));
  const candidates = options.filter((o) => sellableIds.has(String(o.recipeId)));
  if (!candidates.length) {
    res.status(409).json({ error: 'Ninguna de las tortas candidatas está disponible' });
    return;
  }
  const sales = await Order.aggregate<{ _id: { recipeId: unknown; variantSize?: string }; quantity: number }>([
    { $match: getBilledOrderMatch({ start: localDaysAgo(7) }) },
    { $unwind: '$items' },
    { $match: { 'items.complimentary': { $ne: true } } },
    {
      $group: {
        _id: { recipeId: '$items.productId', variantSize: '$items.variantSize' },
        quantity: { $sum: '$items.quantity' },
      },
    },
  ]);
  const { recipeId, variantSize } = suggestCandidate(
    candidates,
    sales.map((s) => ({ recipeId: String(s._id.recipeId), variantSize: s._id.variantSize || '', quantity: s.quantity })),
  );
  res.json({ recipeId, ...(variantSize ? { variantSize } : {}) });
}));

router.put('/:id/daily-pick', handle('Error al guardar la torta del día', async (req, res) => {
  const promotion = await findDailyPromotion(req.params.id, res);
  if (!promotion) return;
  const { recipeId, variantSize } = req.body ?? {};
  if (typeof recipeId !== 'string' || !isCandidate(promotion.groups, { recipeId, variantSize })) {
    res.status(400).json({ error: 'La torta elegida no está entre las candidatas' });
    return;
  }
  promotion.set({ dailyPick: { date: todayBogota(), recipeId, ...(variantSize ? { variantSize } : {}) } });
  await promotion.save();
  res.json(promotion);
}));

export default router;
