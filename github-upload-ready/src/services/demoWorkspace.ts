import { AiExtractionResponse, WorkspaceConnection } from '../types';

export const DEMO_ACCESS_TOKEN = 'demo-local-token';
export const DEMO_SPREADSHEET_ID = 'local-demo-db';
export const DEMO_DRIVE_FOLDER_ID = 'local-demo-drive';
export const DEMO_STORAGE_KEY = 'spims_local_demo_db_v1';

export const DEMO_USER_PROFILE = {
  uid: 'demo-local-user',
  email: 'demo@local.test',
  displayName: 'Demo Operator (Local)',
};

export function isDemoToken(token: string | null | undefined): boolean {
  return token === DEMO_ACCESS_TOKEN;
}

export function getDemoConnection(): WorkspaceConnection {
  return {
    spreadsheetId: DEMO_SPREADSHEET_ID,
    spreadsheetUrl: '#local-demo',
    spreadsheetName: 'Special Parts Inventory Database (Local Demo)',
    driveFolderId: DEMO_DRIVE_FOLDER_ID,
    driveFolderUrl: '#local-demo-drive',
    driveFolderName: 'Special Parts Documents (Local Demo)',
  };
}

// In-memory store for uploaded preview files during a demo session
const demoFileUrls = new Map<string, string>();

