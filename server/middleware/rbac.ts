import type { NextFunction, Request, Response } from 'express';
import type { UserRole } from '../../src/types.ts';
import { getDbPool, isDatabaseConfigured } from '../db/client.ts';
import type { AuthenticatedRequest } from './auth.ts';

const VALID_ROLES = new Set<UserRole>([
  'Administrator',
  'Reviewer / Supervisor',
  'Operator / Receiver',
]);

function parseEmailSet(envValue: string | undefined): Set<string> {
  return new Set(
    (envValue || '')
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean)
  );
}

export function isRoleAllowed(userRole: UserRole, allowedRoles: UserRole[]): boolean {
  return allowedRoles.includes(userRole);
}

export async function resolveUserRole(email: string | undefined): Promise<UserRole> {
  const normalized = (email || '').trim().toLowerCase();
  if (!normalized) return 'Operator / Receiver';

  if (isDatabaseConfigured()) {
    try {
      const pool = await getDbPool();
      const result = await pool.query<{ role: string }>(
        'SELECT role FROM users_roles WHERE LOWER(email) = $1 AND active = TRUE LIMIT 1',
        [normalized]
      );
      const dbRole = result.rows[0]?.role as UserRole | undefined;
      if (dbRole && VALID_ROLES.has(dbRole)) {
        return dbRole;
      }
    } catch (err) {
      console.error('RBAC lookup error (falling back to env rules):', err);
    }
  }

  if (parseEmailSet(process.env.ADMIN_EMAILS).has(normalized)) {
    return 'Administrator';
  }
  if (parseEmailSet(process.env.REVIEWER_EMAILS).has(normalized)) {
    return 'Reviewer / Supervisor';
  }
  return 'Operator / Receiver';
}

export function requireRole(allowedRoles: UserRole[]) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const email = (req as AuthenticatedRequest).googleUser?.email;
    if (!email) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }

    const role = await resolveUserRole(email);
    if (!isRoleAllowed(role, allowedRoles)) {
      res.status(403).json({
        error: `Insufficient role "${role}". Required: ${allowedRoles.join(' or ')}.`,
      });
      return;
    }
    next();
  };
}
