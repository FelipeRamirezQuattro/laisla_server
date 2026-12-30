import { Request, Response } from 'express';
import mongoose from 'mongoose';
import Order from '../models/Order';
import Table from '../models/Table';
import Client from '../models/Client';
import { AuthRequest } from '../types';
import { deductFromOrder } from '../costs/services/InventoryDeductionService';
import { evaluarAlertasDePedido } from '../inventario/services/StockAlertOrchestration';
import { localStartOfDay, localEndOfDay, parseLocalDateInput } from '../utils/timezone';
import FiscalConfig from '../fiscal/models/FiscalConfig';
import { createPendingFiscalDocument } from '../fiscal/services/FiscalDocumentService';
import { createKitchenJobIfNeeded, createReceiptJobIfNeeded } from '../printing/services/PrintJobService';
import CashShift from '../caja/models/CashShift';
import FiscalDocument from '../fiscal/models/FiscalDocument';
import { isAdminRole } from '../caja/services/CashShiftService';
import { resolveOrderShiftId } from '../caja/services/CashShiftService';
import { validatePayments, derivePaymentMethod, getOrderPayments } from '../utils/orderPayments';
import { normalizeOrderItems, type NormalizeItemsResult, type OrderItemInput } from '../utils/orderItems';
import { priceOrder } from '../services/orderPricing';
import type { EngineItem } from '../utils/promotions/engine';

function getPagination(query: Record<string, string | string[] | undefined>) {
  const page = parseInt(String(query.page || '1'), 10);
  const limit = parseInt(String(query.limit || '20'), 10);
  const skip = (page - 1) * limit;
  return { page, limit, skip };
}

const MAX_ITEM_QUANTITY = 500;

type PricedItem = OrderItemInput & EngineItem;

// Valida las líneas que envía el navegador antes de calcular precios con ellas.
function prepareItems(rawItems: unknown, userId: string): NormalizeItemsResult<PricedItem> {
  if (!Array.isArray(rawItems) || rawItems.some((item) => !item || typeof item !== 'object')) {
    return { ok: false, error: 'La lista de productos no es válida' };
  }
  const validQuantity = ({ quantity }: PricedItem) =>
    Number.isInteger(quantity) && quantity >= 1 && quantity <= MAX_ITEM_QUANTITY;
  if (!rawItems.every(validQuantity)) {
    return { ok: false, error: `La cantidad de cada producto debe ser un entero entre 1 y ${MAX_ITEM_QUANTITY}` };
  }
  const normalized = normalizeOrderItems(rawItems as PricedItem[], userId);
  if (normalized.ok && !normalized.items.every((i) => Number.isFinite(i.unitPrice) && i.unitPrice >= 0)) {
    return { ok: false, error: 'El precio de cada producto debe ser un número válido' };
  }
  return normalized;
}

const isIdList = (value: unknown): value is string[] | undefined =>
  value === undefined || (Array.isArray(value) && value.every((id) => typeof id === 'string'));

const INVALID_EXCLUDED = 'La lista de promociones quitadas no es válida';

const excludedIdsOf = (order?: { excludedPromotions?: Array<{ promotionId: string }> }) =>
  (order?.excludedPromotions ?? []).map((p) => p.promotionId);

function pushStatus(order: any, status: string, by?: string, notes = '') {
  const last = order.statusHistory?.[order.statusHistory.length - 1];
  if (last?.status === status) return;
  order.statusHistory.push({
    status,
    at: new Date(),
    by: by ? new mongoose.Types.ObjectId(by) : undefined,
    notes,
  });
}

function applyOrderDateFilter(filter: Record<string, unknown>, dateFrom?: string, dateTo?: string) {
  if (!dateFrom && !dateTo) return;
  const serviceDateFilter: Record<string, Date> = {};
  const createdAtFilter: Record<string, Date> = {};
  if (dateFrom) {
    serviceDateFilter.$gte = new Date(`${dateFrom}T00:00:00.000Z`);
    createdAtFilter.$gte = localStartOfDay(parseLocalDateInput(dateFrom));
  }
  if (dateTo) {
    serviceDateFilter.$lte = new Date(`${dateTo}T23:59:59.999Z`);
    createdAtFilter.$lte = localEndOfDay(parseLocalDateInput(dateTo));
  }
  filter.$or = [
    { serviceDate: serviceDateFilter },
    { serviceDate: { $exists: false }, createdAt: createdAtFilter },
  ];
}

