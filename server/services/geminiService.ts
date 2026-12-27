import { GoogleGenAI } from '@google/genai';

export const GEMINI_MODEL = process.env.GEMINI_MODEL || 'gemini-2.5-flash';
const GEMINI_TIMEOUT_MS = Number(process.env.GEMINI_TIMEOUT_MS) || 60_000;
const GEMINI_MAX_RETRIES = 2;

export const ALLOWED_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
]);

export const MAX_BASE64_LENGTH = 20 * 1024 * 1024; // ~15MB decoded

export const EXTRACTION_SCHEMA = {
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
        documentDate: {
          type: 'string',
          description: 'Document date in YYYY-MM-DD format if possible, else raw text',
        },
        deliveryNo: {
          type: 'string',
          description: 'Delivery number / DO number if separate from documentNo',
        },
        customerShipTo: { type: 'string', description: 'Buyer, customer, or ship-to address/name' },
        poNumber: { type: 'string', description: 'Purchase Order number if present' },
        currency: { type: 'string', description: '3-letter currency code such as THB, USD, EUR' },
        subtotal: { type: 'number', description: 'Subtotal before VAT' },
        discount: { type: 'number', description: 'Header discount amount if shown, else 0' },
        vat: { type: 'number', description: 'Tax / VAT amount if shown, else 0' },
        total: { type: 'number', description: 'Grand total amount' },
        language: { type: 'string', description: 'Primary document language e.g. th, en, th+en' },
        overallConfidence: {
          type: 'number',
          description: 'Overall extraction confidence between 0 and 1',
        },
        qualityWarnings: {
          type: 'array',
          items: { type: 'string' },
          description:
            'List of legibility issues (blur, skew, shadow, dot-matrix noise, cropped text, ambiguous numbers)',
        },
      },
      required: [
        'documentType',
        'supplierName',
        'documentNo',
        'documentDate',
        'currency',
        'overallConfidence',
        'qualityWarnings',
      ],
    },
    lines: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          lineNo: { type: 'integer', description: '1-based line item sequence number' },
          supplierItemCode: {
            type: 'string',
            description: 'Part Number, Material Number, or Supplier Code exactly as printed',
          },
          description: { type: 'string', description: 'Item / part description' },
          brand: { type: 'string', description: 'Manufacturer brand if printed, else empty string' },
          model: { type: 'string', description: 'Model or specification if printed, else empty string' },
          documentQuantity: {
            type: 'number',
            description: 'Billed or delivered quantity from document (never price)',
          },
          unit: { type: 'string', description: 'Unit of measure e.g. PCS, PC, SET, BOX, EA' },
          unitPrice: { type: 'number', description: 'Unit price for reference only' },
          discount: { type: 'number', description: 'Line discount amount, else 0' },
          netValue: { type: 'number', description: 'Net line total for reference only' },
          serialOrLotNo: {
            type: 'string',
            description: 'Serial number or Lot/Batch number if printed, else empty string',
          },
          confidence: {
            type: 'number',
            description: 'Line item extraction confidence between 0 and 1',
          },
          reviewFlag: {
            type: 'boolean',
            description:
              'True if any field on this line is uncertain, blurred, or needs manual verification',
          },
          reviewReason: {
            type: 'string',
            description: 'Short explanation when reviewFlag is true, else empty string',
          },
        },
        required: [
          'lineNo',
          'supplierItemCode',
          'description',
          'documentQuantity',
          'unit',
          'confidence',
          'reviewFlag',
          'reviewReason',
        ],
      },
    },
  },
  required: ['header', 'lines'],
};

export interface ExtractedLineRaw {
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

export interface ExtractedDocRaw {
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

export function isGeminiConfigured(): boolean {
  const apiKey = process.env.GEMINI_API_KEY || '';
  return (
    apiKey.trim().length > 0 &&
    !apiKey.includes('YOUR_ACTUAL') &&
    !apiKey.includes('MY_GEMINI')
  );
}

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || !isGeminiConfigured()) {
    throw new Error('GEMINI_API_KEY is not configured on the server.');
  }
  return new GoogleGenAI({ apiKey });
}

/**
 * Deterministic server-side validation & review flags (Human-in-the-loop guardrails).
 * Exported separately so it can be unit-tested without hitting the Gemini API.
 */
export function validateExtractionResult(
  parsed: ExtractedDocRaw,
  documentTypeHint?: string
) {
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
        reasons.push(
          `Math check mismatch (Qty×Price=${expected.toFixed(2)} vs Net=${netValue.toFixed(2)})`
        );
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
    ? parsed.header.qualityWarnings.filter(
        (w): w is string => typeof w === 'string' && w.trim().length > 0
      )
    : [];
  if (!parsed.header?.documentNo?.trim()) {
    headerWarnings.push('Document number could not be detected cleanly');
  }

  return {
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
  };
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error(`Gemini extraction timed out after ${timeoutMs}ms`)),
          timeoutMs
        );
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export interface ExtractDocumentParams {
  fileBase64: string;
  mimeType: string;
  documentTypeHint?: string;
  fileName?: string;
  supplierNames?: string[];
}

export async function extractDocumentWithGemini(params: ExtractDocumentParams) {
  const { fileBase64, mimeType, documentTypeHint, fileName, supplierNames } = params;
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
    'Extract all structured header fields and every item line from this supplier document.',
    documentTypeHint && documentTypeHint !== 'Auto'
      ? `User-selected document type hint: ${documentTypeHint}.`
      : '',
    fileName ? `Original filename: ${String(fileName).slice(0, 120)}.` : '',
    safeSupplierContext
      ? `Known suppliers in master list (for spelling reference only, do not force match): ${safeSupplierContext}.`
      : '',
  ]
    .filter(Boolean)
    .join('\n');

  const mediaBlock =
    mimeType === 'application/pdf'
      ? { type: 'document' as const, mime_type: 'application/pdf', data: cleanBase64 }
      : { type: 'image' as const, mime_type: mimeType, data: cleanBase64 };

  const ai = getGeminiClient();
  let lastError: unknown;

  for (let attempt = 0; attempt <= GEMINI_MAX_RETRIES; attempt += 1) {
    try {
      const interaction = await withTimeout(
        ai.interactions.create({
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
        }),
        GEMINI_TIMEOUT_MS
      );

      const rawText = interaction.output_text?.trim();
      if (!rawText) {
        throw new Error('Gemini returned an empty extraction response.');
      }

      const parsed = JSON.parse(rawText) as ExtractedDocRaw;
      return validateExtractionResult(parsed, documentTypeHint);
    } catch (err) {
      lastError = err;
      const msg = err instanceof Error ? err.message : '';
      const isConfigOrAuthError =
        msg.includes('GEMINI_API_KEY') || msg.includes('401') || msg.includes('403');
      if (isConfigOrAuthError || attempt === GEMINI_MAX_RETRIES) {
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 600 * (attempt + 1)));
    }
  }

  throw lastError instanceof Error ? lastError : new Error('Document extraction failed.');
}
