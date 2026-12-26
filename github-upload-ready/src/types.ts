export type UserRole = 'Administrator' | 'Reviewer / Supervisor' | 'Operator / Receiver';

export type DocumentStatus =
  | 'Uploaded'
  | 'Processing'
  | 'Pending Review'
  | 'Needs Correction'
  | 'Confirmed'
  | 'Posting'
  | 'Posted'
  | 'Rejected'
  | 'Failed';

export type TransactionType =
  | 'IN'
  | 'OUT'
  | 'MOVE'
  | 'ADJUST'
  | 'RESERVE'
  | 'RELEASE'
  | 'RETURN_VENDOR'
  | 'RETURN_CUSTOMER'
  | 'REVERSAL';

export interface ProductRecord {
  internalSku: string;
  description: string;
  brand: string;
  model: string;
  baseUnit: string;
  barcode: string;
  serialLotControl: boolean;
  minStock: number;
  active: boolean;
}

export interface SupplierRecord {
  supplierId: string;
  supplierName: string;
  contact: string;
  documentProfileNotes: string;
  active: boolean;
}

export interface SupplierSkuMapping {
  mappingId: string;
  supplierId: string;
  supplierItemCode: string;
  internalSku: string;
  descriptionReference: string;
  supplierUnit: string;
  conversionFactor: number; // 1 supplierUnit = conversionFactor baseUnits (e.g. 1 BOX = 10 PCS)
  effectiveDate: string;
  approvedBy: string;
}

export interface LocationRecord {
  locationId: string;
  zone: string;
  rack: string;
  shelf: string;
  bin: string;
  barcode: string;
  active: boolean;
}

export interface DocumentRecord {
  documentId: string;
  documentType: string;
  supplierId: string;
  supplierName: string;
  documentNo: string;
  documentDate: string;
  deliveryNo: string;
  customerShipTo: string;
  poNumber: string;
  currency: string;
  subtotal: number;
  discount: number;
  vat: number;
  total: number;
  driveFileId: string;
  driveUrl: string;
  fileName: string;
  fileMimeType: string;
  fileHash: string;
  status: DocumentStatus;
  uploadedBy: string;
  uploadedAt: string;
  postedAt: string;
  aiOverallConfidence: number;
  aiQualityWarnings: string;
  aiFieldsTotal: number;
  aiFieldsUnchanged: number;
}

export interface DocumentLineRecord {
  documentLineId: string;
  documentId: string;
  lineNo: number;
  supplierItemCode: string;
  internalSku: string;
  description: string;
  brand: string;
  model: string;
  documentQty: number;
  unit: string;
  conversionFactor: number;
  unitPrice: number;
  discount: number;
  netValue: number;
  serialOrLotNo: string;
  aiConfidence: number;
  reviewFlag: boolean;
  reviewReason: string;
  rawAiJson: string;
}

export interface ReceivingAllocation {
  locationId: string;
  quantity: number;
  serialOrLotNo?: string;
}

export interface ReceivingRecord {
  receivingId: string;
  documentId: string;
  documentLineId: string;
  internalSku: string;
  documentQtyBase: number;
  actualQtyBase: number;
  acceptedQtyBase: number;
  damagedQtyBase: number;
  varianceQtyBase: number; // actual - document (shortage < 0, over > 0)
  serialOrLotNo: string;
  allocationsJson: string; // JSON array of ReceivingAllocation
  notes: string;
  confirmedBy: string;
  confirmedAt: string;
  postedStatus: 'Pending' | 'Posted' | 'Rejected';
  idempotencyKey: string;
}

export interface InventoryRecord {
  inventoryKey: string; // `${internalSku}::${locationId}::${serialOrLotNo || 'NONE'}`
  internalSku: string;
  locationId: string;
  serialOrLotNo: string;
  onHandQty: number;
  reservedQty: number;
  updatedAt: string;
}

export interface TransactionRecord {
  transactionId: string;
  idempotencyKey: string;
  type: TransactionType;
  internalSku: string;
  qty: number; // signed delta on target/source as appropriate, or positive magnitude with type semantics
  unit: string;
  fromLocationId: string;
  toLocationId: string;
  serialOrLotNo: string;
  referenceId: string; // Document ID / Receiving ID / Original Transaction ID
  reason: string;
  performedBy: string;
  confirmedBy: string;
  timestamp: string;
}

export interface UserRoleRecord {
  userId: string;
  email: string;
  displayName: string;
  role: UserRole;
  active: boolean;
}

export interface AuditLogRecord {
  logId: string;
  entity: string;
  entityId: string;
  action: string;
  beforeJson: string;
  afterJson: string;
  reason: string;
  userEmail: string;
  timestamp: string;
}

export interface SystemConfigRecord {
  key: string;
  value: string;
  description: string;
  updatedAt: string;
}

export interface WorkspaceDatabase {
  products: ProductRecord[];
  suppliers: SupplierRecord[];
  mappings: SupplierSkuMapping[];
  locations: LocationRecord[];
  documents: DocumentRecord[];
  documentLines: DocumentLineRecord[];
  receivings: ReceivingRecord[];
  inventory: InventoryRecord[];
  transactions: TransactionRecord[];
  usersRoles: UserRoleRecord[];
  auditLogs: AuditLogRecord[];
  systemConfig: SystemConfigRecord[];
}

export interface WorkspaceConnection {
  spreadsheetId: string;
  spreadsheetName: string;
  spreadsheetUrl: string;
  driveFolderId: string;
  driveFolderName: string;
  driveFolderUrl: string;
}

export interface AiExtractionResponse {
  header: {
    documentType: string;
    supplierName: string;
    documentNo: string;
    documentDate: string;
    deliveryNo: string;
    customerShipTo: string;
    poNumber: string;
    currency: string;
    subtotal: number;
    discount: number;
    vat: number;
    total: number;
    language: string;
    overallConfidence: number;
    qualityWarnings: string[];
  };
  lines: Array<{
    lineNo: number;
    supplierItemCode: string;
    description: string;
    brand: string;
    model: string;
    documentQuantity: number;
    unit: string;
    unitPrice: number;
    discount: number;
    netValue: number;
    serialOrLotNo: string;
    confidence: number;
    reviewFlag: boolean;
    reviewReason: string;
  }>;
}
