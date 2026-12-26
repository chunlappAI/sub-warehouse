import {
  AuditLogRecord,
  DocumentLineRecord,
  DocumentRecord,
  DocumentStatus,
  InventoryRecord,
  LocationRecord,
  ProductRecord,
  ReceivingRecord,
  SupplierRecord,
  SupplierSkuMapping,
  SystemConfigRecord,
  TransactionRecord,
  TransactionType,
  UserRole,
  UserRoleRecord,
  WorkspaceConnection,
  WorkspaceDatabase,
} from '../types';
import {
  appendDemoSheetRows,
  getDemoConnection,
  getDemoFileBlobUrl,
  getDemoSheetValues,
  isDemoToken,
  replaceDemoTabRows,
  storeDemoUploadedFile,
} from './demoWorkspace';

export class WorkspaceAuthError extends Error {
  constructor(message = 'Google session expired. Please sign in again.') {
    super(message);
    this.name = 'WorkspaceAuthError';
  }
}

export const DEFAULT_SPREADSHEET_NAME = 'Special Parts Inventory Database';
export const DEFAULT_DRIVE_FOLDER_NAME = 'Special Parts Documents';

export const SHEET_SCHEMAS: Record<string, string[]> = {
  Products: [
    'internalSku',
    'description',
    'brand',
    'model',
    'baseUnit',
    'barcode',
    'serialLotControl',
    'minStock',
    'active',
  ],
  Suppliers: [
    'supplierId',
    'supplierName',
    'contact',
    'documentProfileNotes',
    'active',
  ],
  Supplier_SKU_Mapping: [
    'mappingId',
    'supplierId',
    'supplierItemCode',
    'internalSku',
    'descriptionReference',
    'supplierUnit',
    'conversionFactor',
    'effectiveDate',
    'approvedBy',
  ],
  Documents: [
    'documentId',
    'documentType',
    'supplierId',
    'supplierName',
    'documentNo',
    'documentDate',
    'deliveryNo',
    'customerShipTo',
    'poNumber',
    'currency',
    'subtotal',
    'discount',
    'vat',
    'total',
    'driveFileId',
    'driveUrl',
    'fileName',
    'fileMimeType',
    'fileHash',
    'status',
    'uploadedBy',
    'uploadedAt',
    'postedAt',
    'aiOverallConfidence',
    'aiQualityWarnings',
    'aiFieldsTotal',
    'aiFieldsUnchanged',
  ],
  Document_Lines: [
    'documentLineId',
    'documentId',
    'lineNo',
    'supplierItemCode',
    'internalSku',
    'description',
    'brand',
    'model',
    'documentQty',
    'unit',
    'conversionFactor',
    'unitPrice',
    'discount',
    'netValue',
    'serialOrLotNo',
    'aiConfidence',
    'reviewFlag',
    'reviewReason',
    'rawAiJson',
  ],
  Receiving: [
    'receivingId',
    'documentId',
    'documentLineId',
    'internalSku',
    'documentQtyBase',
    'actualQtyBase',
    'acceptedQtyBase',
    'damagedQtyBase',
    'varianceQtyBase',
    'serialOrLotNo',
    'allocationsJson',
    'notes',
    'confirmedBy',
    'confirmedAt',
    'postedStatus',
    'idempotencyKey',
  ],
  Locations: [
    'locationId',
    'zone',
    'rack',
    'shelf',
    'bin',
    'barcode',
    'active',
  ],
  Inventory: [
    'inventoryKey',
    'internalSku',
    'locationId',
    'serialOrLotNo',
    'onHandQty',
    'reservedQty',
    'updatedAt',
  ],
  Transactions: [
    'transactionId',
    'idempotencyKey',
    'type',
    'internalSku',
    'qty',
    'unit',
    'fromLocationId',
    'toLocationId',
    'serialOrLotNo',
    'referenceId',
    'reason',
    'performedBy',
    'confirmedBy',
    'timestamp',
  ],
  Users_Roles: [
    'userId',
    'email',
    'displayName',
    'role',
    'active',
  ],
  Audit_Logs: [
    'logId',
    'entity',
    'entityId',
    'action',
    'beforeJson',
    'afterJson',
    'reason',
    'userEmail',
    'timestamp',
  ],
  System_Config: [
    'key',
    'value',
    'description',
    'updatedAt',
  ],
};

