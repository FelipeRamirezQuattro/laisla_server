// Motor de promociones: funciones puras. Solo el servidor calcula descuentos.

export interface PromoOption { recipeId: string; variantSize?: string } // sin tamaño = cualquiera
export interface PromoGroup { quantity: number; options: PromoOption[] }
export interface PromoBenefit { type: 'fixed_price' | 'percent'; value: number }
export interface PromoRule { promotionId: string; name: string; groups: PromoGroup[]; benefit: PromoBenefit }
export interface UsedUnits { recipeId: string; variantSize: string; quantity: number }
export interface AppliedPromotion extends PromoRule { times: number; amount: number; units: UsedUnits[] }
export interface EngineItem {
  productId: string; variantSize?: string; productType?: 'product' | 'recipe';
  quantity: number; unitPrice: number; complimentary?: boolean;
  taxRate?: number; taxAmount?: number; discountAmount?: number;
}

const MAX_STATES = 20000;

/** Unidades intercambiables: misma receta, tamaño y precio. */
interface Kind { recipeId: string; variantSize: string; price: number; lines: number[] }
/** Una aplicación posible de una promoción: cuántas unidades toma de cada tipo. */
interface Bundle { rule: PromoRule; take: number[]; saving: number }
/**
 * Candidata de la búsqueda. `cost` empieza con las unidades por tipo y puede traer topes
 * adicionales; `score` se compara en orden (el primer valor manda).
 */
interface Option { bundle: Bundle; cost: number[]; score: number[] }

const unitKey = (recipeId: string, variantSize?: string) => `${recipeId}|${variantSize || ''}`;

const ruleKey = ({ promotionId, groups, benefit }: PromoRule) =>
  JSON.stringify([
    String(promotionId),
    groups.map((g) => [g.quantity, g.options.map((o) => unitKey(String(o.recipeId), o.variantSize))]),
    benefit.type,
    benefit.value,
  ]);

const fits = (take: number[], counts: number[]) => take.every((n, k) => n <= counts[k]);

const compare = (a: number[], b: number[]) => {
  const i = a.findIndex((n, j) => n !== b[j]);
  return i < 0 ? 0 : a[i] - b[i];
};

const consume = (counts: number[], take: number[]) => take.forEach((n, k) => { counts[k] -= n; });

function savingOf(benefit: PromoBenefit, sum: number): number {
  const saving = benefit.type === 'percent'
    ? Math.round((sum * benefit.value) / 100)
    : Math.round(sum - benefit.value);
  return Math.min(saving, sum);
}

/** Todas las formas de cumplir la regla con las unidades disponibles que sí ahorran. */
function bundlesFor(rule: PromoRule, kinds: Kind[], counts: number[]): Bundle[] {
  let takes: number[][] = [kinds.map(() => 0)];
  for (const group of rule.groups) {
    const eligible = kinds.flatMap((kind, k) =>
      group.options.some((o) =>
        String(o.recipeId) === kind.recipeId && (!o.variantSize || o.variantSize === kind.variantSize))
        ? [k] : []);
    const next = new Map<string, number[]>();
    const pick = (take: number[], from: number, left: number) => {
      if (left === 0) {
        next.set(take.join(','), [...take]);
        return;
      }
      for (let i = from; i < eligible.length; i++) {
        const k = eligible[i];
        if (take[k] >= counts[k]) continue;
        take[k]++;
        pick(take, i, left - 1);
        take[k]--;
      }
    };
    takes.forEach((take) => pick([...take], 0, group.quantity));
    takes = [...next.values()];
  }
  return takes.flatMap((take) => {
    const sum = take.reduce((acc, n, k) => acc + n * kinds[k].price, 0);
    const saving = savingOf(rule.benefit, sum);
    return saving > 0 ? [{ rule, take, saving }] : [];
  });
}

/**
 * Mejor conjunto de candidatas según `score`; voraz si hay demasiados estados.
 * `left` empieza con las unidades de cada uno de los `kindCount` tipos.
 */
function bestCombination(options: Option[], left: number[], kindCount: number): Bundle[] {
  const byKind = left.slice(0, kindCount).map((_, k) => options.filter((o) => o.cost[k]));
  const states = byKind.reduce((acc, list, k) => (list.length ? acc * (left[k] + 1) : acc), 1);
  const zero = options[0]?.score.map(() => 0) ?? [];

  if (states > MAX_STATES) {
    const rest = [...left];
    const chosen: Bundle[] = [];
    for (const option of [...options].sort((a, b) => compare(b.score, a.score))) {
      while (fits(option.cost, rest)) {
        consume(rest, option.cost);
        chosen.push(option.bundle);
      }
    }
    return chosen;
  }

  type Result = { score: number[]; chosen: Bundle[] };
  const memo = new Map<string, Result>();
  const search = (current: number[]): Result => {
    const first = byKind.findIndex((list, k) => current[k] > 0 && list.length > 0);
    if (first < 0) return { score: zero, chosen: [] };
    const key = current.join(',');
    const known = memo.get(key);
    if (known) return known;

    // O una unidad del primer tipo queda por fuera, o entra en alguna promoción.
    const skipped = [...current];
    skipped[first]--;
    let best = search(skipped);
    for (const option of byKind[first]) {
      if (!fits(option.cost, current)) continue;
      const rest = [...current];
      consume(rest, option.cost);
      const sub = search(rest);
      const score = option.score.map((n, i) => n + sub.score[i]);
      if (compare(score, best.score) > 0) best = { score, chosen: [option.bundle, ...sub.chosen] };
    }
    memo.set(key, best);
    return best;
  };
  return search(left).chosen;
}

