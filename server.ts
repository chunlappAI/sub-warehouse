import 'dotenv/config';
import express, { Request, Response, NextFunction } from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';
const GEMINI_MODEL = process.env.GEMINI_MODEL || 'gemini-2.5-flash';

const ALLOWED_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
]);

const MAX_BASE64_LENGTH = 20 * 1024 * 1024; // ~15MB decoded

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured on the server.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

interface VerifiedGoogleUser {
  email?: string;
  scope?: string;
}

async function verifyGoogleBearerToken(req: Request, res: Response, next: NextFunction) {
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
      res.status(401).json({ error: 'Google access token expired or invalid. Please sign in again.' });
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

    (req as Request & { googleUser?: VerifiedGoogleUser }).googleUser = {
      email: info.email,
      scope: info.scope,
    };
    next();
  } catch (err) {
    console.error('Token verification error:', err);
    res.status(502).json({ error: 'Unable to verify Google access token.' });
  }
}

const EXTRACTION_SCHEMA = {
  type: 'object',
  properties: {
    header: {
      type: 'object',
      properties: {
        documentType: {
          type: 'string',
          description: 'One of: Invoice, Tax Invoice, Delivery Note, Receipt, Unknown',
        },
        supplierName: { type: 'string', description: 'Supplier company name from document header' },
        documentNo: { type: 'string', description: 'Invoice number or Delivery Note number' },
        documentDate: { type: 'string', description: 'Document date in YYYY-MM-DD format if possible, else raw text' },
        deliveryNo: { type: 'string', description: 'Delivery number / DO number if separate from documentNo' },
        customerShipTo: { type: 'string', description: 'Buyer, customer, or ship-to address/name' },
        poNumber: { type: 'string', description: 'Purchase Order number if present' },
        currency: { type: 'string', description: '3-letter currency code such as THB, USD, EUR' },
        subtotal: { type: 'number', description: 'Subtotal before VAT' },
        discount: { type: 'number', description: 'Header discount amount if shown, else 0' },
        vat: { type: 'number', description: 'Tax / VAT amount if shown, else 0' },
        total: { type: 'number', description: 'Grand total amount' },
        language: { type: 'string', description: 'Primary document language e.g. th, en, th+en' },
        overallConfidence: { type: 'number', description: 'Overall extraction confidence between 0 and 1' },
        qualityWarnings: {
          type: 'array',
          items: { type: 'string' },
          description: 'List of legibility issues (blur, skew, shadow, dot-matrix noise, cropped text, ambiguous numbers)',
        },
      },
      required: ['documentType', 'supplierName', 'documentNo', 'documentDate', 'currency', 'overallConfidence', 'qualityWarnings'],
    },
    lines: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          lineNo: { type: 'integer', description: '1-based line item sequence number' },
          supplierItemCode: { type: 'string', description: 'Part Number, Material Number, or Supplier Code exactly as printed' },
          description: { type: 'string', description: 'Item / part description' },
          brand: { type: 'string', description: 'Manufacturer brand if printed, else empty string' },
          model: { type: 'string', description: 'Model or specification if printed, else empty string' },
          documentQuantity: { type: 'number', description: 'Billed or delivered quantity from document (never price)' },
          unit: { type: 'string', description: 'Unit of measure e.g. PCS, PC, SET, BOX, EA' },
          unitPrice: { type: 'number', description: 'Unit price for reference only' },
          discount: { type: 'number', description: 'Line discount amount, else 0' },
          netValue: { type: 'number', description: 'Net line total for reference only' },
          serialOrLotNo: { type: 'string', description: 'Serial number or Lot/Batch number if printed, else empty string' },
          confidence: { type: 'number', description: 'Line item extraction confidence between 0 and 1' },
          reviewFlag: { type: 'boolean', description: 'True if any field on this line is uncertain, blurred, or needs manual verification' },
          reviewReason: { type: 'string', description: 'Short explanation when reviewFlag is true, else empty string' },
        },
        required: ['lineNo', 'supplierItemCode', 'description', 'documentQuantity', 'unit', 'confidence', 'reviewFlag', 'reviewReason'],
      },
    },
  },
  required: ['header', 'lines'],
};