export async function getOrders(req: Request, res: Response): Promise<void> {
  try {
    const { page, limit, skip } = getPagination(req.query as Record<string, string>);
    const { status, tableId, dateFrom, dateTo, cashShiftId, paymentMethod } = req.query as Record<string, string>;

    const filter: Record<string, unknown> = {};
    if (status === 'open') filter.status = { $nin: ['billed', 'cancelled'] };
    else if (status) filter.status = status;
    if (tableId) filter.tableId = tableId;
    if (cashShiftId === 'none') filter.cashShiftId = null;
    else if (cashShiftId) filter.cashShiftId = cashShiftId;
    if (paymentMethod) filter.paymentMethod = paymentMethod;
    applyOrderDateFilter(filter, dateFrom, dateTo);

    const [orders, total] = await Promise.all([
      Order.find(filter)
        .populate('tableId', 'name zone')
        .populate('clientId', 'name')
        .populate('cashShiftId', 'status openedAt closedAt')
        .skip(skip)
        .limit(limit)
        .sort({ createdAt: -1 }),
      Order.countDocuments(filter),
    ]);

    res.json({ orders, total, page, limit, totalPages: Math.ceil(total / limit) });
  } catch {
    res.status(500).json({ error: 'Error al obtener pedidos' });
  }
}

export async function getOrder(req: Request, res: Response): Promise<void> {
  try {
    const order = await Order.findById(req.params.id)
      .populate('tableId')
      .populate('clientId');
    if (!order) { res.status(404).json({ error: 'Pedido no encontrado' }); return; }
    res.json(order);
  } catch {
    res.status(500).json({ error: 'Error al obtener pedido' });
  }
}

export async function createOrder(req: AuthRequest, res: Response): Promise<void> {
  try {
    const { tableId, clientId, items: rawItems, notes, serviceDate, excludedPromotionIds } = req.body;
    const prepared = prepareItems(rawItems, req.user!.id);
    if (!prepared.ok) { res.status(400).json({ error: prepared.error }); return; }
    if (!isIdList(excludedPromotionIds)) { res.status(400).json({ error: INVALID_EXCLUDED }); return; }
    const price = await priceOrder({
      items: prepared.items, excludedIds: excludedPromotionIds ?? [], userId: req.user!.id,
    });
    const isWalkIn = !tableId || tableId === 'walk-in';

    const order = await Order.create({
      tableId: isWalkIn ? null : tableId,
      orderType: isWalkIn ? 'walk-in' : 'table',
      clientId: clientId || null,
      ...price,
      notes,
      createdBy: req.user!.id,
      serviceDate: serviceDate ? new Date(serviceDate) : new Date(),
      // Orders used to sit in 'pending' until a manual "Iniciar" click moved
      // them to 'in-progress' — that click is gone, so a new order starts
      // in-progress immediately.
      status: 'in-progress',
      statusHistory: [{ status: 'in-progress', at: new Date(), by: req.user!.id }],
    });

    if (!isWalkIn) {
      await Table.findByIdAndUpdate(tableId, { status: 'occupied', currentOrderId: order._id });
    }

    // Comanda de barra: best-effort, igual que el resto de efectos
    // secundarios de impresión — nunca bloquea ni revierte la creación.
    try {
      await createKitchenJobIfNeeded(order);
    } catch (err) {
      console.error(`Error creando la comanda para la orden ${order._id}:`, err);
    }

    res.status(201).json(order);
  } catch {
    res.status(500).json({ error: 'Error al crear pedido' });
  }
}

