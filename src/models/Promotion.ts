import mongoose, { Document, Schema } from 'mongoose';
import type { PromoBenefit, PromoGroup, PromoOption } from '../utils/promotions/engine';
import type { DailyPick, PromotionInput } from '../utils/promotions/rules';

export interface IPromotion extends Document, PromotionInput {
  active: boolean;
  dailyPick?: DailyPick;
  createdAt: Date;
  updatedAt: Date;
}

const optionSchema = new Schema<PromoOption>(
  { recipeId: { type: String, required: true }, variantSize: { type: String } },
  { _id: false }
);

export const promoGroupSchema = new Schema<PromoGroup>(
  { quantity: { type: Number, required: true, min: 1 }, options: { type: [optionSchema], required: true } },
  { _id: false }
);

export const promoBenefitSchema = new Schema<PromoBenefit>(
  {
    type: { type: String, enum: ['fixed_price', 'percent'], required: true },
    value: { type: Number, required: true, min: 1 },
  },
  { _id: false }
);

const dailyPickSchema = new Schema<DailyPick>(
  { date: { type: String, required: true }, recipeId: { type: String, required: true }, variantSize: { type: String } },
  { _id: false }
);

const promotionSchema = new Schema<IPromotion>(
  {
    name: { type: String, required: true, trim: true },
    kind: { type: String, enum: ['standard', 'daily'], required: true },
    active: { type: Boolean, default: false },
    startDate: { type: String },
    endDate: { type: String },
    groups: { type: [promoGroupSchema], required: true },
    benefit: { type: promoBenefitSchema, required: true },
    dailyPick: { type: dailyPickSchema, default: undefined },
  },
  { timestamps: true }
);

export default mongoose.model<IPromotion>('Promotion', promotionSchema);
