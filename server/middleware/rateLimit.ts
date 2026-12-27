import type { NextFunction, Request, Response } from 'express';
import type { AuthenticatedRequest } from './auth.ts';

const RATE_LIMIT_WINDOW_MS = 60 * 1000;
const RATE_LIMIT_MAX_REQUESTS = Number(process.env.AI_RATE_LIMIT_PER_MIN) || 20;

interface RateLimitBucket {
  count: number;
  resetAt: number;
}

const aiRateLimitBuckets = new Map<string, RateLimitBucket>();

export function aiExtractRateLimiter(req: Request, res: Response, next: NextFunction): void {
  const userEmail = (req as AuthenticatedRequest).googleUser?.email;
  const key = userEmail || req.ip || 'unknown';
  const now = Date.now();
  const bucket = aiRateLimitBuckets.get(key);

  if (!bucket || now > bucket.resetAt) {
    aiRateLimitBuckets.set(key, { count: 1, resetAt: now + RATE_LIMIT_WINDOW_MS });
    next();
    return;
  }

  if (bucket.count >= RATE_LIMIT_MAX_REQUESTS) {
    const retryAfterSec = Math.ceil((bucket.resetAt - now) / 1000);
    res.setHeader('Retry-After', String(retryAfterSec));
    res.status(429).json({
      error: `Too many extraction requests. Please wait ${retryAfterSec}s before trying again.`,
    });
    return;
  }

  bucket.count += 1;
  next();
}