export async function updateOrder(req: AuthRequest, res: Response): Promise<void> {
  try {
    const { tableId, items, status, notes, serviceDate, excludedPromotionIds } = req.body;
    const order = await Order.findById(req.params.id);
    if (!order) { res.status(404).json({ error: 'Pedido no encontrado' }); return; }
    // Un pedido entregado todavía se puede editar; solo se bloquea al
    // facturarse (o cancelarse).
    if (['billed', 'cancelled'].includes(order.status)) {
      res.status(400).json({ error: 'No se puede editar un pedido facturado o cancelado' });
      return;
    }

    if (items || excludedPromotionIds !== undefined) {
      const prepared = items ? prepareItems(items, req.user!.id) : undefined;
      if (prepared && !prepared.ok) { res.status(400).json({ error: prepared.error }); return; }
      if (!isIdList(excludedPromotionIds)) { res.status(400).json({ error: INVALID_EXCLUDED }); return; }
      const previous = order.toObject() as any;
      const price = await priceOrder({
        items: prepared?.items ?? previous.items,
        excludedIds: excludedPromotionIds ?? excludedIdsOf(previous),
        userId: req.user!.id,
        previous,
      });
      order.set(price);
    }
    let justEnteredInProgress = false;
    if (status !== undefined && status !== order.status) {
      order.status = status;
      pushStatus(order, status);
      justEnteredInProgress = status === 'in-progress';
    }
    if (notes !== undefined) order.notes = notes;
    if (serviceDate !== undefined) order.serviceDate = new Date(serviceDate);

    if (tableId !== undefined && String(tableId || '') !== String(order.tableId || '')) {
      if (order.tableId) await Table.findByIdAndUpdate(order.tableId, { currentOrderId: null });
      const isWalkIn = !tableId || tableId === 'walk-in';
      if (!isWalkIn) await Table.findByIdAndUpdate(tableId, { status: 'occupied', currentOrderId: order._id });
      order.tableId = isWalkIn ? undefined : tableId;
      order.orderType = isWalkIn ? 'walk-in' : 'table';
    }

    await order.save();

    // Comanda de barra: best-effort, y solo hace algo si el switch está
    // activo y hay una impresora BARRA activa (ver PrintJobService).
    if (justEnteredInProgress) {
      try {
        await createKitchenJobIfNeeded(order);
      } catch (err) {
        console.error(`Error creando la comanda para la orden ${order._id}:`, err);
      }
    }

    res.json(order);
  } catch {
    res.status(500).json({ error: 'Error al actualizar pedido' });
  }
}

// Lo que se guardaría con estos productos, sin guardar: el carrito muestra esto antes de confirmar.
export async function previewPromotions(req: AuthRequest, res: Response): Promise<void> {
  try {
    const { orderId, items, excludedPromotionIds } = req.body;
    const prepared = prepareItems(items, req.user!.id);
    if (!prepared.ok) { res.status(400).json({ error: prepared.error }); return; }
    if (prepared.items.length === 0) { res.status(400).json({ error: 'Se requiere al menos un producto' }); return; }
    if (!isIdList(excludedPromotionIds)) { res.status(400).json({ error: INVALID_EXCLUDED }); return; }

    let previous: any;
    if (orderId) {
      if (!mongoose.isValidObjectId(orderId)) { res.status(400).json({ error: 'Pedido inválido' }); return; }
      previous = await Order.findById(orderId).lean();
      if (!previous) { res.status(404).json({ error: 'Pedido no encontrado' }); return; }
      if (['billed', 'cancelled'].includes(previous.status)) {
        res.status(400).json({ error: 'No se puede editar un pedido facturado o cancelado' });
        return;
      }
    }

    res.json(await priceOrder({
      items: prepared.items,
      excludedIds: excludedPromotionIds ?? excludedIdsOf(previous),
      userId: req.user!.id,
      previous,
    }));
  } catch {
    res.status(500).json({ error: 'Error al calcular las promociones' });
  }
}

