import { Router, type Request, type Response } from 'express';
import { getDbPool, isDatabaseConfigured } from '../db/client.ts';
import { verifyGoogleBearerToken, type AuthenticatedRequest } from '../middleware/auth.ts';
import { isRoleAllowed, resolveUserRole } from '../middleware/rbac.ts';
import {
  ServiceError,
  executeInventoryTransaction,
  validateTransactionInput,
} from '../services/inventoryService.ts';

export const inventoryRouter = Router();

inventoryRouter.get('/inventory', verifyGoogleBearerToken, async (_req: Request, res: Response) => {
  if (!isDatabaseConfigured()) {
    res.status(503).json({
      error: 'PostgreSQL backend is not configured yet (DATABASE_URL is unset).',
      hint: 'Set DATABASE_URL and run server/db/schema.sql to enable Phase 2 PostgreSQL mode.',
    });
    return;
  }
  try {
    const pool = await getDbPool();
    const result = await pool.query(
      `SELECT inventory_key AS "inventoryKey",
              internal_sku AS "internalSku",
              location_id AS "locationId",
              serial_or_lot_no AS "serialOrLotNo",
              on_hand_qty::float AS "onHandQty",
              reserved_qty::float AS "reservedQty",
              updated_at AS "updatedAt"
       FROM inventory
       ORDER BY internal_sku, location_id`
    );
    res.json({ items: result.rows });
  } catch (err) {
    console.error('GET /api/inventory error:', err);
    res.status(500).json({ error: 'Failed to load inventory from PostgreSQL.' });
  }
});

inventoryRouter.post(
  '/inventory/transactions',
  verifyGoogleBearerToken,
  async (req: Request, res: Response) => {
    try {
      const actor = (req as AuthenticatedRequest).googleUser?.email || 'unknown@local';
      const input = validateTransactionInput(req.body, actor);

      // Privileged stock mutations require Reviewer/Supervisor or Administrator role
      if (input.type === 'ADJUST' || input.type === 'REVERSAL') {
        const role = await resolveUserRole(actor);
        if (!isRoleAllowed(role, ['Administrator', 'Reviewer / Supervisor'])) {
          res.status(403).json({
            error: `Insufficient role "${role}". "${input.type}" requires Reviewer / Supervisor or Administrator.`,
          });
          return;
        }
      }

      if (!isDatabaseConfigured()) {
        res.status(503).json({
          error: 'PostgreSQL backend is not configured yet (DATABASE_URL is unset).',
          validatedInput: input,
        });
        return;
      }

      const pool = await getDbPool();
      const result = await executeInventoryTransaction(pool, input);
      res.status(result.duplicate ? 200 : 201).json(result);
    } catch (err) {
      if (err instanceof ServiceError) {
        res.status(err.status).json({ error: err.message });
        return;
      }
      console.error('POST /api/inventory/transactions error:', err);
      res.status(500).json({ error: 'Failed to execute inventory transaction.' });
    }
  }
);