/**
 * Reconstruye una promoción ya aplicada solo con las unidades que tenía registradas,
 * buscando conservar el máximo de unidades y aplicaciones (hasta `times`) y luego de ahorro.
 */
function rebuildLocked(rule: AppliedPromotion, kinds: Kind[], counts: number[]): Bundle[] {
  const budget = new Map(rule.units.map((u) => [unitKey(String(u.recipeId), u.variantSize), u.quantity]));
  const keys = [...budget.keys()];
  const keyOf = kinds.map((kind) => unitKey(kind.recipeId, kind.variantSize));
  const capped = counts.map((n, k) => Math.min(n, budget.get(keyOf[k]) ?? 0));

  // Además de las unidades, limitan lo registrado por receta y tamaño y el número de veces.
  const options = bundlesFor(rule, kinds, capped).map((bundle) => ({
    bundle,
    cost: [
      ...bundle.take,
      ...keys.map((key) => bundle.take.reduce((acc, n, k) => (keyOf[k] === key ? acc + n : acc), 0)),
      1,
    ],
    score: [bundle.take.reduce((a, b) => a + b, 0), 1, bundle.saving],
  }));
  return bestCombination(options, [...capped, ...budget.values(), rule.times], kinds.length);
}

/** Reparte `amount` en proporción al precio, por mayores restos; la suma es exacta. */
function split(amount: number, prices: number[]): number[] {
  const sum = prices.reduce((a, b) => a + b, 0);
  const shares = prices.map((p) => Math.floor((amount * p) / sum));
  const pending = amount - shares.reduce((a, b) => a + b, 0);
  prices
    .map((p, i) => ({ i, remainder: (amount * p) % sum }))
    .sort((a, b) => b.remainder - a.remainder || a.i - b.i)
    .slice(0, pending)
    .forEach(({ i }) => { shares[i]++; });
  return shares;
}

export function applyPromotions<T extends EngineItem>(input: {
  items: T[]; active: PromoRule[]; locked: AppliedPromotion[]; excludedIds: string[];
}): { items: T[]; applied: AppliedPromotion[]; subtotal: number; total: number } {
  const { items } = input;
  const excluded = new Set(input.excludedIds.map(String));
  const allowed = <R extends PromoRule>(rules: R[]) => rules.filter((r) => !excluded.has(String(r.promotionId)));

  const byKey = new Map<string, Kind>();
  items.forEach((item, index) => {
    if (item.productType !== 'recipe' || item.complimentary) return;
    const recipeId = String(item.productId);
    const variantSize = item.variantSize || '';
    const key = `${unitKey(recipeId, variantSize)}|${item.unitPrice}`;
    const kind = byKey.get(key) ?? { recipeId, variantSize, price: item.unitPrice, lines: [] };
    kind.lines.push(index);
    byKey.set(key, kind);
  });
  const kinds = [...byKey.values()];
  const counts = kinds.map((k) => k.lines.reduce((acc, i) => acc + items[i].quantity, 0));

  const lockedBundles = allowed(input.locked).flatMap((rule) => {
    const bundles = rebuildLocked(rule, kinds, counts);
    bundles.forEach((bundle) => consume(counts, bundle.take));
    return bundles;
  });
  const activeBundles = bestCombination(
    allowed(input.active)
      .flatMap((rule) => bundlesFor(rule, kinds, counts))
      .map((bundle) => ({ bundle, cost: bundle.take, score: [bundle.saving] })),
    counts, kinds.length);

  const discounts = items.map(() => 0);
  const freeUnits = kinds.map((k) => k.lines.flatMap((i) => Array<number>(items[i].quantity).fill(i)));
  const appliedByKey = new Map<string, AppliedPromotion>();

  for (const { rule, take, saving } of [...lockedBundles, ...activeBundles]) {
    const key = ruleKey(rule);
    const { promotionId, name, groups, benefit } = rule;
    const entry = appliedByKey.get(key)
      ?? { promotionId, name, groups, benefit, times: 0, amount: 0, units: [] as UsedUnits[] };
    appliedByKey.set(key, entry);
    entry.times++;
    entry.amount += saving;

    const lines: number[] = [];
    const prices: number[] = [];
    take.forEach((n, k) => {
      if (!n) return;
      const { recipeId, variantSize, price } = kinds[k];
      for (const line of freeUnits[k].splice(0, n)) {
        lines.push(line);
        prices.push(price);
      }
      const used = entry.units.find((u) => u.recipeId === recipeId && u.variantSize === variantSize);
      if (used) used.quantity += n;
      else entry.units.push({ recipeId, variantSize, quantity: n });
    });
    split(saving, prices).forEach((share, i) => { discounts[lines[i]] += share; });
  }

  const priced = items.map((item, i): T => {
    const result = { ...item, discountAmount: discounts[i] };
    const rate = item.taxRate ?? 0;
    if (rate > 0 && !item.complimentary) {
      const net = item.unitPrice * item.quantity - discounts[i];
      result.taxAmount = (net * rate) / (1 + rate) / item.quantity;
    }
    return result;
  });

  const applied = [...appliedByKey.values()];
  const subtotal = items.reduce((acc, item) => acc + item.unitPrice * item.quantity, 0);
  const total = applied.reduce((acc, a) => acc - a.amount, subtotal);
  return { items: priced, applied, subtotal, total };
}