export const TAB_NAMES = Object.keys(SHEET_SCHEMAS);

async function googleFetch(url: string, token: string, init: RequestInit = {}): Promise<Response> {
  const res = await fetch(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(init.headers || {}),
    },
  });
  if (res.status === 401) {
    throw new WorkspaceAuthError('Google Workspace session expired (401). Please sign in again.');
  }
  return res;
}

async function googleJson<T>(url: string, token: string, init: RequestInit = {}): Promise<T> {
  const res = await googleFetch(url, token, init);
  const text = await res.text();
  if (!res.ok) {
    let msg = `Google API error (${res.status})`;
    try {
      const errObj = JSON.parse(text);
      msg = errObj?.error?.message || msg;
    } catch {
      if (text) msg = text.slice(0, 200);
    }
    throw new Error(msg);
  }
  return text ? (JSON.parse(text) as T) : ({} as T);
}

const CONNECTION_STORAGE_KEY = 'spims_workspace_connection_v1';

export function getSavedConnection(userEmail: string): WorkspaceConnection | null {
  try {
    const raw = localStorage.getItem(`${CONNECTION_STORAGE_KEY}_${userEmail.toLowerCase()}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as WorkspaceConnection;
    if (parsed?.spreadsheetId) return parsed;
  } catch {
    // ignore corrupted cache
  }
  return null;
}

export function saveConnection(userEmail: string, conn: WorkspaceConnection | null) {
  try {
    const key = `${CONNECTION_STORAGE_KEY}_${userEmail.toLowerCase()}`;
    if (!conn) {
      localStorage.removeItem(key);
    } else {
      localStorage.setItem(key, JSON.stringify(conn));
    }
  } catch {
    // ignore storage failures
  }
}

export async function discoverWorkspaceInDrive(token: string): Promise<WorkspaceConnection | null> {
  if (isDemoToken(token)) {
    return getDemoConnection();
  }
  const sheetQuery = encodeURIComponent(
    `name='${DEFAULT_SPREADSHEET_NAME}' and mimeType='application/vnd.google-apps.spreadsheet' and trashed=false`
  );
  const folderQuery = encodeURIComponent(
    `name='${DEFAULT_DRIVE_FOLDER_NAME}' and mimeType='application/vnd.google-apps.folder' and trashed=false`
  );

  const [sheetsRes, foldersRes] = await Promise.all([
    googleJson<{ files?: Array<{ id: string; name: string; webViewLink?: string }> }>(
      `https://www.googleapis.com/drive/v3/files?q=${sheetQuery}&fields=files(id,name,webViewLink)&orderBy=modifiedTime desc`,
      token
    ),
    googleJson<{ files?: Array<{ id: string; name: string; webViewLink?: string }> }>(
      `https://www.googleapis.com/drive/v3/files?q=${folderQuery}&fields=files(id,name,webViewLink)&orderBy=modifiedTime desc`,
      token
    ),
  ]);

  const sheetFile = sheetsRes.files?.[0];
  if (!sheetFile) return null;

  let folderFile = foldersRes.files?.[0];
  if (!folderFile) {
    folderFile = await createDriveFolder(token, DEFAULT_DRIVE_FOLDER_NAME);
  }

  return {
    spreadsheetId: sheetFile.id,
    spreadsheetName: sheetFile.name,
    spreadsheetUrl: sheetFile.webViewLink || `https://docs.google.com/spreadsheets/d/${sheetFile.id}`,
    driveFolderId: folderFile.id,
    driveFolderName: folderFile.name,
    driveFolderUrl: folderFile.webViewLink || `https://drive.google.com/drive/folders/${folderFile.id}`,
  };
}

export async function createDriveFolder(
  token: string,
  name: string
): Promise<{ id: string; name: string; webViewLink?: string }> {
  return googleJson<{ id: string; name: string; webViewLink?: string }>(
    'https://www.googleapis.com/drive/v3/files?fields=id,name,webViewLink',
    token,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name,
        mimeType: 'application/vnd.google-apps.folder',
      }),
    }
  );
}