export function buildSeededDemoTabs(): Record<string, string[][]> {
  const now = new Date().toISOString();
  const today = now.slice(0, 10);

  return {
    Products: [
      ['internalSku', 'description', 'brand', 'model', 'baseUnit', 'barcode', 'serialLotControl', 'minStock', 'active'],
      ['SP-BOSCH-001', 'Bosch Fuel Injector Nozzle 0445110', 'Bosch', '0445110', 'PCS', '885000010001', 'TRUE', '5', 'TRUE'],
      ['SP-SKF-204', 'SKF Deep Groove Ball Bearing 6204-2Z', 'SKF', '6204-2Z', 'PCS', '885000010002', 'FALSE', '20', 'TRUE'],
      ['SP-SIEM-309', 'Siemens Proximity Sensor Inductive M12', 'Siemens', '3RG4012', 'PCS', '885000010003', 'TRUE', '4', 'TRUE'],
      ['SP-FEST-118', 'Festo Pneumatic Solenoid Valve 5/2', 'Festo', 'MFH-5-1/4', 'PCS', '885000010004', 'FALSE', '6', 'TRUE'],
      ['SP-OMRN-512', 'Omron Safety Relay Module G9SE-201', 'Omron', 'G9SE-201', 'PCS', '885000010005', 'TRUE', '3', 'TRUE'],
    ],
    Suppliers: [
      ['supplierId', 'supplierName', 'contact', 'documentProfileNotes', 'active'],
      ['SUP-001', 'Bosch Automotive Thailand Co., Ltd.', 'orders@bosch-th.example / 02-000-1101', 'Tax Invoice format (EN/TH), prints Material No.', 'TRUE'],
      ['SUP-002', 'Seri Wathana Industrial Co., Ltd.', 'sales@seriwathana.example / 02-000-2202', 'Dot-matrix continuous Delivery Note (TH+EN)', 'TRUE'],
      ['SUP-003', 'SKF (Thailand) Ltd.', 'cs@skf-th.example / 02-000-3303', 'Standard box packaging (1 BOX = 10 PCS)', 'TRUE'],
    ],
    Supplier_SKU_Mapping: [
      ['mappingId', 'supplierId', 'supplierItemCode', 'internalSku', 'descriptionReference', 'supplierUnit', 'conversionFactor', 'effectiveDate', 'approvedBy'],
      ['MAP-001', 'SUP-001', '0445110-376', 'SP-BOSCH-001', 'Bosch Fuel Injector Nozzle', 'PCS', '1', today, 'demo@local.test'],
      ['MAP-002', 'SUP-003', '6204-2Z/C3', 'SP-SKF-204', 'SKF Ball Bearing Box of 10', 'BOX', '10', today, 'demo@local.test'],
      ['MAP-003', 'SUP-002', 'SW-M12-PROX', 'SP-SIEM-309', 'Siemens Proximity Sensor M12', 'PCS', '1', today, 'demo@local.test'],
      ['MAP-004', 'SUP-002', 'FST-MFH5-14', 'SP-FEST-118', 'Festo Solenoid Valve 5/2', 'PCS', '1', today, 'demo@local.test'],
    ],
    Documents: [
      ['documentId', 'documentType', 'supplierId', 'supplierName', 'documentNo', 'documentDate', 'deliveryNo', 'customerShipTo', 'poNumber', 'currency', 'subtotal', 'discount', 'vat', 'total', 'driveFileId', 'driveUrl', 'fileName', 'fileMimeType', 'fileHash', 'status', 'uploadedBy', 'uploadedAt', 'postedAt', 'aiOverallConfidence', 'aiQualityWarnings', 'aiFieldsTotal', 'aiFieldsUnchanged'],
      [
        'DOC-DEMO-001', 'Tax Invoice', 'SUP-001', 'Bosch Automotive Thailand Co., Ltd.',
        'INV-2026-1001', today, 'DO-88412', 'Sub-Warehouse B (Special Parts)', 'PO-260198',
        'THB', '34500', '0', '2415', '36915',
        'demo-file-seed-001', '#local-demo-drive', 'sample_bosch_inv_1001.pdf', 'application/pdf',
        'demo-hash-seed-001', 'Posted', 'demo@local.test', now, now, '0.96', '[]', '12', '12',
      ],
    ],
    Document_Lines: [
      ['documentLineId', 'documentId', 'lineNo', 'supplierItemCode', 'internalSku', 'description', 'brand', 'model', 'documentQty', 'unit', 'conversionFactor', 'unitPrice', 'discount', 'netValue', 'serialOrLotNo', 'aiConfidence', 'reviewFlag', 'reviewReason', 'rawAiJson'],
      [
        'DL-DEMO-001', 'DOC-DEMO-001', '1', '0445110-376', 'SP-BOSCH-001',
        'Bosch Fuel Injector Nozzle 0445110', 'Bosch', '0445110', '8', 'PCS', '1',
        '3500', '0', '28000', 'LOT-2612A', '0.97', 'FALSE', '', '{}',
      ],
      [
        'DL-DEMO-002', 'DOC-DEMO-001', '2', 'SW-M12-PROX', 'SP-SIEM-309',
        'Siemens Proximity Sensor Inductive M12', 'Siemens', '3RG4012', '2', 'PCS', '1',
        '3250', '0', '6500', 'SN-SM-8801', '0.95', 'FALSE', '', '{}',
      ],
    ],
    Receiving: [
      ['receivingId', 'documentId', 'documentLineId', 'internalSku', 'documentQtyBase', 'actualQtyBase', 'acceptedQtyBase', 'damagedQtyBase', 'varianceQtyBase', 'serialOrLotNo', 'allocationsJson', 'notes', 'confirmedBy', 'confirmedAt', 'postedStatus', 'idempotencyKey'],
      [
        'RCV-DEMO-001', 'DOC-DEMO-001', 'DL-DEMO-001', 'SP-BOSCH-001',
        '8', '8', '8', '0', '0', 'LOT-2612A',
        JSON.stringify([{ locationId: 'A-01-01-B01', quantity: 8, serialOrLotNo: 'LOT-2612A' }]),
        'Seeded demo receiving record', 'demo@local.test', now, 'Posted', 'IDEMP-DEMO-001',
      ],
      [
        'RCV-DEMO-002', 'DOC-DEMO-001', 'DL-DEMO-002', 'SP-SIEM-309',
        '2', '2', '2', '0', '0', 'SN-SM-8801',
        JSON.stringify([{ locationId: 'B-01-01-B01', quantity: 2, serialOrLotNo: 'SN-SM-8801' }]),
        'Seeded demo receiving record', 'demo@local.test', now, 'Posted', 'IDEMP-DEMO-002',
      ],
    ],
    Locations: [
      ['locationId', 'zone', 'rack', 'shelf', 'bin', 'barcode', 'active'],
      ['A-01-01-B01', 'A', '01', '01', 'B01', 'LOC-A0101B01', 'TRUE'],
      ['A-01-02-B01', 'A', '01', '02', 'B01', 'LOC-A0102B01', 'TRUE'],
      ['A-02-01-B02', 'A', '02', '01', 'B02', 'LOC-A0201B02', 'TRUE'],
      ['B-01-01-B01', 'B', '01', '01', 'B01', 'LOC-B0101B01', 'TRUE'],
      ['Q-00-00-HOLD', 'Q', '00', '00', 'HOLD', 'LOC-QH0000', 'TRUE'],
    ],
    Inventory: [
      ['inventoryKey', 'internalSku', 'locationId', 'serialOrLotNo', 'onHandQty', 'reservedQty', 'updatedAt'],
      ['SP-BOSCH-001::A-01-01-B01::LOT-2612A', 'SP-BOSCH-001', 'A-01-01-B01', 'LOT-2612A', '8', '2', now],
      ['SP-SKF-204::A-01-02-B01::NONE', 'SP-SKF-204', 'A-01-02-B01', '', '35', '5', now],
      ['SP-SIEM-309::B-01-01-B01::SN-SM-8801', 'SP-SIEM-309', 'B-01-01-B01', 'SN-SM-8801', '2', '0', now],
      ['SP-FEST-118::A-02-01-B02::NONE', 'SP-FEST-118', 'A-02-01-B02', '', '10', '0', now],
      ['SP-OMRN-512::B-01-01-B01::LOT-OM-2610', 'SP-OMRN-512', 'B-01-01-B01', 'LOT-OM-2610', '1', '0', now],
    ],
    Transactions: [
      ['transactionId', 'idempotencyKey', 'type', 'internalSku', 'qty', 'unit', 'fromLocationId', 'toLocationId', 'serialOrLotNo', 'referenceId', 'reason', 'performedBy', 'confirmedBy', 'timestamp'],
      ['TX-DEMO-001', 'IDEMP-DEMO-001', 'IN', 'SP-BOSCH-001', '8', 'PCS', 'SUPPLIER', 'A-01-01-B01', 'LOT-2612A', 'DOC-DEMO-001', 'Initial seeded receipt', 'demo@local.test', 'demo@local.test', now],
      ['TX-DEMO-002', 'IDEMP-DEMO-002', 'IN', 'SP-SIEM-309', '2', 'PCS', 'SUPPLIER', 'B-01-01-B01', 'SN-SM-8801', 'DOC-DEMO-001', 'Initial seeded receipt', 'demo@local.test', 'demo@local.test', now],
      ['TX-DEMO-003', 'IDEMP-DEMO-003', 'RESERVE', 'SP-BOSCH-001', '2', 'PCS', 'A-01-01-B01', 'A-01-01-B01', 'LOT-2612A', 'WO-2612-04', 'Reserved for Line 2 maintenance', 'demo@local.test', 'demo@local.test', now],
      ['TX-DEMO-004', 'IDEMP-DEMO-004', 'IN', 'SP-SKF-204', '35', 'PCS', 'SUPPLIER', 'A-01-02-B01', '', 'SEED-INIT', 'Opening balance', 'demo@local.test', 'demo@local.test', now],
      ['TX-DEMO-005', 'IDEMP-DEMO-005', 'IN', 'SP-FEST-118', '10', 'PCS', 'SUPPLIER', 'A-02-01-B02', '', 'SEED-INIT', 'Opening balance', 'demo@local.test', 'demo@local.test', now],
      ['TX-DEMO-006', 'IDEMP-DEMO-006', 'IN', 'SP-OMRN-512', '1', 'PCS', 'SUPPLIER', 'B-01-01-B01', 'LOT-OM-2610', 'SEED-INIT', 'Opening balance (low stock demo)', 'demo@local.test', 'demo@local.test', now],
    ],
    Users_Roles: [
      ['userId', 'email', 'displayName', 'role', 'active'],
      ['USR-DEMO-001', 'demo@local.test', 'Demo Operator (Local)', 'Administrator', 'TRUE'],
    ],
    Audit_Logs: [
      ['logId', 'entity', 'entityId', 'action', 'beforeJson', 'afterJson', 'reason', 'userEmail', 'timestamp'],
      ['LOG-DEMO-001', 'System', DEMO_SPREADSHEET_ID, 'DEMO_SEED', '{}', '{"mode":"local-demo"}', 'Initialized Local Demo database in browser storage', 'demo@local.test', now],
    ],
    System_Config: [
      ['key', 'value', 'description', 'updatedAt'],
      ['mode', 'local-demo', 'Running in browser-local demo mode (localStorage)', now],
      ['defaultCurrency', 'THB', 'Default document currency', now],
      ['lowStockAlertEnabled', 'TRUE', 'Highlight items below minStock', now],
    ],
  };
}

