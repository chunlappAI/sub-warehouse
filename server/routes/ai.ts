import express, { Router, type Request, type Response } from 'express';
import { verifyGoogleBearerToken } from '../middleware/auth.ts';
import { aiExtractRateLimiter } from '../middleware/rateLimit.ts';
import {
  ALLOWED_MIME_TYPES,
  MAX_BASE64_LENGTH,
  extractDocumentWithGemini,
} from '../services/geminiService.ts';

export const aiRouter = Router();

aiRouter.post(
  '/extract-document',
  express.json({ limit: '25mb' }),
  verifyGoogleBearerToken,
  aiExtractRateLimiter,
  async (req: Request, res: Response) => {
    try {
      const { fileBase64, mimeType, documentTypeHint, fileName, supplierNames } = req.body as {
        fileBase64?: string;
        mimeType?: string;
        documentTypeHint?: string;
        fileName?: string;
        supplierNames?: string[];
      };

      if (!fileBase64 || typeof fileBase64 !== 'string') {
        res.status(400).json({ error: 'fileBase64 is required.' });
        return;
      }
      if (fileBase64.length > MAX_BASE64_LENGTH) {
        res.status(413).json({ error: 'File exceeds maximum allowed size (15 MB).' });
        return;
      }
      if (!mimeType || !ALLOWED_MIME_TYPES.has(mimeType)) {
        res.status(400).json({
          error: 'Unsupported file type. Allowed types: PDF, JPG, PNG, WebP.',
        });
        return;
      }

      const result = await extractDocumentWithGemini({
        fileBase64,
        mimeType,
        documentTypeHint,
        fileName,
        supplierNames,
      });

      res.json(result);
    } catch (err: unknown) {
      console.error('AI document extraction error:', err);
      const message = err instanceof Error ? err.message : 'Document extraction failed.';
      const status = message.includes('empty extraction') ? 502 : 500;
      res.status(status).json({ error: message });
    }
  }
);
