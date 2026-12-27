import type { TransactionType } from '../../src/types.ts';
import type { DbPool } from '../db/client.ts';
import { makeInventoryKey } from '../../src/services/inventoryEngine.ts';

const VALID_TX_TYPES = new Set<TransactionType>([
  'IN',
  'OUT',
  'MOVE',
  'ADJUST',
  'RESERVE',
  'RELEASE',
  'RETURN_VENDOR',
  'RETURN_CUSTOMER',
  'REVERSAL',
]);

export class ServiceError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = 'ServiceError';
    this.status = status;
  }
}

export interface CreateTransactionInput {
  idempotencyKey: string;
  type: TransactionType;
  internalSku: string;
  qty: number;
  unit?: string;
  fromLocationId?: string;
  toLocationId?: string;
  serialOrLotNo?: string;
  referenceId?: string;
  reason?: string;
  performedBy: string;
  confirmedBy?: string;
}

export function validateTransactionInput(body: unknown, actorEmail: string): CreateTransactionInput {
  if (!body || typeof body !== 'object') {
    throw new ServiceError(400, 'Request body must be a JSON object.');
  }
  const b = body as Record<string, unknown>;
  const idempotencyKey = String(b.idempotencyKey || '').trim();
  const type = String(b.type || '').trim().toUpperCase() as TransactionType;
  const internalSku = String(b.internalSku || '').trim().toUpperCase();
  const qty = Number(b.qty);
  const fromLocationId = String(b.fromLocationId || '').trim().toUpperCase();
  const toLocationId = String(b.toLocationId || '').trim().toUpperCase();
  const serialOrLotNo = String(b.serialOrLotNo || '').trim();

  if (!idempotencyKey || idempotencyKey.length < 4) {
    throw new ServiceError(400, 'idempotencyKey is required (min 4 characters).');
  }
  if (!VALID_TX_TYPES.has(type)) {
    throw new ServiceError(400, `Invalid transaction type "${type}".`);
  }
  if (!internalSku) {
    throw new ServiceError(400, 'internalSku is required.');
  }
  if (!Number.isFinite(qty) || qty === 0) {
    throw new ServiceError(400, 'qty must be a non-zero finite number.');
  }
  if (type !== 'ADJUST' && type !== 'REVERSAL' && qty < 0) {
    throw new ServiceError(400, `qty must be positive for transaction type "${type}".`);
  }
  if ((type === 'IN' || type === 'RETURN_CUSTOMER') && !toLocationId) {
    throw new ServiceError(400, `toLocationId is required for "${type}".`);
  }
  if ((type === 'OUT' || type === 'RETURN_VENDOR') && !fromLocationId) {
    throw new ServiceError(400, `fromLocationId is required for "${type}".`);
  }
  if (type === 'MOVE' && (!fromLocationId || !toLocationId)) {
    throw new ServiceError(400, 'Both fromLocationId and toLocationId are required for "MOVE".');
  }
  if (type === 'MOVE' && fromLocationId === toLocationId) {
    throw new ServiceError(400, 'fromLocationId and toLocationId must differ for "MOVE".');
  }

  return {
    idempotencyKey,
    type,
    internalSku,
    qty,
    unit: String(b.unit || 'PCS').trim().toUpperCase(),
    fromLocationId,
    toLocationId,
    serialOrLotNo,
    referenceId: String(b.referenceId || '').trim(),
    reason: String(b.reason || '').trim(),
    performedBy: actorEmail,
    confirmedBy: String(b.confirmedBy || actorEmail).trim(),
  };
}

/**
 * Executes a single inventory transaction atomically inside PostgreSQL using
 * row-level locking (`FOR UPDATE`) and UNIQUE(idempotency_key).
 */
