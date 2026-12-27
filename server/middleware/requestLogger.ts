import type { NextFunction, Request, Response } from 'express';
import type { AuthenticatedRequest } from './auth.ts';

/**
 * Lightweight structured logger for /api/* requests.
 * Intentionally excludes request bodies, base64 payloads, and bearer tokens.
 */
export function apiRequestLogger(req: Request, res: Response, next: NextFunction): void {
  if (!req.path.startsWith('/api/')) {
    next();
    return;
  }

  const start = Date.now();
  res.on('finish', () => {
    const durationMs = Date.now() - start;
    const user = (req as AuthenticatedRequest).googleUser?.email || 'anonymous';
    console.log(
      JSON.stringify({
        ts: new Date().toISOString(),
        method: req.method,
        path: req.originalUrl.split('?')[0],
        status: res.statusCode,
        durationMs,
        user,
      })
    );
  });
  next();
}