export async function closeOrder(req: Request, res: Response): Promise<void> {
  try {
    const { paymentMethod, payments: rawPayments, clientId, amountReceived } = req.body;

    const order = await Order.findById(req.params.id);
    if (!order) { res.status(404).json({ error: 'Pedido no encontrado' }); return; }
    if (order.status === 'cancelled') { res.status(400).json({ error: 'No se puede facturar un pedido cancelado' }); return; }
    if (order.status !== 'delivered') { res.status(400).json({ error: 'El pedido debe estar entregado antes de facturar' }); return; }

    // `payments` (pago dividido) tiene prioridad; `paymentMethod` solo sigue
    // siendo válido como un único pago por el total (clientes antiguos).
    // Un pedido 100% cortesía (total 0) se factura sin pagos.
    const isFree = order.total === 0;
    let payments: ReturnType<typeof getOrderPayments> = [];
    if (!isFree) {
      const validation = validatePayments(
        rawPayments ?? [{ method: paymentMethod, amount: order.total }],
        order.total
      );
      if (!validation.ok) { res.status(400).json({ error: validation.error }); return; }
      payments = validation.payments;
    }

    // Non-blocking: billing never waits on or fails because of the shift
    // lookup — an order billed with no shift open just stays "sin turno".
    const openShift = await CashShift.findOne({ status: 'OPEN' }).select('_id');
    order.cashShiftId = resolveOrderShiftId(openShift) as any;

    order.status = 'billed';
    order.payments = payments;
    order.paymentMethod = derivePaymentMethod(payments) as any;
    order.billedAt = new Date();
    order.closedAt = order.billedAt;
    // Lets the close-order UI attach/change the client (e.g. "Cliente con
    // factura" vs "Consumidor final") at billing time, not just at order
    // creation — this is what createPendingFiscalDocument below reads to
    // decide DEE_POS vs INVOICE.
    if (clientId) order.clientId = clientId;
    pushStatus(order, 'billed', undefined, isFree ? 'Pedido de cortesía (sin cobro)' : `Pago: ${payments.map((pm) => `${pm.method} ${pm.amount}`).join(' + ')}`);
    await order.save();

    if (order.tableId) {
      await Table.findByIdAndUpdate(order.tableId, { status: 'available', currentOrderId: null });
    }

    if (!order.inventoryDeductedAt) {
      await deductFromOrder(order._id as any, order.items);
      order.inventoryDeductedAt = new Date();
      await order.save();
      // Alertas de stock bajo / consumo alto: best-effort, nunca bloquea ni revierte el cierre.
      evaluarAlertasDePedido(order._id as any).catch((err) =>
        console.error(`Error evaluando alertas de inventario para la orden ${order._id}:`, err)
      );
    }

    // Fiscal (DIAN) document creation is best-effort and must never block or
    // revert an already-closed order — actual emission happens later, out of
    // band, via FiscalEmissionWorker.
    let fiscalEnabled = false;
    try {
      const fiscalConfig = await FiscalConfig.findOne();
      fiscalEnabled = Boolean(fiscalConfig?.enabled);
      // Un pedido de total 0 no genera documento fiscal (ver docs/pendientes-dian.md).
      if (fiscalConfig?.enabled && !isFree) {
        const client = order.clientId ? await Client.findById(order.clientId) : null;
        await createPendingFiscalDocument(order, fiscalConfig, client);
      }
    } catch (err) {
      console.error(`Error creando documento fiscal para la orden ${order._id}:`, err);
    }

    // Ticket de caja: solo se imprime aquí cuando el módulo fiscal está
    // apagado. Si está encendido, el job RECEIPT se crea más tarde, cuando
    // el FiscalDocument llega a ACCEPTED/CONTINGENCY (ver
    // FiscalEmissionWorker y fiscalWebhookController). Igual que el bloque
    // fiscal: best-effort, nunca bloquea ni revierte el cierre.
    if (!fiscalEnabled || isFree) {
      try {
        await createReceiptJobIfNeeded(order, { amountReceived });
      } catch (err) {
        console.error(`Error creando el trabajo de impresión del ticket para la orden ${order._id}:`, err);
      }
    }

    res.json(order);
  } catch {
    res.status(500).json({ error: 'Error al cerrar pedido' });
  }
}

export async function deliverOrder(req: AuthRequest, res: Response): Promise<void> {
  try {
    const order = await Order.findById(req.params.id);
    if (!order) { res.status(404).json({ error: 'Pedido no encontrado' }); return; }
    if (['billed', 'cancelled'].includes(order.status)) {
      res.status(400).json({ error: 'El pedido no se puede marcar como entregado' });
      return;
    }

    order.status = 'delivered';
    order.deliveredAt = new Date();
    pushStatus(order, 'delivered', req.user!.id);
    await order.save();

    res.json(order);
  } catch {
    res.status(500).json({ error: 'Error al entregar pedido' });
  }
}

export async function cancelOrder(req: AuthRequest, res: Response): Promise<void> {
  try {
    const { reason, reasonDetail } = req.body as { reason?: string; reasonDetail?: string };
    if (!reason) { res.status(400).json({ error: 'La razón de eliminación es requerida' }); return; }

    const order = await Order.findById(req.params.id);
    if (!order) { res.status(404).json({ error: 'Pedido no encontrado' }); return; }
    if (order.status === 'billed') { res.status(400).json({ error: 'No se puede eliminar un pedido facturado' }); return; }

    order.status = 'cancelled';
    order.cancelledAt = new Date();
    order.closedAt = order.closedAt ?? order.cancelledAt;
    order.cancelReason = reason;
    order.cancelReasonDetail = reasonDetail ?? '';
    pushStatus(order, 'cancelled', req.user!.id, reasonDetail ? `${reason}: ${reasonDetail}` : reason);
    await order.save();

    if (order.tableId) {
      await Table.findByIdAndUpdate(order.tableId, { status: 'available', currentOrderId: null });
    }

    res.json(order);
  } catch {
    res.status(500).json({ error: 'Error al cancelar pedido' });
  }
}