export async function createWorkspaceResources(
  token: string,
  userEmail: string,
  displayName: string
): Promise<WorkspaceConnection> {
  if (isDemoToken(token)) {
    return getDemoConnection();
  }
  const folder = await createDriveFolder(token, DEFAULT_DRIVE_FOLDER_NAME);

  const createdSheet = await googleJson<{
    spreadsheetId: string;
    spreadsheetUrl: string;
    properties?: { title?: string };
  }>('https://sheets.googleapis.com/v4/spreadsheets', token, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      properties: { title: DEFAULT_SPREADSHEET_NAME },
      sheets: TAB_NAMES.map((title) => ({
        properties: {
          title,
          gridProperties: { frozenRowCount: 1 },
        },
      })),
    }),
  });

  const now = new Date().toISOString();
  const initialUserRow = [
    'USR-0001',
    userEmail,
    displayName || userEmail.split('@')[0],
    'Administrator',
    'TRUE',
  ];

  const initialConfigRows = [
    ['ALLOWED_UNITS', 'PCS,SET,BOX,PAIR,PACK,ROLL,KIT', 'Supported standard inventory units', now],
    ['STAFF_SELF_POST', 'TRUE', 'Operators can confirm and post receiving directly', now],
    ['ALLOW_MULTI_BIN_SKU', 'TRUE', 'One SKU can be stored across multiple bins', now],
    ['ALLOW_MULTI_SKU_BIN', 'TRUE', 'One bin can hold multiple SKUs', now],
    ['SERIAL_LOT_ENABLED', 'TRUE', 'Track Serial or Lot numbers on controlled items', now],
    ['DUPLICATE_DOC_BLOCK', 'TRUE', 'Warn and block duplicate Supplier+DocType+DocNo or file hash', now],
  ];

  const data = TAB_NAMES.map((tab) => {
    const values: string[][] = [SHEET_SCHEMAS[tab]];
    if (tab === 'Users_Roles') values.push(initialUserRow);
    if (tab === 'System_Config') values.push(...initialConfigRows);
    return {
      range: `'${tab}'!A1`,
      values,
    };
  });

  await googleJson(
    `https://sheets.googleapis.com/v4/spreadsheets/${createdSheet.spreadsheetId}/values:batchUpdate`,
    token,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        valueInputOption: 'RAW',
        data,
      }),
    }
  );

  return {
    spreadsheetId: createdSheet.spreadsheetId,
    spreadsheetName: createdSheet.properties?.title || DEFAULT_SPREADSHEET_NAME,
    spreadsheetUrl: createdSheet.spreadsheetUrl,
    driveFolderId: folder.id,
    driveFolderName: folder.name,
    driveFolderUrl: folder.webViewLink || `https://drive.google.com/drive/folders/${folder.id}`,
  };
}

