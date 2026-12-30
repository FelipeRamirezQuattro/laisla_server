import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Request, Response } from 'express';
import { createAdminReservation, getReservations } from './reservationController';

const {
  findTableById,
  findOrder,
  findReservation,
  createReservation,
  findReservationById,
  findReservations,
  countReservations,
} = vi.hoisted(() => ({
  findReservations: vi.fn(),
  countReservations: vi.fn(),
  findTableById: vi.fn(),
  findOrder: vi.fn(),
  findReservation: vi.fn(),
  createReservation: vi.fn(),
  findReservationById: vi.fn(),
}));

vi.mock('../models/Table', () => ({
  default: { findById: findTableById },
}));

vi.mock('../models/Order', () => ({
  default: { findOne: findOrder },
}));

vi.mock('../models/Reservation', () => ({
  default: {
    findOne: findReservation,
    create: createReservation,
    findById: findReservationById,
    find: findReservations,
    countDocuments: countReservations,
  },
}));

vi.mock('../services/emailService', () => ({
  sendReservationReceivedEmail: vi.fn(),
  sendReservationConfirmedEmail: vi.fn(),
}));

function leanResult(value: unknown) {
  return { lean: vi.fn().mockResolvedValue(value) };
}

function responseMock() {
  const response = {
    status: vi.fn(),
    json: vi.fn(),
  };
  response.status.mockReturnValue(response);
  return response as unknown as Response;
}

describe('createAdminReservation', () => {
  beforeEach(() => {
    findTableById.mockReset();
    findOrder.mockReset();
    findReservation.mockReset();
    createReservation.mockReset();
    findReservationById.mockReset();
  });

  it('checks table conflicts only in the requested time slot', async () => {
    findTableById.mockReturnValue(leanResult({ _id: 'table-1' }));
    findOrder.mockReturnValue(leanResult(null));
    findReservation.mockImplementation((query: Record<string, unknown>) => (
      'tableId' in query ? leanResult(null) : Promise.resolve(null)
    ));
    createReservation.mockResolvedValue({ _id: 'reservation-1' });
    findReservationById.mockReturnValue({
      populate: vi.fn().mockResolvedValue({ _id: 'reservation-1' }),
    });
    const response = responseMock();

    await createAdminReservation({
      body: {
        tableId: 'table-1',
        clientName: 'QA Reserva',
        date: '2026-09-29',
        timeSlot: '19:00',
        partySize: 2,
      },
    } as Request, response);

    expect(findReservation).toHaveBeenCalledWith(expect.objectContaining({
      tableId: 'table-1',
      timeSlot: '19:00',
    }));
    expect(response.status).toHaveBeenCalledWith(201);
  });

  it('busca el pedido abierto por la fecha tal como se guarda (medianoche UTC)', async () => {
    findTableById.mockReturnValue(leanResult({ _id: 'table-1' }));
    findOrder.mockReturnValue(leanResult({ _id: 'order-1' }));
    findReservation.mockReturnValue(leanResult(null));
    const response = responseMock();

    await createAdminReservation({
      body: { tableId: 'table-1', clientName: 'QA', date: '2026-09-29' },
    } as Request, response);

    const range = findOrder.mock.calls[0][0].$or[0].serviceDate;
    expect(range.$gte).toEqual(new Date('2026-09-29'));
    expect(response.status).toHaveBeenCalledWith(409);
  });

  it('detecta una reserva web del mismo día y franja', async () => {
    findTableById.mockReturnValue(leanResult({ _id: 'table-1' }));
    findOrder.mockReturnValue(leanResult(null));
    findReservation.mockReturnValue(leanResult({ _id: 'web' }));
    const response = responseMock();

    await createAdminReservation({
      body: { tableId: 'table-1', clientName: 'QA', date: '2026-09-29' },
    } as Request, response);

    expect(findReservation.mock.calls[0][0].date.$gte).toEqual(new Date('2026-09-29T00:00:00.000Z'));
    expect(response.status).toHaveBeenCalledWith(409);
  });
});

describe('getReservations', () => {
  it('filtra por día incluyendo las reservas web', async () => {
    const chain: any = {};
    for (const method of ['populate', 'skip', 'limit']) chain[method] = () => chain;
    chain.sort = () => Promise.resolve([]);
    findReservations.mockReturnValue(chain);
    countReservations.mockResolvedValue(0);

    await getReservations({ query: { dateFrom: '2026-09-29', dateTo: '2026-09-29' } } as unknown as Request, responseMock());

    expect(findReservations.mock.calls[0][0].date).toEqual({
      $gte: new Date('2026-09-29T00:00:00.000Z'),
      $lte: new Date('2026-09-29T23:59:59.999Z'),
    });
  });
});