export async function getOrderTimingStats(req: Request, res: Response): Promise<void> {
  try {
    const { dateFrom, dateTo } = req.query as Record<string, string>;
    const filter: Record<string, unknown> = {
      deliveredAt: { $ne: null },
    };
    applyOrderDateFilter(filter, dateFrom, dateTo);

    const orders = await Order.find(filter).lean();
    const delivered = orders.filter((order) => order.deliveredAt);
    const billed = orders.filter((order) => order.deliveredAt && order.billedAt);

    const deliveryMinutes = delivered.map((order) =>
      (new Date(order.deliveredAt as Date).getTime() - new Date(order.createdAt).getTime()) / 60000
    );
    const stayMinutes = billed.map((order) =>
      (new Date(order.billedAt as Date).getTime() - new Date(order.createdAt).getTime()) / 60000
    );

    const avg = (values: number[]) =>
      values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0;

    res.json({
      avgDeliveryMinutes: avg(deliveryMinutes),
      avgStayMinutes: avg(stayMinutes),
      deliveredCount: delivered.length,
      billedCount: billed.length,
      points: delivered.map((order) => ({
        orderId: order._id,
        createdAt: order.createdAt,
        deliveredAt: order.deliveredAt,
        billedAt: order.billedAt,
        deliveryMinutes: order.deliveredAt
          ? (new Date(order.deliveredAt).getTime() - new Date(order.createdAt).getTime()) / 60000
          : null,
        stayMinutes: order.billedAt
          ? (new Date(order.billedAt).getTime() - new Date(order.createdAt).getTime()) / 60000
          : null,
        total: order.total,
      })),
    });
  } catch {
    res.status(500).json({ error: 'Error al obtener métricas de pedidos' });
  }
}

// Admin cleanup: only orders without a shift or cancelled ones can be erased, and
// never one that already has an accepted fiscal document. Frees the table if the
// order was still holding it. Inventory already deducted is not restored.
export async function deleteOrders(req: AuthRequest, res: Response): Promise<void> {
  try {
    if (!isAdminRole(req.user?.role)) {
      res.status(403).json({ error: 'Solo un administrador puede eliminar pedidos' });
      return;
    }
    const ids: string[] = req.params.id ? [req.params.id] : Array.isArray(req.body?.ids) ? req.body.ids : [];
    if (ids.length === 0 || ids.length > 200 || ids.some((id) => !mongoose.isValidObjectId(id))) {
      res.status(400).json({ error: 'Selecciona entre 1 y 200 pedidos válidos' });
      return;
    }

    const orders = await Order.find({ _id: { $in: ids } }).select('_id status cashShiftId').lean();
    const accepted = await FiscalDocument.distinct('orderId', {
      orderId: { $in: ids },
      status: { $in: ['ACCEPTED', 'CONTINGENCY'] },
    });
    const acceptedSet = new Set(accepted.map(String));

    const deletable: string[] = [];
    const skipped: Array<{ id: string; reason: string }> = [];
    for (const id of ids) {
      const order = orders.find((o) => String(o._id) === id);
      if (!order) skipped.push({ id, reason: 'No encontrado' });
      else if (order.cashShiftId && order.status !== 'cancelled') skipped.push({ id, reason: 'Tiene turno y no está cancelado' });
      else if (acceptedSet.has(id)) skipped.push({ id, reason: 'Tiene documento fiscal aceptado' });
      else deletable.push(id);
    }

    if (deletable.length > 0) {
      await FiscalDocument.deleteMany({ orderId: { $in: deletable } });
      await Table.updateMany({ currentOrderId: { $in: deletable } }, { status: 'available', currentOrderId: null });
      await Order.deleteMany({ _id: { $in: deletable } });
      console.warn('[orders] Pedidos eliminados', { by: req.user?.id, count: deletable.length, ids: deletable });
    }

    if (req.params.id && skipped.length > 0) {
      res.status(409).json({ error: skipped[0].reason });
      return;
    }
    res.json({ deleted: deletable.length, skipped });
  } catch {
    res.status(500).json({ error: 'Error al eliminar pedidos' });
  }
}