export async function connectExistingSpreadsheet(
  token: string,
  rawInput: string,
  userEmail: string,
  displayName: string
): Promise<WorkspaceConnection> {
  if (isDemoToken(token)) {
    return getDemoConnection();
  }
  // Support pasting full Google Sheets URL or raw spreadsheetId
  const match = rawInput.trim().match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
  const spreadsheetId = match ? match[1] : rawInput.trim();
  if (!spreadsheetId) {
    throw new Error('Please enter a valid Google Spreadsheet ID or URL.');
  }

  const meta = await googleJson<{
    spreadsheetId: string;
    spreadsheetUrl: string;
    properties?: { title?: string };
    sheets?: Array<{ properties?: { title?: string } }>;
  }>(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}?fields=spreadsheetId,spreadsheetUrl,properties.title,sheets.properties.title`,
    token
  );

  const existingTabs = new Set((meta.sheets || []).map((s) => s.properties?.title || ''));
  const missingTabs = TAB_NAMES.filter((t) => !existingTabs.has(t));

  if (missingTabs.length > 0) {
    await googleJson(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}:batchUpdate`,
      token,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          requests: missingTabs.map((title) => ({
            addSheet: {
              properties: { title, gridProperties: { frozenRowCount: 1 } },
            },
          })),
        }),
      }
    );

    const now = new Date().toISOString();
    const headerPayload = missingTabs.map((tab) => {
      const values: string[][] = [SHEET_SCHEMAS[tab]];
      if (tab === 'Users_Roles') {
        values.push(['USR-0001', userEmail, displayName || userEmail.split('@')[0], 'Administrator', 'TRUE']);
      }
      if (tab === 'System_Config') {
        values.push(['STAFF_SELF_POST', 'TRUE', 'Operators can confirm and post receiving directly', now]);
      }
      return { range: `'${tab}'!A1`, values };
    });

    await googleJson(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values:batchUpdate`,
      token,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ valueInputOption: 'RAW', data: headerPayload }),
      }
    );
  }

  // Ensure Drive folder exists
  const folderQuery = encodeURIComponent(
    `name='${DEFAULT_DRIVE_FOLDER_NAME}' and mimeType='application/vnd.google-apps.folder' and trashed=false`
  );
  const foldersRes = await googleJson<{ files?: Array<{ id: string; name: string; webViewLink?: string }> }>(
    `https://www.googleapis.com/drive/v3/files?q=${folderQuery}&fields=files(id,name,webViewLink)`,
    token
  );
  const folder = foldersRes.files?.[0] || (await createDriveFolder(token, DEFAULT_DRIVE_FOLDER_NAME));

  return {
    spreadsheetId: meta.spreadsheetId,
    spreadsheetName: meta.properties?.title || 'Connected Spreadsheet',
    spreadsheetUrl: meta.spreadsheetUrl || `https://docs.google.com/spreadsheets/d/${meta.spreadsheetId}`,
    driveFolderId: folder.id,
    driveFolderName: folder.name,
    driveFolderUrl: folder.webViewLink || `https://drive.google.com/drive/folders/${folder.id}`,
  };
}

function parseBool(v: unknown, defaultValue = false): boolean {
  if (typeof v === 'boolean') return v;
  if (typeof v === 'string') {
    const s = v.trim().toUpperCase();
    if (s === 'TRUE' || s === 'YES' || s === '1') return true;
    if (s === 'FALSE' || s === 'NO' || s === '0') return false;
  }
  return defaultValue;
}

function parseNum(v: unknown, fallback = 0): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function rowsToObjects(rows: string[][] | undefined, expectedHeaders: string[]): Array<Record<string, string>> {
  if (!rows || rows.length <= 1) return [];
  const headerRow = rows[0].map((h) => (h || '').trim());
  const headers = headerRow.length > 0 ? headerRow : expectedHeaders;
  return rows
    .slice(1)
    .filter((row) => row.some((cell) => cell !== undefined && String(cell).trim() !== ''))
    .map((row) => {
      const obj: Record<string, string> = {};
      headers.forEach((key, idx) => {
        obj[key] = row[idx] !== undefined ? String(row[idx]) : '';
      });
      return obj;
    });
}

