import type { NextFunction, Request, Response } from 'express';

export interface VerifiedGoogleUser {
  email?: string;
  scope?: string;
}

export type AuthenticatedRequest = Request & { googleUser?: VerifiedGoogleUser };

function getAllowedEmailDomains(): string[] {
  const raw = process.env.ALLOWED_EMAIL_DOMAINS || '';
  return raw
    .split(',')
    .map((d) => d.trim().toLowerCase().replace(/^@/, ''))
    .filter(Boolean);
}

export function isDomainRestrictionEnabled(): boolean {
  return getAllowedEmailDomains().length > 0;
}

export async function verifyGoogleBearerToken(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Missing or invalid Authorization Bearer token.' });
    return;
  }
  const token = authHeader.slice('Bearer '.length).trim();
  if (!token || token.length < 20) {
    res.status(401).json({ error: 'Invalid access token.' });
    return;
  }

  try {
    const verifyRes = await fetch('https://oauth2.googleapis.com/tokeninfo', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: `access_token=${encodeURIComponent(token)}`,
    });

    if (!verifyRes.ok) {
      res.status(401).json({
        error: 'Google access token expired or invalid. Please sign in again.',
      });
      return;
    }

    const info = (await verifyRes.json()) as {
      exp?: string;
      email?: string;
      scope?: string;
    };
    const exp = Number(info.exp || 0);
    if (!exp || exp < Math.floor(Date.now() / 1000)) {
      res.status(401).json({ error: 'Google access token has expired.' });
      return;
    }

    const allowedDomains = getAllowedEmailDomains();
    if (allowedDomains.length > 0) {
      const email = (info.email || '').trim().toLowerCase();
      const domain = email.includes('@') ? email.split('@')[1] : '';
      if (!domain || !allowedDomains.includes(domain)) {
        res.status(403).json({
          error: `Account domain "${domain || 'unknown'}" is not permitted to use this server.`,
        });
        return;
      }
    }

    (req as AuthenticatedRequest).googleUser = {
      email: info.email,
      scope: info.scope,
    };
    next();
  } catch (err) {
    console.error('Token verification error:', err);
    res.status(502).json({ error: 'Unable to verify Google access token.' });
  }
}