export function getDemoSheetValues(): Record<string, string[][]> {
  try {
    const raw = localStorage.getItem(DEMO_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Record<string, string[][]>;
      if (parsed && typeof parsed === 'object' && Array.isArray(parsed.Products)) {
        return parsed;
      }
    }
  } catch {
    // fall back to fresh seed
  }
  const seeded = buildSeededDemoTabs();
  saveDemoSheetValues(seeded);
  return seeded;
}

export function saveDemoSheetValues(tabs: Record<string, string[][]>): void {
  try {
    localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(tabs));
  } catch (err) {
    console.warn('Unable to persist Local Demo data:', err);
  }
}

export function resetDemoDatabase(): Record<string, string[][]> {
  const seeded = buildSeededDemoTabs();
  saveDemoSheetValues(seeded);
  demoFileUrls.clear();
  return seeded;
}

export function appendDemoSheetRows(
  tabName: string,
  rows: Array<Array<string | number | boolean>>
): void {
  if (rows.length === 0) return;
  const tabs = getDemoSheetValues();
  const current = tabs[tabName] ? [...tabs[tabName]] : [];
  const serialized = rows.map((row) =>
    row.map((cell) => {
      if (typeof cell === 'boolean') return cell ? 'TRUE' : 'FALSE';
      if (cell === null || cell === undefined) return '';
      return String(cell);
    })
  );
  tabs[tabName] = [...current, ...serialized];
  saveDemoSheetValues(tabs);
}