export async function loadDatabase(token: string, spreadsheetId: string): Promise<WorkspaceDatabase> {
  const byTab: Record<string, string[][]> = {};
  if (isDemoToken(token)) {
    Object.assign(byTab, getDemoSheetValues());
  } else {
    const rangesParams = TAB_NAMES.map((t) => `ranges=${encodeURIComponent(`'${t}'!A1:AZ`)}`).join('&');
    const res = await googleJson<{
      valueRanges?: Array<{ range: string; values?: string[][] }>;
    }>(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values:batchGet?${rangesParams}`,
      token
    );

    (res.valueRanges || []).forEach((vr, index) => {
      const tabName = TAB_NAMES[index];
      byTab[tabName] = vr.values || [];
    });
  }

  const products: ProductRecord[] = rowsToObjects(byTab.Products, SHEET_SCHEMAS.Products).map((r) => ({
    internalSku: r.internalSku || '',
    description: r.description || '',
    brand: r.brand || '',
    model: r.model || '',
    baseUnit: (r.baseUnit || 'PCS').toUpperCase(),
    barcode: r.barcode || '',
    serialLotControl: parseBool(r.serialLotControl, false),
    minStock: parseNum(r.minStock, 0),
    active: parseBool(r.active, true),
  }));

  const suppliers: SupplierRecord[] = rowsToObjects(byTab.Suppliers, SHEET_SCHEMAS.Suppliers).map((r) => ({
    supplierId: r.supplierId || '',
    supplierName: r.supplierName || '',
    contact: r.contact || '',
    documentProfileNotes: r.documentProfileNotes || '',
    active: parseBool(r.active, true),
  }));

  const mappings: SupplierSkuMapping[] = rowsToObjects(
    byTab.Supplier_SKU_Mapping,
    SHEET_SCHEMAS.Supplier_SKU_Mapping
  ).map((r) => ({
    mappingId: r.mappingId || '',
    supplierId: r.supplierId || '',
    supplierItemCode: r.supplierItemCode || '',
    internalSku: r.internalSku || '',
    descriptionReference: r.descriptionReference || '',
    supplierUnit: (r.supplierUnit || 'PCS').toUpperCase(),
    conversionFactor: Math.max(0.0001, parseNum(r.conversionFactor, 1)),
    effectiveDate: r.effectiveDate || '',
    approvedBy: r.approvedBy || '',
  }));

  const documents: DocumentRecord[] = rowsToObjects(byTab.Documents, SHEET_SCHEMAS.Documents).map((r) => ({
    documentId: r.documentId || '',
    documentType: r.documentType || 'Invoice',
    supplierId: r.supplierId || '',
    supplierName: r.supplierName || '',
    documentNo: r.documentNo || '',
    documentDate: r.documentDate || '',
    deliveryNo: r.deliveryNo || '',
    customerShipTo: r.customerShipTo || '',
    poNumber: r.poNumber || '',
    currency: r.currency || 'THB',
    subtotal: parseNum(r.subtotal, 0),
    discount: parseNum(r.discount, 0),
    vat: parseNum(r.vat, 0),
    total: parseNum(r.total, 0),
    driveFileId: r.driveFileId || '',
    driveUrl: r.driveUrl || '',
    fileName: r.fileName || '',
    fileMimeType: r.fileMimeType || '',
    fileHash: r.fileHash || '',
    status: (r.status as DocumentStatus) || 'Pending Review',
    uploadedBy: r.uploadedBy || '',
    uploadedAt: r.uploadedAt || '',
    postedAt: r.postedAt || '',
    aiOverallConfidence: parseNum(r.aiOverallConfidence, 0),
    aiQualityWarnings: r.aiQualityWarnings || '',
    aiFieldsTotal: parseNum(r.aiFieldsTotal, 0),
    aiFieldsUnchanged: parseNum(r.aiFieldsUnchanged, 0),
  }));

  const documentLines: DocumentLineRecord[] = rowsToObjects(
    byTab.Document_Lines,
    SHEET_SCHEMAS.Document_Lines
  ).map((r) => ({
    documentLineId: r.documentLineId || '',
    documentId: r.documentId || '',
    lineNo: parseNum(r.lineNo, 1),
    supplierItemCode: r.supplierItemCode || '',
    internalSku: r.internalSku || '',
    description: r.description || '',
    brand: r.brand || '',
    model: r.model || '',
    documentQty: parseNum(r.documentQty, 0),
    unit: (r.unit || 'PCS').toUpperCase(),
    conversionFactor: Math.max(0.0001, parseNum(r.conversionFactor, 1)),
    unitPrice: parseNum(r.unitPrice, 0),
    discount: parseNum(r.discount, 0),
    netValue: parseNum(r.netValue, 0),
    serialOrLotNo: r.serialOrLotNo || '',
    aiConfidence: parseNum(r.aiConfidence, 0),
    reviewFlag: parseBool(r.reviewFlag, false),
    reviewReason: r.reviewReason || '',
    rawAiJson: r.rawAiJson || '',
  }));

  const receivings: ReceivingRecord[] = rowsToObjects(byTab.Receiving, SHEET_SCHEMAS.Receiving).map((r) => ({
    receivingId: r.receivingId || '',
    documentId: r.documentId || '',
    documentLineId: r.documentLineId || '',
    internalSku: r.internalSku || '',
    documentQtyBase: parseNum(r.documentQtyBase, 0),
    actualQtyBase: parseNum(r.actualQtyBase, 0),
    acceptedQtyBase: parseNum(r.acceptedQtyBase, 0),
    damagedQtyBase: parseNum(r.damagedQtyBase, 0),
    varianceQtyBase: parseNum(r.varianceQtyBase, 0),
    serialOrLotNo: r.serialOrLotNo || '',
    allocationsJson: r.allocationsJson || '[]',
    notes: r.notes || '',
    confirmedBy: r.confirmedBy || '',
    confirmedAt: r.confirmedAt || '',
    postedStatus: (r.postedStatus as 'Pending' | 'Posted' | 'Rejected') || 'Pending',
    idempotencyKey: r.idempotencyKey || '',
  }));

  const locations: LocationRecord[] = rowsToObjects(byTab.Locations, SHEET_SCHEMAS.Locations).map((r) => ({
    locationId: r.locationId || '',
    zone: r.zone || '',
    rack: r.rack || '',
    shelf: r.shelf || '',
    bin: r.bin || '',
    barcode: r.barcode || '',
    active: parseBool(r.active, true),
  }));

  const inventory: InventoryRecord[] = rowsToObjects(byTab.Inventory, SHEET_SCHEMAS.Inventory).map((r) => ({
    inventoryKey: r.inventoryKey || '',
    internalSku: r.internalSku || '',
    locationId: r.locationId || '',
    serialOrLotNo: r.serialOrLotNo || '',
    onHandQty: parseNum(r.onHandQty, 0),
    reservedQty: parseNum(r.reservedQty, 0),
    updatedAt: r.updatedAt || '',
  }));

  const transactions: TransactionRecord[] = rowsToObjects(
    byTab.Transactions,
    SHEET_SCHEMAS.Transactions
  ).map((r) => ({
    transactionId: r.transactionId || '',
    idempotencyKey: r.idempotencyKey || '',
    type: (r.type as TransactionType) || 'IN',
    internalSku: r.internalSku || '',
    qty: parseNum(r.qty, 0),
    unit: (r.unit || 'PCS').toUpperCase(),
    fromLocationId: r.fromLocationId || '',
    toLocationId: r.toLocationId || '',
    serialOrLotNo: r.serialOrLotNo || '',
    referenceId: r.referenceId || '',
    reason: r.reason || '',
    performedBy: r.performedBy || '',
    confirmedBy: r.confirmedBy || '',
    timestamp: r.timestamp || '',
  }));

  const usersRoles: UserRoleRecord[] = rowsToObjects(byTab.Users_Roles, SHEET_SCHEMAS.Users_Roles).map((r) => ({
    userId: r.userId || '',
    email: r.email || '',
    displayName: r.displayName || '',
    role: (r.role as UserRole) || 'Operator / Receiver',
    active: parseBool(r.active, true),
  }));

  const auditLogs: AuditLogRecord[] = rowsToObjects(byTab.Audit_Logs, SHEET_SCHEMAS.Audit_Logs).map((r) => ({
    logId: r.logId || '',
    entity: r.entity || '',
    entityId: r.entityId || '',
    action: r.action || '',
    beforeJson: r.beforeJson || '',
    afterJson: r.afterJson || '',
    reason: r.reason || '',
    userEmail: r.userEmail || '',
    timestamp: r.timestamp || '',
  }));

  const systemConfig: SystemConfigRecord[] = rowsToObjects(
    byTab.System_Config,
    SHEET_SCHEMAS.System_Config
  ).map((r) => ({
    key: r.key || '',
    value: r.value || '',
    description: r.description || '',
    updatedAt: r.updatedAt || '',
  }));

  const dedupeByKey = <T,>(
    items: T[],
    getKey: (item: T) => string,
    prefer?: (existing: T, incoming: T) => T
  ): T[] => {
    const map = new Map<string, T>();
    for (const item of items) {
      const k = getKey(item).trim();
      if (!k) continue;
      const prev = map.get(k);
      map.set(k, prev ? (prefer ? prefer(prev, item) : item) : item);
    }
    return Array.from(map.values());
  };

  const docStatusRank = (status: DocumentStatus): number => {
    if (status === 'Posted') return 4;
    if (status === 'Rejected') return 3;
    if (status === 'Confirmed') return 2;
    return 1;
  };

  return {
    products: dedupeByKey(products, (p) => p.internalSku),
    suppliers: dedupeByKey(suppliers, (s) => s.supplierId),
    mappings: dedupeByKey(mappings, (m) => m.mappingId),
    locations: dedupeByKey(locations, (l) => l.locationId),
    documents: dedupeByKey(documents, (d) => d.documentId, (prev, next) =>
      docStatusRank(next.status) >= docStatusRank(prev.status) ? next : prev
    ),
    documentLines: dedupeByKey(documentLines, (l) => l.documentLineId),
    receivings: dedupeByKey(receivings, (r) => r.receivingId),
    inventory: dedupeByKey(inventory, (i) => i.inventoryKey),
    transactions: dedupeByKey(transactions, (t) => t.transactionId),
    usersRoles: dedupeByKey(usersRoles, (u) => u.userId || u.email),
    auditLogs: dedupeByKey(auditLogs, (a) => a.logId),
    systemConfig: dedupeByKey(systemConfig, (c) => c.key),
  };
}

export async function appendSheetRows(
  token: string,
  spreadsheetId: string,
  tabName: string,
  rows: Array<Array<string | number | boolean>>
): Promise<void> {
  if (rows.length === 0) return;
  if (isDemoToken(token)) {
    appendDemoSheetRows(tabName, rows);
    return;
  }
  const serialized = rows.map((row) =>
    row.map((cell) => {
      if (typeof cell === 'boolean') return cell ? 'TRUE' : 'FALSE';
      if (cell === null || cell === undefined) return '';
      return String(cell);
    })
  );
  await googleJson(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(`'${tabName}'!A1`)}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`,
    token,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ values: serialized }),
    }
  );
}

