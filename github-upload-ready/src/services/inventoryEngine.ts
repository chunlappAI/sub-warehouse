import {
  DocumentRecord,
  InventoryRecord,
  TransactionRecord,
  WorkspaceDatabase,
} from '../types';

export function generateId(prefix: string): string {
  const now = new Date();
  const y = now.getFullYear().toString().slice(-2);
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  const rand = Math.random().toString(36).slice(2, 7).toUpperCase();
  return `${prefix}-${y}${m}${d}-${rand}`;
}

export function makeInventoryKey(internalSku: string, locationId: string, serialOrLotNo = ''): string {
  return `${internalSku.trim().toUpperCase()}::${locationId.trim().toUpperCase()}::${serialOrLotNo.trim().toUpperCase() || 'NONE'}`;
}

export function normalizeDocNo(docNo: string): string {
  return docNo.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
}

export async function computeFileSha256(file: File): Promise<string> {
  const buffer = await file.arrayBuffer();
  const hashBuffer = await crypto.subtle.digest('SHA-256', buffer);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return hashArray.map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function findDuplicateDocument(
  documents: DocumentRecord[],
  params: {
    supplierId?: string;
    supplierName?: string;
    documentType?: string;
    documentNo?: string;
    fileHash?: string;
    excludeDocumentId?: string;
  }
): { isDuplicate: boolean; reason: string; matchedDoc?: DocumentRecord } {
  const normDocNo = params.documentNo ? normalizeDocNo(params.documentNo) : '';
  const normSupplier = (params.supplierId || params.supplierName || '').trim().toUpperCase();
  const normType = (params.documentType || '').trim().toUpperCase();

  for (const doc of documents) {
    if (params.excludeDocumentId && doc.documentId === params.excludeDocumentId) continue;
    if (doc.status === 'Rejected') continue;

    if (params.fileHash && doc.fileHash && doc.fileHash === params.fileHash) {
      return {
        isDuplicate: true,
        reason: `Identical file already uploaded (${doc.documentId} · ${doc.documentNo || doc.fileName})`,
        matchedDoc: doc,
      };
    }

    if (normDocNo && normalizeDocNo(doc.documentNo) === normDocNo) {
      const docSupplier = (doc.supplierId || doc.supplierName || '').trim().toUpperCase();
      const docType = (doc.documentType || '').trim().toUpperCase();
      if ((!normSupplier || docSupplier === normSupplier) && (!normType || docType === normType)) {
        return {
          isDuplicate: true,
          reason: `Duplicate Document No. "${doc.documentNo}" for ${doc.supplierName || doc.supplierId} (${doc.documentId}, status: ${doc.status})`,
          matchedDoc: doc,
        };
      }
    }
  }

  return { isDuplicate: false, reason: '' };
}

export function applyTransactionsToInventory(
  currentInventory: InventoryRecord[],
  newTransactions: TransactionRecord[]
): InventoryRecord[] {
  const map = new Map<string, InventoryRecord>();
  currentInventory.forEach((rec) => {
    const key = rec.inventoryKey || makeInventoryKey(rec.internalSku, rec.locationId, rec.serialOrLotNo);
    map.set(key, { ...rec, inventoryKey: key });
  });

  const getOrCreate = (sku: string, locationId: string, serialOrLotNo: string, timestamp: string) => {
    const key = makeInventoryKey(sku, locationId, serialOrLotNo);
    let rec = map.get(key);
    if (!rec) {
      rec = {
        inventoryKey: key,
        internalSku: sku.trim().toUpperCase(),
        locationId: locationId.trim().toUpperCase(),
        serialOrLotNo: serialOrLotNo.trim(),
        onHandQty: 0,
        reservedQty: 0,
        updatedAt: timestamp,
      };
      map.set(key, rec);
    }
    return rec;
  };

  for (const tx of newTransactions) {
    const sku = tx.internalSku.trim().toUpperCase();
    const serial = tx.serialOrLotNo || '';
    const ts = tx.timestamp || new Date().toISOString();

    if (tx.type === 'IN' || tx.type === 'RETURN_CUSTOMER') {
      const target = getOrCreate(sku, tx.toLocationId, serial, ts);
      target.onHandQty = Number((target.onHandQty + Math.abs(tx.qty)).toFixed(4));
      target.updatedAt = ts;
    } else if (tx.type === 'OUT' || tx.type === 'RETURN_VENDOR') {
      const source = getOrCreate(sku, tx.fromLocationId, serial, ts);
      const available = source.onHandQty - source.reservedQty;
      if (Math.abs(tx.qty) > available + 1e-6) {
        throw new Error(
          `Insufficient available stock for ${sku} at ${tx.fromLocationId} (Available: ${available}, Requested: ${Math.abs(tx.qty)})`
        );
      }
      source.onHandQty = Number((source.onHandQty - Math.abs(tx.qty)).toFixed(4));
      source.updatedAt = ts;
    } else if (tx.type === 'MOVE') {
      const source = getOrCreate(sku, tx.fromLocationId, serial, ts);
      const available = source.onHandQty - source.reservedQty;
      if (Math.abs(tx.qty) > available + 1e-6) {
        throw new Error(
          `Insufficient available stock to move ${sku} from ${tx.fromLocationId} (Available: ${available}, Requested: ${Math.abs(tx.qty)})`
        );
      }
      source.onHandQty = Number((source.onHandQty - Math.abs(tx.qty)).toFixed(4));
      source.updatedAt = ts;
      const dest = getOrCreate(sku, tx.toLocationId, serial, ts);
      dest.onHandQty = Number((dest.onHandQty + Math.abs(tx.qty)).toFixed(4));
      dest.updatedAt = ts;
    } else if (tx.type === 'RESERVE') {
      const target = getOrCreate(sku, tx.fromLocationId || tx.toLocationId, serial, ts);
      const available = target.onHandQty - target.reservedQty;
      if (Math.abs(tx.qty) > available + 1e-6) {
        throw new Error(
          `Cannot reserve ${Math.abs(tx.qty)} of ${sku} at ${target.locationId} (Available: ${available})`
        );
      }
      target.reservedQty = Number((target.reservedQty + Math.abs(tx.qty)).toFixed(4));
      target.updatedAt = ts;
    } else if (tx.type === 'RELEASE') {
      const target = getOrCreate(sku, tx.fromLocationId || tx.toLocationId, serial, ts);
      if (Math.abs(tx.qty) > target.reservedQty + 1e-6) {
        throw new Error(
          `Cannot release ${Math.abs(tx.qty)} of ${sku} at ${target.locationId} (Reserved: ${target.reservedQty})`
        );
      }
      target.reservedQty = Number((target.reservedQty - Math.abs(tx.qty)).toFixed(4));
      target.updatedAt = ts;
    } else if (tx.type === 'ADJUST' || tx.type === 'REVERSAL') {
      const loc = tx.toLocationId || tx.fromLocationId;
      const target = getOrCreate(sku, loc, serial, ts);
      const nextOnHand = Number((target.onHandQty + tx.qty).toFixed(4));
      if (nextOnHand < -1e-6) {
        throw new Error(
          `Adjustment/Reversal would cause negative stock for ${sku} at ${loc} (Current: ${target.onHandQty}, Delta: ${tx.qty})`
        );
      }
      if (nextOnHand < target.reservedQty - 1e-6) {
        throw new Error(
          `Adjustment would drop On-hand (${nextOnHand}) below Reserved (${target.reservedQty}) for ${sku} at ${loc}`
        );
      }
      target.onHandQty = Math.max(0, nextOnHand);
      target.updatedAt = ts;
    }
  }

  return Array.from(map.values()).sort((a, b) =>
    `${a.internalSku}::${a.locationId}`.localeCompare(`${b.internalSku}::${b.locationId}`)
  );
}

export interface ReconciliationDiscrepancy {
  inventoryKey: string;
  internalSku: string;
  locationId: string;
  serialOrLotNo: string;
  ledgerOnHand: number;
  sheetOnHand: number;
  ledgerReserved: number;
  sheetReserved: number;
  deltaOnHand: number;
  deltaReserved: number;
}

export function reconcileInventoryWithLedger(db: WorkspaceDatabase): {
  discrepancies: ReconciliationDiscrepancy[];
  recomputedInventory: InventoryRecord[];
} {
  const map = new Map<string, InventoryRecord>();
  const getOrCreate = (sku: string, loc: string, serial: string, ts: string) => {
    const key = makeInventoryKey(sku, loc, serial);
    let rec = map.get(key);
    if (!rec) {
      rec = {
        inventoryKey: key,
        internalSku: sku.trim().toUpperCase(),
        locationId: loc.trim().toUpperCase(),
        serialOrLotNo: serial.trim(),
        onHandQty: 0,
        reservedQty: 0,
        updatedAt: ts,
      };
      map.set(key, rec);
    }
    return rec;
  };

  for (const tx of db.transactions) {
    const sku = tx.internalSku.trim().toUpperCase();
    const serial = tx.serialOrLotNo || '';
    const ts = tx.timestamp || '';

    if (tx.type === 'IN' || tx.type === 'RETURN_CUSTOMER') {
      const t = getOrCreate(sku, tx.toLocationId, serial, ts);
      t.onHandQty = Number((t.onHandQty + Math.abs(tx.qty)).toFixed(4));
      t.updatedAt = ts;
    } else if (tx.type === 'OUT' || tx.type === 'RETURN_VENDOR') {
      const s = getOrCreate(sku, tx.fromLocationId, serial, ts);
      s.onHandQty = Number((s.onHandQty - Math.abs(tx.qty)).toFixed(4));
      s.updatedAt = ts;
    } else if (tx.type === 'MOVE') {
      const s = getOrCreate(sku, tx.fromLocationId, serial, ts);
      s.onHandQty = Number((s.onHandQty - Math.abs(tx.qty)).toFixed(4));
      s.updatedAt = ts;
      const d = getOrCreate(sku, tx.toLocationId, serial, ts);
      d.onHandQty = Number((d.onHandQty + Math.abs(tx.qty)).toFixed(4));
      d.updatedAt = ts;
    } else if (tx.type === 'RESERVE') {
      const t = getOrCreate(sku, tx.fromLocationId || tx.toLocationId, serial, ts);
      t.reservedQty = Number((t.reservedQty + Math.abs(tx.qty)).toFixed(4));
      t.updatedAt = ts;
    } else if (tx.type === 'RELEASE') {
      const t = getOrCreate(sku, tx.fromLocationId || tx.toLocationId, serial, ts);
      t.reservedQty = Number((t.reservedQty - Math.abs(tx.qty)).toFixed(4));
      t.updatedAt = ts;
    } else if (tx.type === 'ADJUST' || tx.type === 'REVERSAL') {
      const t = getOrCreate(sku, tx.toLocationId || tx.fromLocationId, serial, ts);
      t.onHandQty = Number((t.onHandQty + tx.qty).toFixed(4));
      t.updatedAt = ts;
    }
  }

  const sheetMap = new Map<string, InventoryRecord>();
  db.inventory.forEach((inv) => {
    const key = inv.inventoryKey || makeInventoryKey(inv.internalSku, inv.locationId, inv.serialOrLotNo);
    sheetMap.set(key, inv);
  });

  const allKeys = new Set<string>([...map.keys(), ...sheetMap.keys()]);
  const discrepancies: ReconciliationDiscrepancy[] = [];

  for (const key of allKeys) {
    const ledger = map.get(key);
    const sheet = sheetMap.get(key);
    const lOn = ledger?.onHandQty || 0;
    const sOn = sheet?.onHandQty || 0;
    const lRes = ledger?.reservedQty || 0;
    const sRes = sheet?.reservedQty || 0;

    if (Math.abs(lOn - sOn) > 1e-4 || Math.abs(lRes - sRes) > 1e-4) {
      discrepancies.push({
        inventoryKey: key,
        internalSku: ledger?.internalSku || sheet?.internalSku || '',
        locationId: ledger?.locationId || sheet?.locationId || '',
        serialOrLotNo: ledger?.serialOrLotNo || sheet?.serialOrLotNo || '',
        ledgerOnHand: lOn,
        sheetOnHand: sOn,
        ledgerReserved: lRes,
        sheetReserved: sRes,
        deltaOnHand: Number((sOn - lOn).toFixed(4)),
        deltaReserved: Number((sRes - lRes).toFixed(4)),
      });
    }
  }

  return {
    discrepancies,
    recomputedInventory: Array.from(map.values()),
  };
}

export interface KpiSummary {
  aiFieldAccuracyPct: number | null;
  aiFieldsSampled: number;
  receivingPostedCount: number;
  pendingReviewDocsCount: number;
  unmappedLinesCount: number;
  varianceOrDamagedLinesCount: number;
  duplicateIdempotencyCount: number;
  avgCycleMinutes: number | null;
  totalOnHandUnits: number;
  totalReservedUnits: number;
  totalAvailableUnits: number;
  activeSkusInStock: number;
  lowStockSkusCount: number;
}

export function computeKpis(db: WorkspaceDatabase): KpiSummary {
  let aiTotal = 0;
  let aiUnchanged = 0;
  let cycleMinutesSum = 0;
  let cycleCount = 0;

  for (const doc of db.documents) {
    if (doc.aiFieldsTotal > 0) {
      aiTotal += doc.aiFieldsTotal;
      aiUnchanged += doc.aiFieldsUnchanged;
    }
    if (doc.status === 'Posted' && doc.uploadedAt && doc.postedAt) {
      const start = Date.parse(doc.uploadedAt);
      const end = Date.parse(doc.postedAt);
      if (Number.isFinite(start) && Number.isFinite(end) && end >= start) {
        cycleMinutesSum += (end - start) / 60000;
        cycleCount += 1;
      }
    }
  }

  const seenIdempotency = new Set<string>();
  let duplicateIdempotencyCount = 0;
  for (const tx of db.transactions) {
    if (!tx.idempotencyKey) continue;
    if (seenIdempotency.has(tx.idempotencyKey)) {
      duplicateIdempotencyCount += 1;
    } else {
      seenIdempotency.add(tx.idempotencyKey);
    }
  }

  const pendingDocIds = new Set(
    db.documents
      .filter((d) => d.status === 'Pending Review' || d.status === 'Needs Correction' || d.status === 'Uploaded')
      .map((d) => d.documentId)
  );

  const unmappedLinesCount = db.documentLines.filter(
    (l) => pendingDocIds.has(l.documentId) && !l.internalSku.trim()
  ).length;

  const varianceOrDamagedLinesCount = db.receivings.filter(
    (r) => r.damagedQtyBase > 0 || Math.abs(r.varianceQtyBase) > 1e-6
  ).length;

  let totalOnHandUnits = 0;
  let totalReservedUnits = 0;
  const stockBySku = new Map<string, number>();

  for (const inv of db.inventory) {
    totalOnHandUnits += inv.onHandQty;
    totalReservedUnits += inv.reservedQty;
    if (inv.onHandQty > 0) {
      stockBySku.set(inv.internalSku, (stockBySku.get(inv.internalSku) || 0) + inv.onHandQty);
    }
  }

  let lowStockSkusCount = 0;
  for (const prod of db.products) {
    if (!prod.active || prod.minStock <= 0) continue;
    const onHand = stockBySku.get(prod.internalSku) || 0;
    if (onHand < prod.minStock) lowStockSkusCount += 1;
  }

  return {
    aiFieldAccuracyPct: aiTotal > 0 ? Math.round((aiUnchanged / aiTotal) * 1000) / 10 : null,
    aiFieldsSampled: aiTotal,
    receivingPostedCount: db.documents.filter((d) => d.status === 'Posted').length,
    pendingReviewDocsCount: pendingDocIds.size,
    unmappedLinesCount,
    varianceOrDamagedLinesCount,
    duplicateIdempotencyCount,
    avgCycleMinutes: cycleCount > 0 ? Math.round((cycleMinutesSum / cycleCount) * 10) / 10 : null,
    totalOnHandUnits: Number(totalOnHandUnits.toFixed(2)),
    totalReservedUnits: Number(totalReservedUnits.toFixed(2)),
    totalAvailableUnits: Number((totalOnHandUnits - totalReservedUnits).toFixed(2)),
    activeSkusInStock: stockBySku.size,
    lowStockSkusCount,
  };
}
