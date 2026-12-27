import { Router, type Request, type Response } from 'express';
import { isDatabaseConfigured } from '../db/client.ts';
import {
  isDomainRestrictionEnabled,
  verifyGoogleBearerToken,
  type AuthenticatedRequest,
} from '../middleware/auth.ts';
import { resolveUserRole } from '../middleware/rbac.ts';
import { GEMINI_MODEL, isGeminiConfigured } from '../services/geminiService.ts';

export const healthRouter = Router();

healthRouter.get('/health', (_req: Request, res: Response) => {
  res.json({
    status: 'ok',
    geminiConfigured: isGeminiConfigured(),
    databaseConfigured: isDatabaseConfigured(),
    model: GEMINI_MODEL,
    authDomainRestriction: isDomainRestrictionEnabled(),
    uptimeSec: Math.floor(process.uptime()),
  });
});

healthRouter.get('/auth/me', verifyGoogleBearerToken, async (req: Request, res: Response) => {
  const email = (req as AuthenticatedRequest).googleUser?.email || '';
  const role = await resolveUserRole(email);
  res.json({ email, role });
});