export async function replaceTabRows(
  token: string,
  spreadsheetId: string,
  tabName: string,
  rows: Array<Array<string | number | boolean>>
): Promise<void> {
  const headers = SHEET_SCHEMAS[tabName];
  if (!headers) throw new Error(`Unknown sheet tab: ${tabName}`);
  if (isDemoToken(token)) {
    replaceDemoTabRows(tabName, headers, rows);
    return;
  }

  await googleJson(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(`'${tabName}'!A1:AZ`)}:clear`,
    token,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    }
  );

  const values = [
    headers,
    ...rows.map((row) =>
      row.map((cell) => {
        if (typeof cell === 'boolean') return cell ? 'TRUE' : 'FALSE';
        if (cell === null || cell === undefined) return '';
        return String(cell);
      })
    ),
  ];

  await googleJson(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(`'${tabName}'!A1`)}?valueInputOption=RAW`,
    token,
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ values }),
    }
  );
}

export function serializeProduct(p: ProductRecord): Array<string | number | boolean> {
  return [
    p.internalSku,
    p.description,
    p.brand,
    p.model,
    p.baseUnit,
    p.barcode,
    p.serialLotControl,
    p.minStock,
    p.active,
  ];
}

export function serializeSupplier(s: SupplierRecord): Array<string | number | boolean> {
  return [s.supplierId, s.supplierName, s.contact, s.documentProfileNotes, s.active];
}

