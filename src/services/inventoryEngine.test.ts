import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  applyTransactionsToInventory,
  findDuplicateDocument,
  makeInventoryKey,
  normalizeDocNo,
} from './inventoryEngine.ts';
import type { DocumentRecord, InventoryRecord, TransactionRecord } from '../types.ts';

function makeTx(overrides: Partial<TransactionRecord>): TransactionRecord {
  return {
    transactionId: 'TX-TEST-1',
    idempotencyKey: 'IDEMP-TEST-1',
    type: 'IN',
    internalSku: 'SP-BOSCH-001',
    qty: 5,
    unit: 'PCS',
    fromLocationId: 'SUPPLIER',
    toLocationId: 'A-01-01-B01',
    serialOrLotNo: '',
    referenceId: 'DOC-1',
    reason: 'test',
    performedBy: 'test@local',
    confirmedBy: 'test@local',
    timestamp: '2026-12-27T00:00:00.000Z',
    ...overrides,
  };
}

describe('inventoryEngine', () => {
  it('normalizes inventory keys consistently', () => {
    assert.equal(
      makeInventoryKey(' sp-bosch-001 ', 'a-01-01-b01', ''),
      'SP-BOSCH-001::A-01-01-B01::NONE'
    );
    assert.equal(
      makeInventoryKey('sp-bosch-001', 'a-01-01-b01', 'lot-1'),
      'SP-BOSCH-001::A-01-01-B01::LOT-1'
    );
  });

  it('normalizes document numbers by stripping symbols', () => {
    assert.equal(normalizeDocNo('inv-2026/001 a'), 'INV2026001A');
  });

  it('detects duplicate documents by file hash and normalized doc number', () => {
    const docs: DocumentRecord[] = [
      {
        documentId: 'DOC-001',
        documentType: 'Tax Invoice',
        supplierId: 'SUP-001',
        supplierName: 'Bosch',
        documentNo: 'IV-2026/001',
        documentDate: '2026-12-01',
        deliveryNo: '',
        customerShipTo: '',
        poNumber: '',
        currency: 'THB',
        subtotal: 100,
        discount: 0,
        vat: 7,
        total: 107,
        driveFileId: 'f1',
        driveUrl: '',
        fileName: 'a.pdf',
        fileMimeType: 'application/pdf',
        fileHash: 'hash-abc',
        status: 'Posted',
        uploadedBy: 'u@local',
        uploadedAt: '',
        postedAt: '',
        aiOverallConfidence: 0.9,
        aiQualityWarnings: '[]',
        aiFieldsTotal: 5,
        aiFieldsUnchanged: 5,
      },
    ];

    assert.equal(findDuplicateDocument(docs, { fileHash: 'hash-abc' }).isDuplicate, true);
    assert.equal(
      findDuplicateDocument(docs, {
        supplierId: 'SUP-001',
        documentType: 'Tax Invoice',
        documentNo: 'iv2026001',
      }).isDuplicate,
      true
    );
    assert.equal(
      findDuplicateDocument(docs, {
        supplierId: 'SUP-001',
        documentType: 'Tax Invoice',
        documentNo: 'IV-9999',
      }).isDuplicate,
      false
    );
  });

  it('applies IN, RESERVE, RELEASE, MOVE, and OUT transactions accurately', () => {
    let inv: InventoryRecord[] = [];
    inv = applyTransactionsToInventory(inv, [makeTx({ type: 'IN', qty: 10 })]);
    assert.equal(inv[0].onHandQty, 10);
    assert.equal(inv[0].reservedQty, 0);

    inv = applyTransactionsToInventory(inv, [
      makeTx({ type: 'RESERVE', fromLocationId: 'A-01-01-B01', qty: 4 }),
    ]);
    assert.equal(inv[0].reservedQty, 4);

    inv = applyTransactionsToInventory(inv, [
      makeTx({
        type: 'MOVE',
        fromLocationId: 'A-01-01-B01',
        toLocationId: 'B-01-01-B01',
        qty: 3,
      }),
    ]);
    const locA = inv.find((r) => r.locationId === 'A-01-01-B01')!;
    const locB = inv.find((r) => r.locationId === 'B-01-01-B01')!;
    assert.equal(locA.onHandQty, 7);
    assert.equal(locB.onHandQty, 3);

    inv = applyTransactionsToInventory(inv, [
      makeTx({ type: 'RELEASE', fromLocationId: 'A-01-01-B01', qty: 2 }),
    ]);
    const locAAfter = inv.find((r) => r.locationId === 'A-01-01-B01')!;
    assert.equal(locAAfter.reservedQty, 2);

    inv = applyTransactionsToInventory(inv, [
      makeTx({ type: 'OUT', fromLocationId: 'A-01-01-B01', qty: 5 }),
    ]);
    assert.equal(inv.find((r) => r.locationId === 'A-01-01-B01')!.onHandQty, 2);
  });

  it('prevents OUT / MOVE / RESERVE when exceeding available stock', () => {
    const inv: InventoryRecord[] = [
      {
        inventoryKey: 'SP-BOSCH-001::A-01-01-B01::NONE',
        internalSku: 'SP-BOSCH-001',
        locationId: 'A-01-01-B01',
        serialOrLotNo: '',
        onHandQty: 5,
        reservedQty: 3,
        updatedAt: '',
      },
    ];
    assert.throws(
      () => applyTransactionsToInventory(inv, [makeTx({ type: 'OUT', fromLocationId: 'A-01-01-B01', qty: 3 })]),
      /Insufficient available stock/
    );
    assert.throws(
      () => applyTransactionsToInventory(inv, [makeTx({ type: 'RESERVE', fromLocationId: 'A-01-01-B01', qty: 3 })]),
      /Cannot reserve/
    );
  });
});
