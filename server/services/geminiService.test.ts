import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { validateExtractionResult } from './geminiService.ts';

describe('geminiService.validateExtractionResult', () => {
  it('flags missing supplier code, zero qty, math mismatch, and low confidence', () => {
    const result = validateExtractionResult({
      header: {
        documentType: 'Tax Invoice',
        supplierName: ' Bosch Thailand ',
        documentNo: '',
        documentDate: '2026-12-27',
        currency: 'thb',
        overallConfidence: 0.7,
        qualityWarnings: ['Slight blur'],
      },
      lines: [
        {
          lineNo: 1,
          supplierItemCode: '0445110-376',
          description: 'Injector',
          documentQuantity: 2,
          unit: 'pcs',
          unitPrice: 1000,
          discount: 0,
          netValue: 2000,
          confidence: 0.95,
          reviewFlag: false,
          reviewReason: '',
        },
        {
          lineNo: 2,
          supplierItemCode: '',
          description: 'Unknown part',
          documentQuantity: 0,
          unit: 'ea',
          unitPrice: 500,
          discount: 0,
          netValue: 900,
          confidence: 0.65,
          reviewFlag: false,
          reviewReason: 'Faint print',
        },
      ],
    });

    assert.equal(result.header.supplierName, 'Bosch Thailand');
    assert.equal(result.header.currency, 'THB');
    assert.ok(result.header.qualityWarnings.includes('Slight blur'));
    assert.ok(
      result.header.qualityWarnings.includes('Document number could not be detected cleanly')
    );

    assert.equal(result.lines[0].reviewFlag, false);
    assert.equal(result.lines[0].unit, 'PCS');

    assert.equal(result.lines[1].reviewFlag, true);
    assert.match(result.lines[1].reviewReason, /Faint print/);
    assert.match(result.lines[1].reviewReason, /Missing Supplier Item Code/);
    assert.match(result.lines[1].reviewReason, /Quantity is zero or unreadable/);
    assert.match(result.lines[1].reviewReason, /Low AI confidence/);
  });

  it('flags math check mismatch when Qty * Price - Discount != Net', () => {
    const result = validateExtractionResult({
      header: {
        documentType: 'Invoice',
        supplierName: 'SKF',
        documentNo: 'IV-100',
        documentDate: '2026-12-27',
        currency: 'THB',
        overallConfidence: 0.9,
        qualityWarnings: [],
      },
      lines: [
        {
          lineNo: 1,
          supplierItemCode: '6204-2Z',
          description: 'Ball Bearing',
          documentQuantity: 10,
          unit: 'PCS',
          unitPrice: 100,
          discount: 50,
          netValue: 1200, // expected 950
          confidence: 0.92,
          reviewFlag: false,
          reviewReason: '',
        },
      ],
    });

    assert.equal(result.lines[0].reviewFlag, true);
    assert.match(result.lines[0].reviewReason, /Math check mismatch/);
  });
});
