import { describe, expect, it } from 'vitest';
import { LINE_REVENUE } from './lineRevenue';

describe('LINE_REVENUE', () => {
  it('is list revenue minus the line discount, treating a missing discount as 0', () => {
    expect(LINE_REVENUE).toEqual({
      $subtract: [
        { $multiply: ['$items.quantity', '$items.unitPrice'] },
        { $ifNull: ['$items.discountAmount', 0] },
      ],
    });
  });
});
