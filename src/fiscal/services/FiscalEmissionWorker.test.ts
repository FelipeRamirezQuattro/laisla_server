import { describe, expect, it, vi } from 'vitest';
import Order from '../../models/Order';
import FiscalConfig from '../models/FiscalConfig';
import FiscalDocument from '../models/FiscalDocument';
import { getProvider } from '../providers/getProvider';
import { processNextFiscalDocument } from './FiscalEmissionWorker';

vi.mock('../../models/Order', () => ({ default: { findById: vi.fn() } }));
vi.mock('../models/FiscalConfig', () => ({ default: { findOne: vi.fn() } }));
vi.mock('../models/FiscalDocument', () => ({ default: { findOneAndUpdate: vi.fn() } }));
vi.mock('../providers/getProvider', () => ({ getProvider: vi.fn() }));
vi.mock('../../printing/services/PrintJobService', () => ({ createReceiptJobForFiscalDocument: vi.fn() }));

describe('processNextFiscalDocument', () => {
  it('sends discounted lines to the provider with their net value', async () => {
    const emitPosDocument = vi.fn().mockResolvedValue({ success: false, status: 'REJECTED' });
    vi.mocked(getProvider).mockReturnValue({ emitPosDocument } as never);
    vi.mocked(FiscalDocument.findOneAndUpdate).mockResolvedValue({
      orderId: 'order-1', type: 'DEE_POS', prefix: 'POS', createdAt: new Date(),
      totalsSnapshot: { subtotal: 22000, taxSummary: [], total: 22000 },
      save: vi.fn(),
    } as never);
    vi.mocked(Order.findById).mockResolvedValue({
      _id: 'order-1', subtotal: 26000, total: 22000, paymentMethod: 'cash',
      items: [{ productName: 'Isla Morena', quantity: 2, unitPrice: 13000, discountAmount: 4000 }],
    } as never);
    vi.mocked(FiscalConfig.findOne).mockResolvedValue({ environment: 'HABILITACION', provider: 'mock' } as never);

    await processNextFiscalDocument();

    expect(emitPosDocument.mock.calls[0][0].items[0]).toMatchObject({ unitPrice: 11000, lineTotal: 22000 });
  });
});
