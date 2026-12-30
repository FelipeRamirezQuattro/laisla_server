// Precio de un pedido con promociones. Lo calcula solo el servidor: crear, editar y vista previa.
import Promotion from '../models/Promotion';
import type { IExcludedPromotion } from '../models/Order';
import { applyPromotions, type AppliedPromotion, type EngineItem } from '../utils/promotions/engine';
import { toActiveRules, todayBogota, type PromotionDoc } from '../utils/promotions/rules';

export interface PriceResult<T extends EngineItem = EngineItem> {
  items: T[];
  promotions: AppliedPromotion[];
  excludedPromotions: IExcludedPromotion[];
  subtotal: number;
  total: number;
}

/** Lo guardado en el pedido, como objetos planos. Los pedidos viejos no traen promociones. */
export interface PreviousPrice {
  items: EngineItem[];
  promotions?: AppliedPromotion[];
  excludedPromotions?: IExcludedPromotion[];
  subtotal: number;
  total: number;
}

const lineKey = (item: EngineItem) => JSON.stringify([
  String(item.productId), item.variantSize || '', item.quantity, item.unitPrice, Boolean(item.complimentary),
]);

/** Lo que obliga a recalcular: las líneas (sin importar el orden) y las promociones quitadas. */
const signature = (items: EngineItem[], excludedIds: string[]) =>
  JSON.stringify([items.map(lineKey).sort(), [...new Set(excludedIds)].sort()]);

/** Devuelve lo guardado, respetando el orden y los demás datos de las líneas recibidas. */
function keepStored<T extends EngineItem>(items: T[], previous: PreviousPrice): PriceResult<T> {
  const stored = new Map<string, EngineItem[]>();
  previous.items.forEach((item) => {
    const key = lineKey(item);
    stored.set(key, [...(stored.get(key) ?? []), item]);
  });
  return {
    items: items.map((item) => {
      const { discountAmount, taxAmount, taxRate, taxType } =
        stored.get(lineKey(item))!.shift() as EngineItem & { taxType?: string };
      return { ...item, discountAmount: discountAmount ?? 0, taxAmount, taxRate, taxType };
    }),
    promotions: previous.promotions ?? [],
    excludedPromotions: previous.excludedPromotions ?? [],
    subtotal: previous.subtotal,
    total: previous.total,
  };
}

export async function priceOrder<T extends EngineItem>(input: {
  items: T[]; excludedIds: string[]; userId: string; previous?: PreviousPrice;
}): Promise<PriceResult<T>> {
  const { items, excludedIds, userId, previous } = input;
  const before = previous && signature(
    previous.items, (previous.excludedPromotions ?? []).map((p) => p.promotionId));
  if (previous && signature(items, excludedIds) === before) return keepStored(items, previous);

  const docs = await Promotion.find({ active: true }).lean() as unknown as PromotionDoc[];

  // Las ya registradas conservan quién y cuándo; un id que no se conoce no se registra.
  const excludedPromotions = [...new Set(excludedIds)].flatMap((id): IExcludedPromotion[] => {
    const known = previous?.excludedPromotions?.find((p) => p.promotionId === id);
    if (known) return [known];
    const name = previous?.promotions?.find((p) => p.promotionId === id)?.name
      ?? docs.find((d) => String(d._id) === id)?.name;
    if (!name) return [];
    return [{ promotionId: id, name, by: userId as unknown as IExcludedPromotion['by'], at: new Date() }];
  });
  const registered = excludedPromotions.map((p) => p.promotionId);
  if (previous && signature(items, registered) === before) return keepStored(items, previous);

  const priced = applyPromotions({
    items,
    active: toActiveRules(docs, todayBogota()),
    locked: previous?.promotions ?? [],
    excludedIds: registered,
  });
  return {
    items: priced.items,
    promotions: priced.applied,
    excludedPromotions,
    subtotal: priced.subtotal,
    total: priced.total,
  };
}
