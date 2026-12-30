import { describe, expect, it } from 'vitest';
import { clientToMapperCustomer, orderToMapperOrder } from './FiscalDocumentService';
import { buildFiscalPayload } from './FiscalPayloadMapper';

describe('clientToMapperCustomer', () => {
  it('returns null when there is no client', () => {
    expect(clientToMapperCustomer(null)).toBeNull();
  });

  it('maps a client with fiscal data through', () => {
    const client = {
      name: 'Café SAS',
      email: 'facturas@cafesas.com',
      fiscal: { docType: 'NIT', docNumber: '900123456', dv: '7', businessName: 'Café SAS', personType: 'JURIDICA' as const },
    };
    expect(clientToMapperCustomer(client)).toEqual({
      personType: 'JURIDICA',
      fiscal: { docType: 'NIT', docNumber: '900123456', dv: '7', businessName: 'Café SAS', fiscalEmail: undefined },
      name: 'Café SAS',
      email: 'facturas@cafesas.com',
    });
  });

  it('maps a client without fiscal data (treated as consumidor final upstream)', () => {
    const client = { name: 'Juan Walk-in', email: '' };
    expect(clientToMapperCustomer(client)).toEqual({
      personType: 'NATURAL',
      fiscal: undefined,
      name: 'Juan Walk-in',
      email: '',
    });
  });
});

describe('orderToMapperOrder', () => {
  it('maps an order-like document into the mapper shape', () => {
    const order = {
      _id: { toString: () => 'order-1' },
      subtotal: 1000,
      total: 1190,
      paymentMethod: 'cash' as const,
      items: [
        { productName: 'Café', quantity: 1, unitPrice: 1000, taxType: 'IVA_19' as const, taxRate: 0.19, taxAmount: 190 },
      ],
    };
    expect(orderToMapperOrder(order)).toEqual({
      _id: 'order-1',
      subtotal: 1000,
      total: 1190,
      paymentMethod: 'cash',
      items: [{ productName: 'Café', quantity: 1, unitPrice: 1000, taxType: 'IVA_19', taxRate: 0.19, taxAmount: 190 }],
    });
  });
});

describe('orderToMapperOrder — discounted lines', () => {
  const order = {
    _id: { toString: () => 'order-2' },
    subtotal: 26000,
    total: 22000,
    paymentMethod: 'cash' as const,
    items: [
      {
        productName: 'Isla Morena', quantity: 2, unitPrice: 13000, discountAmount: 4000,
        taxType: 'IVA_19' as const, taxRate: 0.19, taxAmount: 1756,
      },
    ],
  };

  it('sends the net unit price', () => {
    expect(orderToMapperOrder(order).items[0].unitPrice).toBe(11000);
  });

  it('keeps the fiscal subtotal plus taxes equal to the discounted total', () => {
    const payload = buildFiscalPayload({
      order: orderToMapperOrder(order),
      config: {
        environment: 'HABILITACION',
        issuer: { ivaResponsible: true, consumptionTaxResponsible: false },
      } as Parameters<typeof buildFiscalPayload>[0]['config'],
    });
    const taxes = payload.taxSummary.reduce((sum, group) => sum + group.taxAmount, 0);
    expect(payload.subtotal + taxes).toBe(22000);
  });
});