export function serializeMapping(m: SupplierSkuMapping): Array<string | number | boolean> {
  return [
    m.mappingId,
    m.supplierId,
    m.supplierItemCode,
    m.internalSku,
    m.descriptionReference,
    m.supplierUnit,
    m.conversionFactor,
    m.effectiveDate,
    m.approvedBy,
  ];
}

export function serializeLocation(l: LocationRecord): Array<string | number | boolean> {
  return [l.locationId, l.zone, l.rack, l.shelf, l.bin, l.barcode, l.active];
}

export function serializeDocument(d: DocumentRecord): Array<string | number | boolean> {
  return [
    d.documentId,
    d.documentType,
    d.supplierId,
    d.supplierName,
    d.documentNo,
    d.documentDate,
    d.deliveryNo,
    d.customerShipTo,
    d.poNumber,
    d.currency,
    d.subtotal,
    d.discount,
    d.vat,
    d.total,
    d.driveFileId,
    d.driveUrl,
    d.fileName,
    d.fileMimeType,
    d.fileHash,
    d.status,
    d.uploadedBy,
    d.uploadedAt,
    d.postedAt,
    d.aiOverallConfidence,
    d.aiQualityWarnings,
    d.aiFieldsTotal,
    d.aiFieldsUnchanged,
  ];
}

