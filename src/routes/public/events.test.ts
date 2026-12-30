import express from 'express';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import Event from '../../models/Event';
import events from './events';

vi.mock('../../models/Event', () => ({ default: { find: vi.fn() } }));

const app = express();
app.use('/public/events', events);

// El admin guarda la fecha elegida (YYYY-MM-DD) como medianoche UTC.
async function minDateAt(now: string): Promise<Date> {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(now));
  vi.mocked(Event.find).mockReturnValue({ sort: () => Promise.resolve([]) } as never);
  await request(app).get('/public/events');
  return (vi.mocked(Event.find).mock.lastCall![0] as { date: { $gte: Date } }).date.$gte;
}

describe('eventos públicos', () => {
  afterEach(() => vi.useRealTimers());

  it.each([
    ['en la mañana', '2026-12-30T10:00:00-05:00'],
    ['en la noche, cuando en UTC ya es mañana', '2026-12-30T23:30:00-05:00'],
  ])('incluye los eventos de hoy %s y excluye los de ayer', async (_caso, now) => {
    const min = await minDateAt(now);
    expect(new Date('2026-12-30').getTime()).toBeGreaterThanOrEqual(min.getTime());
    expect(new Date('2026-12-29').getTime()).toBeLessThan(min.getTime());
  });
});