export async function executeInventoryTransaction(
  pool: DbPool,
  input: CreateTransactionInput
): Promise<{ transactionId: string; duplicate: boolean }> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // Idempotency guard: if already posted, return existing transactionId safely
    const existing = await client.query<{ transaction_id: string }>(
      'SELECT transaction_id FROM transactions WHERE idempotency_key = $1',
      [input.idempotencyKey]
    );
    if (existing.rows.length > 0) {
      await client.query('ROLLBACK');
      return { transactionId: existing.rows[0].transaction_id, duplicate: true };
    }

    const absQty = Math.abs(input.qty);
    const lockRow = async (locationId: string) => {
      const key = makeInventoryKey(input.internalSku, locationId, input.serialOrLotNo);
      await client.query(
        `INSERT INTO inventory (inventory_key, internal_sku, location_id, serial_or_lot_no, on_hand_qty, reserved_qty)
         VALUES ($1, $2, $3, $4, 0, 0)
         ON CONFLICT (inventory_key) DO NOTHING`,
        [key, input.internalSku, locationId, input.serialOrLotNo || '']
      );
      const locked = await client.query<{ on_hand_qty: string; reserved_qty: string }>(
        `SELECT on_hand_qty, reserved_qty FROM inventory WHERE inventory_key = $1 FOR UPDATE`,
        [key]
      );
      return {
        key,
        onHand: Number(locked.rows[0]?.on_hand_qty || 0),
        reserved: Number(locked.rows[0]?.reserved_qty || 0),
      };
    };

    if (input.type === 'IN' || input.type === 'RETURN_CUSTOMER') {
      const target = await lockRow(input.toLocationId!);
      await client.query(
        'UPDATE inventory SET on_hand_qty = $2, updated_at = NOW() WHERE inventory_key = $1',
        [target.key, Number((target.onHand + absQty).toFixed(4))]
      );
    } else if (input.type === 'OUT' || input.type === 'RETURN_VENDOR') {
      const source = await lockRow(input.fromLocationId!);
      const available = source.onHand - source.reserved;
      if (absQty > available + 1e-6) {
        throw new ServiceError(
          409,
          `Insufficient available stock for ${input.internalSku} at ${input.fromLocationId} (Available: ${available}, Requested: ${absQty})`
        );
      }
      await client.query(
        'UPDATE inventory SET on_hand_qty = $2, updated_at = NOW() WHERE inventory_key = $1',
        [source.key, Number((source.onHand - absQty).toFixed(4))]
      );
    } else if (input.type === 'MOVE') {
      // Lock in deterministic key order to prevent deadlocks
      const keys = [input.fromLocationId!, input.toLocationId!].sort();
      const lockedMap = new Map<string, { key: string; onHand: number; reserved: number }>();
      for (const loc of keys) {
        lockedMap.set(loc, await lockRow(loc));
      }
      const source = lockedMap.get(input.fromLocationId!)!;
      const dest = lockedMap.get(input.toLocationId!)!;
      const available = source.onHand - source.reserved;
      if (absQty > available + 1e-6) {
        throw new ServiceError(
          409,
          `Insufficient available stock to move ${input.internalSku} from ${input.fromLocationId} (Available: ${available}, Requested: ${absQty})`
        );
      }
      await client.query(
        'UPDATE inventory SET on_hand_qty = $2, updated_at = NOW() WHERE inventory_key = $1',
        [source.key, Number((source.onHand - absQty).toFixed(4))]
      );
      await client.query(
        'UPDATE inventory SET on_hand_qty = $2, updated_at = NOW() WHERE inventory_key = $1',
        [dest.key, Number((dest.onHand + absQty).toFixed(4))]
      );
    } else if (input.type === 'RESERVE') {
      const loc = input.fromLocationId || input.toLocationId!;
      const target = await lockRow(loc);
      const available = target.onHand - target.reserved;
      if (absQty > available + 1e-6) {
        throw new ServiceError(
          409,
          `Cannot reserve ${absQty} of ${input.internalSku} at ${loc} (Available: ${available})`
        );
      }
      await client.query(
        'UPDATE inventory SET reserved_qty = $2, updated_at = NOW() WHERE inventory_key = $1',
        [target.key, Number((target.reserved + absQty).toFixed(4))]
      );
    } else if (input.type === 'RELEASE') {
      const loc = input.fromLocationId || input.toLocationId!;
      const target = await lockRow(loc);
      if (absQty > target.reserved + 1e-6) {
        throw new ServiceError(
          409,
          `Cannot release ${absQty} of ${input.internalSku} at ${loc} (Reserved: ${target.reserved})`
        );
      }
      await client.query(
        'UPDATE inventory SET reserved_qty = $2, updated_at = NOW() WHERE inventory_key = $1',
        [target.key, Number((target.reserved - absQty).toFixed(4))]
      );
    } else if (input.type === 'ADJUST' || input.type === 'REVERSAL') {
      const loc = input.toLocationId || input.fromLocationId!;
      if (!loc) {
        throw new ServiceError(400, `Location is required for "${input.type}".`);
      }
      const target = await lockRow(loc);
      const nextOnHand = Number((target.onHand + input.qty).toFixed(4));
      if (nextOnHand < target.reserved - 1e-6) {
        throw new ServiceError(
          409,
          `Adjustment would drop on-hand (${nextOnHand}) below reserved (${target.reserved}).`
        );
      }
      await client.query(
        'UPDATE inventory SET on_hand_qty = $2, updated_at = NOW() WHERE inventory_key = $1',
        [target.key, Math.max(0, nextOnHand)]
      );
    }

    const transactionId = `TX-${Date.now()}-${Math.random().toString(36).slice(2, 7).toUpperCase()}`;
    await client.query(
      `INSERT INTO transactions (
        transaction_id, idempotency_key, type, internal_sku, qty, unit,
        from_location_id, to_location_id, serial_or_lot_no, reference_id,
        reason, performed_by, confirmed_by
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
      [
        transactionId,
        input.idempotencyKey,
        input.type,
        input.internalSku,
        input.qty,
        input.unit || 'PCS',
        input.fromLocationId || '',
        input.toLocationId || '',
        input.serialOrLotNo || '',
        input.referenceId || '',
        input.reason || '',
        input.performedBy,
        input.confirmedBy || input.performedBy,
      ]
    );

    await client.query('COMMIT');
    return { transactionId, duplicate: false };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}