interface ExtractedLineRaw {
  lineNo: number;
  supplierItemCode: string;
  description: string;
  brand?: string;
  model?: string;
  documentQuantity: number;
  unit: string;
  unitPrice?: number;
  discount?: number;
  netValue?: number;
  serialOrLotNo?: string;
  confidence: number;
  reviewFlag: boolean;
  reviewReason: string;
}

interface ExtractedDocRaw {
  header: {
    documentType: string;
    supplierName: string;
    documentNo: string;
    documentDate: string;
    deliveryNo?: string;
    customerShipTo?: string;
    poNumber?: string;
    currency: string;
    subtotal?: number;
    discount?: number;
    vat?: number;
    total?: number;
    language?: string;
    overallConfidence: number;
    qualityWarnings: string[];
  };
  lines: ExtractedLineRaw[];
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '25mb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ status: 'ok' });
  });

  app.post('/api/ai/extract-document', verifyGoogleBearerToken, async (req: Request, res: Response) => {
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

      const cleanBase64 = fileBase64.includes(',') ? fileBase64.split(',')[1] : fileBase64;
      const safeSupplierContext = Array.isArray(supplierNames)
        ? supplierNames
            .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
            .slice(0, 60)
            .join(', ')
        : '';

      const systemInstruction = [
        'You are a precision warehouse document extraction assistant for a Special Parts Inventory Management System.',
        'Extract header metadata and line items from Thai, English, or bilingual Invoices, Tax Invoices, and Delivery Notes (including continuous dot-matrix forms and supplier formats such as Bosch, Seri Wathana, industrial spare parts distributors).',
        'STRICT RULES:',
        '1. Never guess or hallucinate part numbers, quantities, or serial numbers. If a character or digit is unclear, keep your best reading, lower confidence below 0.75, set reviewFlag=true, and explain why in reviewReason.',
        '2. Never confuse unit price or net total with documentQuantity. Billing Quantity / Qty / จำนวน is quantity; Unit Price / ราคาต่อหน่วย is reference price only.',
        '3. Convert Thai Buddhist Era dates (e.g., 24/11/2569) carefully: preserve Gregorian YYYY-MM-DD if converting (subtract 543) or note the exact date cleanly.',
        '4. Normalize common units where obvious (PC -> PCS, EA -> PCS, ชิ้น -> PCS, กล่อง -> BOX, ชุด -> SET), otherwise preserve printed unit.',
        '5. Detect image quality issues (blur, rotation, shadow, cut-off columns, faint dot-matrix print) and record them in header.qualityWarnings.',
      ].join('\n');

      const promptText = [
        `Extract all structured header fields and every item line from this supplier document.`,
        documentTypeHint && documentTypeHint !== 'Auto' ? `User-selected document type hint: ${documentTypeHint}.` : '',
        fileName ? `Original filename: ${String(fileName).slice(0, 120)}.` : '',
        safeSupplierContext ? `Known suppliers in master list (for spelling reference only, do not force match): ${safeSupplierContext}.` : '',
      ]
        .filter(Boolean)
        .join('\n');

      const mediaBlock =
        mimeType === 'application/pdf'
          ? { type: 'document' as const, mime_type: 'application/pdf', data: cleanBase64 }
          : { type: 'image' as const, mime_type: mimeType, data: cleanBase64 };

      const ai = getGeminiClient();
      const interaction = await ai.interactions.create({
        model: GEMINI_MODEL,
        system_instruction: systemInstruction,
        input: [mediaBlock, { type: 'text', text: promptText }],
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: EXTRACTION_SCHEMA,
        },
        generation_config: {
          thinking_level: 'low',
        },
        store: false,
      });

      const rawText = interaction.output_text?.trim();
      if (!rawText) {
        res.status(502).json({ error: 'Gemini returned an empty extraction response.' });
        return;
      }

      const parsed = JSON.parse(rawText) as ExtractedDocRaw;

      // Deterministic server-side validation & review flags (Human-in-the-loop guardrails)
      const validatedLines = (parsed.lines || []).map((line, idx) => {
        const qty = Number(line.documentQuantity) || 0;
        const unitPrice = Number(line.unitPrice) || 0;
        const discount = Number(line.discount) || 0;
        const netValue = Number(line.netValue) || 0;
        const reasons: string[] = [];

        if (line.reviewReason && line.reviewReason.trim()) {
          reasons.push(line.reviewReason.trim());
        }
        if (!line.supplierItemCode || !line.supplierItemCode.trim()) {
          reasons.push('Missing Supplier Item Code');
        }
        if (qty <= 0) {
          reasons.push('Quantity is zero or unreadable');
        }
        if (unitPrice > 0 && netValue > 0) {
          const expected = qty * unitPrice - discount;
          const tolerance = Math.max(1, Math.abs(netValue) * 0.02);
          if (Math.abs(expected - netValue) > tolerance) {
            reasons.push(`Math check mismatch (Qty×Price=${expected.toFixed(2)} vs Net=${netValue.toFixed(2)})`);
          }
        }
        const confidence = Math.max(0, Math.min(1, Number(line.confidence) || 0));
        if (confidence < 0.8) {
          reasons.push(`Low AI confidence (${Math.round(confidence * 100)}%)`);
        }

        return {
          lineNo: Number(line.lineNo) || idx + 1,
          supplierItemCode: (line.supplierItemCode || '').trim(),
          description: (line.description || '').trim(),
          brand: (line.brand || '').trim(),
          model: (line.model || '').trim(),
          documentQuantity: qty,
          unit: (line.unit || 'PCS').trim().toUpperCase(),
          unitPrice,
          discount,
          netValue,
          serialOrLotNo: (line.serialOrLotNo || '').trim(),
          confidence,
          reviewFlag: Boolean(line.reviewFlag) || reasons.length > 0,
          reviewReason: Array.from(new Set(reasons)).join('; '),
        };
      });

      const headerWarnings = Array.isArray(parsed.header?.qualityWarnings)
        ? parsed.header.qualityWarnings.filter((w): w is string => typeof w === 'string' && w.trim().length > 0)
        : [];
      if (!parsed.header?.documentNo?.trim()) {
        headerWarnings.push('Document number could not be detected cleanly');
      }

      res.json({
        header: {
          documentType: parsed.header?.documentType || documentTypeHint || 'Invoice',
          supplierName: (parsed.header?.supplierName || '').trim(),
          documentNo: (parsed.header?.documentNo || '').trim(),
          documentDate: (parsed.header?.documentDate || '').trim(),
          deliveryNo: (parsed.header?.deliveryNo || '').trim(),
          customerShipTo: (parsed.header?.customerShipTo || '').trim(),
          poNumber: (parsed.header?.poNumber || '').trim(),
          currency: (parsed.header?.currency || 'THB').trim().toUpperCase(),
          subtotal: Number(parsed.header?.subtotal) || 0,
          discount: Number(parsed.header?.discount) || 0,
          vat: Number(parsed.header?.vat) || 0,
          total: Number(parsed.header?.total) || 0,
          language: parsed.header?.language || 'th+en',
          overallConfidence: Math.max(0, Math.min(1, Number(parsed.header?.overallConfidence) || 0)),
          qualityWarnings: Array.from(new Set(headerWarnings)),
        },
        lines: validatedLines,
      });
    } catch (err: unknown) {
      console.error('AI document extraction error:', err);
      const message = err instanceof Error ? err.message : 'Document extraction failed.';
      res.status(500).json({ error: message });
    }
  });

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Special Parts Inventory server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
