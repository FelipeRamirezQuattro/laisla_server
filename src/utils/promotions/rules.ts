// Reglas de promociones guardadas: validación, vigencia y torta del día. Funciones puras.
import { isValidObjectId } from 'mongoose';
import { formatInTimeZone } from 'date-fns-tz';
import { TZ } from '../timezone';
import type { PromoBenefit, PromoGroup, PromoOption, PromoRule, UsedUnits } from './engine';

const MAX_QUANTITY = 20;
const MAX_OPTIONS = 100;

export interface DailyPick { date: string; recipeId: string; variantSize?: string }

export interface PromotionInput {
  name: string;
  kind: 'standard' | 'daily';
  active?: boolean;
  startDate?: string;
  endDate?: string;
  groups: PromoGroup[];
  benefit: PromoBenefit;
}

export interface PromotionDoc extends PromotionInput {
  _id: unknown;
  active: boolean;
  dailyPick?: DailyPick | null;
}

/** Día calendario en Bogotá (YYYY-MM-DD) del instante dado. */
export const todayBogota = (now: Date = new Date()): string => formatInTimeZone(now, TZ, 'yyyy-MM-dd');

export const isInDateRange = ({ startDate, endDate }: Pick<PromotionInput, 'startDate' | 'endDate'>, day: string) =>
  (!startDate || day >= startDate) && (!endDate || day <= endDate);

const toOption = ({ recipeId, variantSize }: PromoOption): PromoOption =>
  ({ recipeId: String(recipeId), ...(variantSize ? { variantSize } : {}) });

export const isCandidate = (groups: PromoGroup[], { recipeId, variantSize }: PromoOption) =>
  groups.some((g) => g.options.some((o) =>
    String(o.recipeId) === recipeId && (!o.variantSize || o.variantSize === variantSize)));

export function toActiveRules(docs: PromotionDoc[], day: string): PromoRule[] {
  return docs
    .filter((d) => d.active && isInDateRange(d, day) && (d.kind !== 'daily' || d.dailyPick?.date === day))
    .map((d) => ({
      promotionId: String(d._id),
      name: d.name,
      groups: d.kind === 'daily'
        ? [{ quantity: 1, options: [toOption(d.dailyPick!)] }]
        : d.groups.map((g) => ({ quantity: g.quantity, options: g.options.map(toOption) })),
      benefit: { type: d.benefit.type, value: d.benefit.value },
    }));
}

/** La candidata con menos unidades vendidas; en empate gana el orden de la lista. */
export function suggestCandidate(options: PromoOption[], sales: UsedUnits[]): PromoOption {
  const sold = (option: PromoOption) => sales
    .filter((s) => s.recipeId === String(option.recipeId)
      && (!option.variantSize || s.variantSize === option.variantSize))
    .reduce((acc, s) => acc + s.quantity, 0);
  return options.reduce((best, option) => (sold(option) < sold(best) ? option : best));
}

class InvalidInput extends Error {}

function check(condition: unknown, error: string): asserts condition {
  if (!condition) throw new InvalidInput(error);
}

const asObject = (value: unknown): Record<string, unknown> =>
  (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;

const isInteger = (value: unknown, min: number, max = Number.MAX_SAFE_INTEGER): value is number =>
  Number.isInteger(value) && (value as number) >= min && (value as number) <= max;

function parseDate(value: unknown, label: string): string | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  // La ida y vuelta por Date descarta días inexistentes como el 30 de febrero.
  const time = typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? Date.parse(value) : NaN;
  check(!Number.isNaN(time) && new Date(time).toISOString().startsWith(value as string), `La fecha ${label} no es válida`);
  return value as string;
}

function parseOption(value: unknown): PromoOption {
  const { recipeId, variantSize } = asObject(value);
  check(typeof recipeId === 'string' && recipeId.length === 24 && isValidObjectId(recipeId), 'Hay un producto no válido');
  check(variantSize === undefined || variantSize === null || typeof variantSize === 'string', 'Hay un tamaño no válido');
  return toOption({ recipeId, variantSize: variantSize || undefined });
}

function parseGroup(value: unknown): PromoGroup {
  const { quantity, options } = asObject(value);
  check(isInteger(quantity, 1, MAX_QUANTITY), `La cantidad de cada grupo debe ser un entero entre 1 y ${MAX_QUANTITY}`);
  check(Array.isArray(options) && options.length >= 1 && options.length <= MAX_OPTIONS,
    `Cada grupo debe tener entre 1 y ${MAX_OPTIONS} productos`);
  return { quantity, options: options.map(parseOption) };
}

function parseBenefit(value: unknown): PromoBenefit {
  const { type, value: amount } = asObject(value);
  if (type === 'percent') {
    check(typeof amount === 'number' && amount >= 1 && amount <= 100, 'El porcentaje debe estar entre 1 y 100');
    return { type, value: amount };
  }
  check(type === 'fixed_price', 'El tipo de beneficio no es válido');
  check(isInteger(amount, 1), 'El precio debe ser un número entero mayor que 0');
  return { type, value: amount };
}

/** Devuelve solo los campos editables: `dailyPick` nunca entra por aquí. */
export function validatePromotionInput(body: unknown):
  { ok: true; value: PromotionInput } | { ok: false; error: string } {
  const { name, kind, active, startDate, endDate, groups, benefit } = asObject(body);
  try {
    check(typeof name === 'string' && name.trim(), 'El nombre es obligatorio');
    check(kind === 'standard' || kind === 'daily', 'El tipo de promoción no es válido');
    check(active === undefined || typeof active === 'boolean', 'El estado activo no es válido');
    check(Array.isArray(groups) && groups.length >= 1, 'La promoción necesita al menos un grupo de productos');
    const value: PromotionInput = {
      name: name.trim(),
      kind,
      ...(active === undefined ? {} : { active }),
      startDate: parseDate(startDate, 'inicial'),
      endDate: parseDate(endDate, 'final'),
      groups: groups.map(parseGroup),
      benefit: parseBenefit(benefit),
    };
    check(!value.startDate || !value.endDate || value.endDate >= value.startDate,
      'La fecha final no puede ser anterior a la inicial');
    check(kind !== 'daily' || (value.groups.length === 1 && value.groups[0].quantity === 1),
      'La torta del día usa un solo grupo de cantidad 1');
    return { ok: true, value };
  } catch (error) {
    if (error instanceof InvalidInput) return { ok: false, error: error.message };
    throw error;
  }
}
