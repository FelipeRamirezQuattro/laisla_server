import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Request, Response } from 'express';
import { createTable, deleteTableZone, getTables, reorderTables } from './tableController';

const {
  countTables,
  findTables,
  findOrders,
  findReservations,
  findZoneById,
  findZoneByIdAndDelete,
  bulkWriteTables,
  createTableDoc,
  findLastTable,
} = vi.hoisted(() => ({
  bulkWriteTables: vi.fn(),
  createTableDoc: vi.fn(),
  findLastTable: vi.fn(),
  countTables: vi.fn(),
  findTables: vi.fn(),
  findOrders: vi.fn(),
  findReservations: vi.fn(),
  findZoneById: vi.fn(),
  findZoneByIdAndDelete: vi.fn(),
}));

vi.mock('../models/Table', () => ({
  default: {
    countDocuments: countTables,
    find: findTables,
    bulkWrite: bulkWriteTables,
    create: createTableDoc,
    findOne: findLastTable,
  },
}));

vi.mock('../models/Order', () => ({
  default: { find: findOrders, updateMany: vi.fn() },
}));

vi.mock('../models/Reservation', () => ({
  default: { find: findReservations },
}));

vi.mock('../models/TableZone', () => ({
  DEFAULT_TABLE_ZONES: [],
  default: {
    findById: findZoneById,
    findByIdAndDelete: findZoneByIdAndDelete,
  },
}));

function responseMock() {
  const response = {
    status: vi.fn(),
    json: vi.fn(),
  };
  response.status.mockReturnValue(response);
  return response as unknown as Response;
}

describe('deleteTableZone', () => {
  beforeEach(() => {
    countTables.mockReset();
    findZoneById.mockReset();
    findZoneByIdAndDelete.mockReset();
  });

  it('deletes an empty table zone', async () => {
    countTables.mockResolvedValue(0);
    findZoneById.mockResolvedValue({ _id: 'zone-1', value: 'zone-value', label: 'QA vacía' });
    findZoneByIdAndDelete.mockResolvedValue({ _id: 'zone-1', label: 'QA vacía' });
    const response = responseMock();

    await deleteTableZone({ params: { id: 'zone-1' } } as unknown as Request, response);

    expect(countTables).toHaveBeenCalledWith({ zone: 'zone-value' });
    expect(findZoneByIdAndDelete).toHaveBeenCalledWith('zone-1');
    expect(response.json).toHaveBeenCalledWith({ message: 'Zona eliminada' });
  });
});

describe('getTables', () => {
  it('checks reservations for the selected date and time', async () => {
    const tableQuery = {
      sort: vi.fn(),
      collation: vi.fn(),
      lean: vi.fn().mockResolvedValue([]),
    };
    tableQuery.sort.mockReturnValue(tableQuery);
    tableQuery.collation.mockReturnValue(tableQuery);
    const emptyRelatedQuery = {
      select: vi.fn(),
      lean: vi.fn().mockResolvedValue([]),
    };
    emptyRelatedQuery.select.mockReturnValue(emptyRelatedQuery);
    findTables.mockReturnValue(tableQuery);
    findOrders.mockReturnValue(emptyRelatedQuery);
    findReservations.mockReturnValue(emptyRelatedQuery);
    const response = responseMock();

    await getTables({
      query: { date: '2026-09-29', timeSlot: '19:00' },
    } as unknown as Request, response);

    expect(findReservations).toHaveBeenCalledWith(expect.objectContaining({
      timeSlot: '19:00',
    }));
    expect(response.json).toHaveBeenCalledWith([]);
  });
});

describe('orden de las mesas', () => {
  const a = '69bcc02b642b203b179ce936';
  const b = '69bcc02b642b203b179ce937';

  it('guarda la posición de cada mesa según la lista recibida', async () => {
    bulkWriteTables.mockResolvedValue({});
    await reorderTables({ body: { ids: [b, a] } } as unknown as Request, responseMock());
    expect(bulkWriteTables).toHaveBeenCalledWith([
      { updateOne: { filter: { _id: b }, update: { orden: 0 } } },
      { updateOne: { filter: { _id: a }, update: { orden: 1 } } },
    ]);
  });

  it('rechaza una lista inválida sin escribir', async () => {
    bulkWriteTables.mockReset();
    const response = responseMock();
    await reorderTables({ body: { ids: ['x'] } } as unknown as Request, response);
    expect(response.status).toHaveBeenCalledWith(422);
    expect(bulkWriteTables).not.toHaveBeenCalled();
  });

  it('una mesa nueva queda al final', async () => {
    findLastTable.mockReturnValue({ sort: () => ({ lean: () => Promise.resolve({ orden: 4 }) }) });
    createTableDoc.mockResolvedValue({});
    await createTable({ body: { name: 'Mesa 9' } } as unknown as Request, responseMock());
    expect(createTableDoc).toHaveBeenCalledWith({ name: 'Mesa 9', orden: 5 });
  });
});

describe('reservas web en las mesas', () => {
  it('busca la reserva en el día elegido, no en el anterior', async () => {
    const tableQuery: any = { lean: vi.fn().mockResolvedValue([]) };
    tableQuery.sort = () => tableQuery;
    tableQuery.collation = () => tableQuery;
    const related: any = { lean: vi.fn().mockResolvedValue([]) };
    related.select = () => related;
    findTables.mockReturnValue(tableQuery);
    findOrders.mockReturnValue(related);
    findReservations.mockReset();
    findReservations.mockReturnValue(related);

    await getTables({ query: { date: '2026-12-29' } } as unknown as Request, responseMock());

    expect(findReservations.mock.calls[0][0].date).toEqual({
      $gte: new Date('2026-12-29T00:00:00.000Z'),
      $lte: new Date('2026-12-29T23:59:59.999Z'),
    });
  });
});
