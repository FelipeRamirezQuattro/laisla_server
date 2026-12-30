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

const unitKey = (recipeId: string, variantSize?: string) => `${recipeId}|${variantSize || ''}`;

const ruleKey = ({ promotionId, groups, benefit }: PromoRule) =>
  JSON.stringify([
    String(promotionId),
    groups.map((g) => [g.quantity, g.options.map((o) => unitKey(String(o.recipeId), o.variantSize))]),
    benefit.type,
    benefit.value,
  ]);

const fits = (take: number[], counts: number[]) => take.every((n, k) => n <= counts[k]);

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

/** Reconstruye lo ya aplicado: primero con sus mismas unidades, luego completa con otras. */
function rebuildLocked(locked: AppliedPromotion[], kinds: Kind[], counts: number[]): Bundle[] {
  const chosen: Bundle[] = [];
  const state = locked.map((rule) => ({
    rule,
    times: rule.times,
    preferred: new Map(rule.units.map((u) => [unitKey(String(u.recipeId), u.variantSize), u.quantity])),
  }));

  for (const onlyPreferred of [true, false]) {
    for (const entry of state) {
      while (entry.times > 0) {
        let best: { bundle: Bundle; used: Map<string, number>; score: number } | undefined;
        for (const bundle of bundlesFor(entry.rule, kinds, counts)) {
          const used = new Map<string, number>();
          let score = 0;
          let total = 0;
          bundle.take.forEach((n, k) => {
            if (!n) return;
            const key = unitKey(kinds[k].recipeId, kinds[k].variantSize);
            const hit = Math.min(n, (entry.preferred.get(key) ?? 0) - (used.get(key) ?? 0));
            used.set(key, (used.get(key) ?? 0) + hit);
            score += hit;
            total += n;
          });
          if (onlyPreferred && score < total) continue;
          if (!best || score > best.score || (score === best.score && bundle.saving > best.bundle.saving)) {
            best = { bundle, used, score };
          }
        }
        if (!best) break;
        best.used.forEach((n, key) => entry.preferred.set(key, (entry.preferred.get(key) ?? 0) - n));
        consume(counts, best.bundle.take);
        chosen.push(best.bundle);
        entry.times--;
      }
    }
  }
  return chosen;
}

/** Combinación de mayor ahorro total; voraz si hay demasiados estados. */
function bestCombination(bundles: Bundle[], counts: number[]): Bundle[] {
  const states = counts.reduce(
    (acc, n, k) => (bundles.some((b) => b.take[k]) ? acc * (n + 1) : acc), 1);

  if (states > MAX_STATES) {
    const left = [...counts];
    const chosen: Bundle[] = [];
    for (const bundle of [...bundles].sort((a, b) => b.saving - a.saving)) {
      while (fits(bundle.take, left)) {
        consume(left, bundle.take);
        chosen.push(bundle);
      }
    }
    return chosen;
  }

  const byKind = counts.map((_, k) => bundles.filter((b) => b.take[k]));
  const memo = new Map<string, { saving: number; chosen: Bundle[] }>();
  const search = (left: number[]): { saving: number; chosen: Bundle[] } => {
    const first = left.findIndex((n, k) => n > 0 && byKind[k].length > 0);
    if (first < 0) return { saving: 0, chosen: [] };
    const key = left.join(',');
    const known = memo.get(key);
    if (known) return known;

    // O una unidad del primer tipo queda a precio normal, o entra en alguna promoción.
    const skipped = [...left];
    skipped[first]--;
    let best = search(skipped);
    for (const bundle of byKind[first]) {
      if (!fits(bundle.take, left)) continue;
      const rest = [...left];
      consume(rest, bundle.take);
      const sub = search(rest);
      if (bundle.saving + sub.saving > best.saving) {
        best = { saving: bundle.saving + sub.saving, chosen: [bundle, ...sub.chosen] };
      }
    }
    memo.set(key, best);
    return best;
  };
  return search(counts).chosen;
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

  const lockedBundles = rebuildLocked(allowed(input.locked), kinds, counts);
  const activeBundles = bestCombination(
    allowed(input.active).flatMap((rule) => bundlesFor(rule, kinds, counts)), counts);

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
