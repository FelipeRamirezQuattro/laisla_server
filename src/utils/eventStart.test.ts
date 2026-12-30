import express from 'express';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { bookEventSpot, registerDinnerGuest } from '../controllers/dinnerGuestController';
import DinnerGuest from '../models/DinnerGuest';
import Event from '../models/Event';
import EventBooking from '../models/EventBooking';
import { bookingClosed } from './eventStart';

vi.mock('../models/Event', () => ({ default: { findById: vi.fn(), findByIdAndUpdate: vi.fn() } }));
vi.mock('../models/EventBooking', () => ({ default: { create: vi.fn() } }));
vi.mock('../models/DinnerGuest', () => ({ default: { create: vi.fn() } }));

const event = {
  date: new Date('2026-12-30T00:00:00.000Z'), time: '14:00',
  isPublished: true, maxCapacity: 20, currentRegistrations: 0,
};

const app = express();
app.use(express.json());
app.post('/book/:id', bookEventSpot);
app.post('/dinner', registerDinnerGuest);

function at(now: string) {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(now));
  vi.mocked(Event.findById).mockResolvedValue(event as never);
}

describe('cierre de reservas a la hora de inicio (Colombia)', () => {
  afterEach(() => { vi.useRealTimers(); vi.clearAllMocks(); });

  it('abre hasta un minuto antes y cierra a la hora en punto', () => {
    expect(bookingClosed(event, new Date('2026-12-30T13:59:00-05:00'))).toBe(false);
    expect(bookingClosed(event, new Date('2026-12-30T14:00:00-05:00'))).toBe(true);
  });

  it('sin una hora legible, cierra al terminar el día', () => {
    const vague = { ...event, time: 'por confirmar' };
    expect(bookingClosed(vague, new Date('2026-12-30T23:00:00-05:00'))).toBe(false);
    expect(bookingClosed(vague, new Date('2026-12-31T00:00:00-05:00'))).toBe(true);
  });

  it('acepta una reserva antes de empezar', async () => {
    at('2026-12-30T10:00:00-05:00');
    vi.mocked(EventBooking.create).mockResolvedValue({} as never);
    expect((await request(app).post('/book/1').send({ tickets: 1 })).status).toBe(201);
  });

  it.each(['/book/1', '/dinner'])('rechaza %s cuando el evento ya empezó', async (url) => {
    at('2026-12-30T14:05:00-05:00');
    const response = await request(app).post(url).send({ eventId: '1', tickets: 1 });
    expect(response.status).toBe(400);
    expect(response.body.error).toMatch(/cerr/i);
    expect(EventBooking.create).not.toHaveBeenCalled();
    expect(DinnerGuest.create).not.toHaveBeenCalled();
  });
});
