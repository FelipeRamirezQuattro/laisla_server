import mongoose, { Document, Schema } from 'mongoose';
import type { AppliedPromotion, UsedUnits } from '../utils/promotions/engine';
import { promoBenefitSchema, promoGroupSchema } from './Promotion';

export interface IOrderItem {
  productId: mongoose.Types.ObjectId;
  productName: string;
  quantity: number;
  unitPrice: number;
  productType?: 'product' | 'recipe';
  variantSize?: string;
  taxType?: 'NONE' | 'IVA_19' | 'CONSUMO_8';
  taxRate?: number;
  taxAmount?: number;
  complimentary?: boolean;
  originalUnitPrice?: number;
  originalTaxAmount?: number;
  complimentaryReason?: string;
  complimentaryBy?: mongoose.Types.ObjectId;
  discountAmount?: number;
}

export interface IExcludedPromotion {
  promotionId: string;
  name: string;
  by: mongoose.Types.ObjectId;
  at: Date;
}

export interface IOrderStatusHistory {
  status: 'pending' | 'in-progress' | 'ready' | 'delivered' | 'billed' | 'cancelled';
  at: Date;
  by?: mongoose.Types.ObjectId;
  notes?: string;
}

export interface IOrderPayment {
  method: 'cash' | 'card' | 'transfer' | 'nequi';
  amount: number;
}

export interface IOrder extends Document {
  tableId?: mongoose.Types.ObjectId;
  orderType: 'table' | 'walk-in';
  clientId?: mongoose.Types.ObjectId;
  items: IOrderItem[];
  status: 'pending' | 'in-progress' | 'ready' | 'delivered' | 'billed' | 'cancelled';
  promotions: AppliedPromotion[];
  excludedPromotions: IExcludedPromotion[];
  subtotal: number;
  total: number;
  paymentMethod?: 'cash' | 'card' | 'transfer' | 'nequi' | 'mixed';
  payments?: IOrderPayment[];
  notes?: string;
  createdBy: mongoose.Types.ObjectId;
  serviceDate: Date;
  deliveredAt?: Date;
  billedAt?: Date;
  closedAt?: Date;
  inventoryDeductedAt?: Date;
  cancelledAt?: Date;
  cancelReason?: string;
  cancelReasonDetail?: string;
  statusHistory: IOrderStatusHistory[];
  cashShiftId?: mongoose.Types.ObjectId;
  createdAt: Date;
}

const orderItemSchema = new Schema<IOrderItem>(
  {
    productId: { type: Schema.Types.ObjectId, ref: 'Product', required: true },
    productName: { type: String, required: true },
    quantity: { type: Number, required: true, min: 1 },
    unitPrice: { type: Number, required: true, min: 0 },
    productType: { type: String, enum: ['product', 'recipe'], default: 'product' },
    variantSize: { type: String, default: '' },
    taxType: { type: String, enum: ['NONE', 'IVA_19', 'CONSUMO_8'], default: 'NONE' },
    taxRate: { type: Number, default: 0 },
    taxAmount: { type: Number, default: 0 },
    complimentary: { type: Boolean, default: false },
    originalUnitPrice: { type: Number, min: 0 },
    originalTaxAmount: { type: Number, min: 0 },
    complimentaryReason: { type: String },
    complimentaryBy: { type: Schema.Types.ObjectId, ref: 'User' },
    discountAmount: { type: Number, default: 0, min: 0 },
  },
  { _id: false }
);

const usedUnitsSchema = new Schema<UsedUnits>(
  {
    recipeId: { type: String, required: true },
    variantSize: { type: String, default: '' }, // '' = sin tamaño
    quantity: { type: Number, required: true, min: 1 },
  },
  { _id: false }
);

// Copia completa de la promoción aplicada: el pedido la conserva aunque cambie o se borre.
const appliedPromotionSchema = new Schema<AppliedPromotion>(
  {
    promotionId: { type: String, required: true },
    name: { type: String, required: true },
    groups: { type: [promoGroupSchema], required: true },
    benefit: { type: promoBenefitSchema, required: true },
    times: { type: Number, required: true, min: 1 },
    amount: { type: Number, required: true, min: 0 },
    units: { type: [usedUnitsSchema], required: true },
  },
  { _id: false }
);

const excludedPromotionSchema = new Schema<IExcludedPromotion>(
  {
    promotionId: { type: String, required: true },
    name: { type: String, required: true },
    by: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    at: { type: Date, default: () => new Date() },
  },
  { _id: false }
);

const orderPaymentSchema = new Schema<IOrderPayment>(
  {
    method: { type: String, enum: ['cash', 'card', 'transfer', 'nequi'], required: true },
    amount: { type: Number, required: true, min: 0 },
  },
  { _id: false }
);

const statusHistorySchema =new Schema<IOrderStatusHistory>(
  {
    status: {
      type: String,
      enum: ['pending', 'in-progress', 'ready', 'delivered', 'billed', 'cancelled'],
      required: true,
    },
    at: { type: Date, default: () => new Date() },
    by: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    notes: { type: String, default: '' },
  },
  { _id: false }
);

const orderSchema = new Schema<IOrder>(
  {
    tableId: { type: Schema.Types.ObjectId, ref: 'Table', default: null },
    orderType: { type: String, enum: ['table', 'walk-in'], default: 'table' },
    clientId: { type: Schema.Types.ObjectId, ref: 'Client', default: null },
    items: [orderItemSchema],
    status: {
      type: String,
      enum: ['pending', 'in-progress', 'ready', 'delivered', 'billed', 'cancelled'],
      default: 'pending',
    },
    promotions: { type: [appliedPromotionSchema], default: [] },
    excludedPromotions: { type: [excludedPromotionSchema], default: [] },
    subtotal: { type: Number, default: 0 },
    total: { type: Number, default: 0 },
    paymentMethod: { type: String, enum: ['cash', 'card', 'transfer', 'nequi', 'mixed'], default: null },
    payments: { type: [orderPaymentSchema], default: [] },
    notes: { type: String, default: '' },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    serviceDate: { type: Date, default: () => new Date() },
    deliveredAt: { type: Date, default: null },
    billedAt: { type: Date, default: null },
    closedAt: { type: Date, default: null },
    inventoryDeductedAt: { type: Date, default: null },
    cancelledAt: { type: Date, default: null },
    cancelReason: { type: String, default: '' },
    cancelReasonDetail: { type: String, default: '' },
    statusHistory: [statusHistorySchema],
    cashShiftId: { type: Schema.Types.ObjectId, ref: 'CashShift', default: null },
  },
  { timestamps: true }
);

orderSchema.index({ cashShiftId: 1 });

export default mongoose.model<IOrder>('Order', orderSchema);
