import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ServiceError, validateTransactionInput } from './inventoryService.ts';

describe('inventoryService.validateTransactionInput', () => {
  it('accepts valid IN and MOVE requests and normalizes casing', () => {
    const inTx = validateTransactionInput(
      {
        idempotencyKey: 'idemp-1001',
        type: 'in',
        internalSku: ' sp-bosch-001 ',
        qty: 5,
        unit: 'pcs',
        toLocationId: 'a-01-01-b01',
      },
      'operator@local'
    );
    assert.equal(inTx.type, 'IN');
    assert.equal(inTx.internalSku, 'SP-BOSCH-001');
    assert.equal(inTx.toLocationId, 'A-01-01-B01');
    assert.equal(inTx.performedBy, 'operator@local');

    const moveTx = validateTransactionInput(
      {
        idempotencyKey: 'idemp-1002',
        type: 'MOVE',
        internalSku: 'SP-BOSCH-001',
        qty: 2,
        fromLocationId: 'A-01-01-B01',
        toLocationId: 'B-01-01-B01',
      },
      'operator@local'
    );
    assert.equal(moveTx.fromLocationId, 'A-01-01-B01');
    assert.equal(moveTx.toLocationId, 'B-01-01-B01');
  });

  it('rejects invalid types, negative OUT qty, missing locations, and identical MOVE bins', () => {
    assert.throws(
      () =>
        validateTransactionInput(
          { idempotencyKey: 'idemp-1', type: 'INVALID', internalSku: 'A', qty: 1 },
          'u@local'
        ),
      (err: unknown) => err instanceof ServiceError && err.status === 400
    );
    assert.throws(
      () =>
        validateTransactionInput(
          { idempotencyKey: 'idemp-2', type: 'OUT', internalSku: 'A', qty: -2, fromLocationId: 'A1' },
          'u@local'
        ),
      /must be positive/
    );
    assert.throws(
      () =>
        validateTransactionInput(
          {
            idempotencyKey: 'idemp-3',
            type: 'MOVE',
            internalSku: 'A',
            qty: 1,
            fromLocationId: 'A-01',
            toLocationId: 'A-01',
          },
          'u@local'
        ),
      /must differ/
    );
    assert.throws(
      () =>
        validateTransactionInput(
          { idempotencyKey: 'idemp-4', type: 'IN', internalSku: 'A', qty: 1 },
          'u@local'
        ),
      /toLocationId is required/
    );
  });
});
