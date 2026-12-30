// Ingreso neto de una línea ya desenrollada ($unwind): precio de lista menos el descuento de
// promociones. Los pedidos viejos no traen discountAmount.
export const LINE_REVENUE = {
  $subtract: [
    { $multiply: ['$items.quantity', '$items.unitPrice'] },
    { $ifNull: ['$items.discountAmount', 0] },
  ],
};