export function replaceDemoTabRows(
  tabName: string,
  headers: string[],
  rows: Array<Array<string | number | boolean>>
): void {
  const tabs = getDemoSheetValues();
  const serialized = rows.map((row) =>
    row.map((cell) => {
      if (typeof cell === 'boolean') return cell ? 'TRUE' : 'FALSE';
      if (cell === null || cell === undefined) return '';
      return String(cell);
    })
  );
  tabs[tabName] = [headers, ...serialized];
  saveDemoSheetValues(tabs);
}

export function storeDemoUploadedFile(file: File): {
  id: string;
  name: string;
  webViewLink: string;
  mimeType: string;
} {
  const id = `demo-file-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const blobUrl = URL.createObjectURL(file);
  demoFileUrls.set(id, blobUrl);
  return {
    id,
    name: file.name,
    webViewLink: blobUrl,
    mimeType: file.type || 'application/octet-stream',
  };
}

export function getDemoFileBlobUrl(fileId: string): string {
  const existing = demoFileUrls.get(fileId);
  if (existing) return existing;
  // Return a tiny SVG placeholder for seeded demo document previews
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="520" viewBox="0 0 800 520">
    <rect width="800" height="520" fill="#f8fafc" stroke="#cbd5e1" stroke-width="2"/>
    <text x="40" y="60" font-family="sans-serif" font-size="22" font-weight="bold" fill="#0f172a">Local Demo Document Preview</text>
    <text x="40" y="96" font-family="monospace" font-size="14" fill="#475569">File ID: ${fileId}</text>
    <rect x="40" y="130" width="720" height="1" fill="#cbd5e1"/>
    <text x="40" y="170" font-family="sans-serif" font-size="14" fill="#334155">This document was stored locally in Local Demo Mode.</text>
    <text x="40" y="198" font-family="sans-serif" font-size="14" fill="#334155">Real uploaded files can be previewed during the active browser session.</text>
  </svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

export function createDemoAiExtraction(
  fileName: string,
  documentTypeHint: string
): AiExtractionResponse {
  const today = new Date().toISOString().slice(0, 10);
  const randSuffix = Math.floor(1000 + Math.random() * 9000);
  return {
    header: {
      documentType: documentTypeHint && documentTypeHint !== 'Auto' ? documentTypeHint : 'Tax Invoice',
      supplierName: 'Seri Wathana Industrial Co., Ltd.',
      documentNo: `DEMO-IV-${randSuffix}`,
      documentDate: today,
      deliveryNo: `DEMO-DO-${randSuffix}`,
      customerShipTo: 'Sub-Warehouse B (Special Parts)',
      poNumber: `PO-26-${randSuffix}`,
      currency: 'THB',
      subtotal: 19400,
      discount: 0,
      vat: 1358,
      total: 20758,
      language: 'th+en',
      overallConfidence: 0.87,
      qualityWarnings: [
        `Simulated AI extraction in Local Demo Mode for "${fileName}". Review & edit before confirming.`,
      ],
    },
    lines: [
      {
        lineNo: 1,
        supplierItemCode: '0445110-376',
        description: 'Bosch Fuel Injector Nozzle 0445110',
        brand: 'Bosch',
        model: '0445110',
        documentQuantity: 3,
        unit: 'PCS',
        unitPrice: 3500,
        discount: 0,
        netValue: 10500,
        serialOrLotNo: `LOT-DEMO-${randSuffix}`,
        confidence: 0.96,
        reviewFlag: false,
        reviewReason: '',
      },
      {
        lineNo: 2,
        supplierItemCode: '6204-2Z/C3',
        description: 'SKF Deep Groove Ball Bearing 6204-2Z (Box of 10)',
        brand: 'SKF',
        model: '6204-2Z',
        documentQuantity: 2,
        unit: 'BOX',
        unitPrice: 1200,
        discount: 0,
        netValue: 2400,
        serialOrLotNo: '',
        confidence: 0.91,
        reviewFlag: false,
        reviewReason: '',
      },
      {
        lineNo: 3,
        supplierItemCode: 'SW-M12-PROX',
        description: 'Siemens Proximity Sensor Inductive M12',
        brand: 'Siemens',
        model: '3RG4012',
        documentQuantity: 2,
        unit: 'PCS',
        unitPrice: 3250,
        discount: 0,
        netValue: 6500,
        serialOrLotNo: `SN-DEMO-${randSuffix}`,
        confidence: 0.72,
        reviewFlag: true,
        reviewReason: 'Demo check: low AI confidence (72%) — please verify quantity and serial number',
      },
    ],
  };
}