export function serializeDocumentLine(l: DocumentLineRecord): Array<string | number | boolean> {
  return [
    l.documentLineId,
    l.documentId,
    l.lineNo,
    l.supplierItemCode,
    l.internalSku,
    l.description,
    l.brand,
    l.model,
    l.documentQty,
    l.unit,
    l.conversionFactor,
    l.unitPrice,
    l.discount,
    l.netValue,
    l.serialOrLotNo,
    l.aiConfidence,
    l.reviewFlag,
    l.reviewReason,
    l.rawAiJson,
  ];
}

export function serializeReceiving(r: ReceivingRecord): Array<string | number | boolean> {
  return [
    r.receivingId,
    r.documentId,
    r.documentLineId,
    r.internalSku,
    r.documentQtyBase,
    r.actualQtyBase,
    r.acceptedQtyBase,
    r.damagedQtyBase,
    r.varianceQtyBase,
    r.serialOrLotNo,
    r.allocationsJson,
    r.notes,
    r.confirmedBy,
    r.confirmedAt,
    r.postedStatus,
    r.idempotencyKey,
  ];
}

export function serializeInventory(inv: InventoryRecord): Array<string | number | boolean> {
  return [
    inv.inventoryKey,
    inv.internalSku,
    inv.locationId,
    inv.serialOrLotNo,
    inv.onHandQty,
    inv.reservedQty,
    inv.updatedAt,
  ];
}

export function serializeTransaction(t: TransactionRecord): Array<string | number | boolean> {
  return [
    t.transactionId,
    t.idempotencyKey,
    t.type,
    t.internalSku,
    t.qty,
    t.unit,
    t.fromLocationId,
    t.toLocationId,
    t.serialOrLotNo,
    t.referenceId,
    t.reason,
    t.performedBy,
    t.confirmedBy,
    t.timestamp,
  ];
}

export function serializeUserRole(u: UserRoleRecord): Array<string | number | boolean> {
  return [u.userId, u.email, u.displayName, u.role, u.active];
}

export function serializeAuditLog(a: AuditLogRecord): Array<string | number | boolean> {
  return [
    a.logId,
    a.entity,
    a.entityId,
    a.action,
    a.beforeJson,
    a.afterJson,
    a.reason,
    a.userEmail,
    a.timestamp,
  ];
}

export async function uploadFileToDrive(
  token: string,
  folderId: string,
  file: File,
  customName?: string
): Promise<{ id: string; name: string; webViewLink: string; mimeType: string }> {
  if (isDemoToken(token)) {
    return storeDemoUploadedFile(file);
  }
  const metadata = {
    name: customName || file.name,
    parents: folderId ? [folderId] : undefined,
    mimeType: file.type || 'application/octet-stream',
  };

  const boundary = `spims_boundary_${Date.now()}`;
  const metadataPart =
    `--${boundary}\r\n` +
    `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
    `${JSON.stringify(metadata)}\r\n` +
    `--${boundary}\r\n` +
    `Content-Type: ${file.type || 'application/octet-stream'}\r\n\r\n`;
  const closingPart = `\r\n--${boundary}--`;

  const fileBytes = await file.arrayBuffer();
  const encoder = new TextEncoder();
  const body = new Blob([encoder.encode(metadataPart), fileBytes, encoder.encode(closingPart)], {
    type: `multipart/related; boundary=${boundary}`,
  });

  const uploaded = await googleJson<{
    id: string;
    name: string;
    webViewLink?: string;
    mimeType?: string;
  }>(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,webViewLink,mimeType',
    token,
    {
      method: 'POST',
      headers: {
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body,
    }
  );

  return {
    id: uploaded.id,
    name: uploaded.name,
    webViewLink: uploaded.webViewLink || `https://drive.google.com/file/d/${uploaded.id}/view`,
    mimeType: uploaded.mimeType || file.type,
  };
}

export async function fetchDriveFileBlobUrl(token: string, fileId: string): Promise<string> {
  if (isDemoToken(token)) {
    return getDemoFileBlobUrl(fileId);
  }
  const res = await googleFetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`,
    token
  );
  if (!res.ok) {
    throw new Error(`Unable to fetch document preview from Google Drive (${res.status}).`);
  }
  const blob = await res.blob();
  return URL.createObjectURL(blob);
}
