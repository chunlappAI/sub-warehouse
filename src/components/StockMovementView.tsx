import React, { useEffect, useMemo, useState } from 'react';
import { ArrowRightLeft, Camera, RotateCcw } from 'lucide-react';
import {
  AuditLogRecord,
  TransactionRecord,
  TransactionType,
  WorkspaceConnection,
  WorkspaceDatabase,
} from '../types';
import {
  applyTransactionsToInventory,
  generateId,
  makeInventoryKey,
} from '../services/inventoryEngine';
import {
  appendSheetRows,
  loadDatabase,
  replaceTabRows,
  serializeAuditLog,
  serializeInventory,
  serializeTransaction,
} from '../services/workspaceService';
import { ConfirmDialogConfig } from './ConfirmModal';
import { BarcodeScannerModal } from './BarcodeScannerModal';

interface StockMovementViewProps {
  db: WorkspaceDatabase;
  token: string;
  connection: WorkspaceConnection;
  userEmail: string;
  prefill?: { sku: string; locationId: string } | null;
  onRefresh: () => Promise<void>;
  onRequestConfirm: (config: ConfirmDialogConfig) => void;
  onNotify: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

const MOVEMENT_TYPES: Array<{ id: TransactionType; label: string; hint: string }> = [
  { id: 'OUT', label: 'OUT (Issue)', hint: 'Issue parts out of stock from a Bin' },
  { id: 'MOVE', label: 'MOVE (Transfer)', hint: 'Transfer stock between Bins' },
  { id: 'ADJUST', label: 'ADJUST (Count)', hint: 'Cycle count adjustment (+ or -)' },
  { id: 'RESERVE', label: 'RESERVE', hint: 'Hold stock for a work order' },
  { id: 'RELEASE', label: 'RELEASE', hint: 'Release previously reserved stock' },
  { id: 'RETURN_VENDOR', label: 'Return to Vendor', hint: 'Deduct parts returned to supplier (RTV)' },
  { id: 'RETURN_CUSTOMER', label: 'Customer Return', hint: 'Restock parts returned to sub-warehouse' },
];

export const StockMovementView: React.FC<StockMovementViewProps> = ({
  db,
  token,
  connection,
  userEmail,
  prefill,
  onRefresh,
  onRequestConfirm,
  onNotify,
}) => {
  const [txType, setTxType] = useState<TransactionType>('OUT');
  const [internalSku, setInternalSku] = useState('');
  const [fromLocationId, setFromLocationId] = useState('');
  const [toLocationId, setToLocationId] = useState('');
  const [serialOrLotNo, setSerialOrLotNo] = useState('');
  const [qty, setQty] = useState<number>(1);
  const [adjustDirection, setAdjustDirection] = useState<'+' | '-'>('+');
  const [referenceId, setReferenceId] = useState('');
  const [reason, setReason] = useState('');
  const [scanField, setScanField] = useState<'sku' | 'from' | 'to' | null>(null);

  useEffect(() => {
    if (prefill) {
      setInternalSku(prefill.sku);
      setFromLocationId(prefill.locationId);
      setTxType('OUT');
    }
  }, [prefill]);

  const activeProducts = useMemo(() => db.products.filter((p) => p.active), [db.products]);
  const activeLocations = useMemo(() => db.locations.filter((l) => l.active), [db.locations]);
  const selectedProd = useMemo(
    () => activeProducts.find((p) => p.internalSku === internalSku),
    [activeProducts, internalSku]
  );

  const needsFromBin =
    txType === 'OUT' ||
    txType === 'MOVE' ||
    txType === 'RESERVE' ||
    txType === 'RELEASE' ||
    txType === 'RETURN_VENDOR';
  const needsToBin = txType === 'MOVE' || txType === 'ADJUST' || txType === 'RETURN_CUSTOMER';

  const currentSourceStock = useMemo(() => {
    const loc = needsFromBin ? fromLocationId : toLocationId;
    if (!internalSku || !loc) return null;
    const key = makeInventoryKey(internalSku, loc, serialOrLotNo);
    const exact = db.inventory.find((i) => i.inventoryKey === key);
    if (exact) return exact;
    // Also show aggregate if serial left blank
    const matches = db.inventory.filter(
      (i) => i.internalSku === internalSku && i.locationId === loc
    );
    if (matches.length === 0) return null;
    return {
      inventoryKey: key,
      internalSku,
      locationId: loc,
      serialOrLotNo,
      onHandQty: matches.reduce((s, m) => s + m.onHandQty, 0),
      reservedQty: matches.reduce((s, m) => s + m.reservedQty, 0),
      updatedAt: '',
    };
  }, [db.inventory, internalSku, fromLocationId, toLocationId, serialOrLotNo, needsFromBin]);

  const recentTransactions = useMemo(
    () =>
      [...db.transactions]
        .sort((a, b) => (b.timestamp || '').localeCompare(a.timestamp || ''))
        .slice(0, 40),
    [db.transactions]
  );

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!internalSku) {
      onNotify('Select an active Internal SKU.', 'error');
      return;
    }
    if (needsFromBin && !fromLocationId) {
      onNotify('Select a Source Bin Location.', 'error');
      return;
    }
    if (needsToBin && !toLocationId) {
      onNotify('Select a Destination / Target Bin Location.', 'error');
      return;
    }
    if (txType === 'MOVE' && fromLocationId === toLocationId) {
      onNotify('Source and Destination Bins must be different for MOVE.', 'error');
      return;
    }
    const absQty = Math.abs(Number(qty) || 0);
    if (absQty <= 0) {
      onNotify('Quantity must be greater than zero.', 'error');
      return;
    }
    if (selectedProd?.serialLotControl && !serialOrLotNo.trim()) {
      onNotify(`Serial / Lot No. is required for controlled SKU ${internalSku}.`, 'error');
      return;
    }
    if (!reason.trim()) {
      onNotify('Reason is required for audit trail compliance.', 'error');
      return;
    }

    const signedQty = txType === 'ADJUST' && adjustDirection === '-' ? -absQty : absQty;
    const txId = generateId('TXN');
    const idempotencyKey = `MOV:${txId}`;

    // Dry-run validation against current stock before prompting
    const draftTx: TransactionRecord = {
      transactionId: txId,
      idempotencyKey,
      type: txType,
      internalSku,
      qty: signedQty,
      unit: selectedProd?.baseUnit || 'PCS',
      fromLocationId: needsFromBin ? fromLocationId : '',
      toLocationId: needsToBin ? toLocationId : '',
      serialOrLotNo: serialOrLotNo.trim(),
      referenceId: referenceId.trim() || txId,
      reason: reason.trim(),
      performedBy: userEmail,
      confirmedBy: userEmail,
      timestamp: new Date().toISOString(),
    };

    try {
      applyTransactionsToInventory(db.inventory, [draftTx]);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Stock validation failed.', 'error');
      return;
    }

    onRequestConfirm({
      title: `Post ${txType} Transaction (${internalSku})?`,
      description: `Record immutable ${txType} movement of ${signedQty > 0 ? `+${signedQty}` : signedQty} ${draftTx.unit} for ${internalSku} and update Google Sheets Inventory.`,
      details: [
        `Transactions Tab: +1 ${txType} row (${txId})`,
        `Locations: ${draftTx.fromLocationId || '-'} -> ${draftTx.toLocationId || '-'}`,
        `Inventory Tab: recompute On-hand & Reserved balances`,
        `Audit_Logs Tab: +1 STOCK_${txType} entry (${reason.trim()})`,
      ],
      confirmLabel: `Confirm ${txType}`,
      onConfirm: async () => {
        const freshDb = await loadDatabase(token, connection.spreadsheetId);
        if (freshDb.transactions.some((t) => t.idempotencyKey === idempotencyKey)) {
          throw new Error('Duplicate transaction blocked.');
        }
        const ts = new Date().toISOString();
        const finalTx: TransactionRecord = { ...draftTx, timestamp: ts };
        const updatedInventory = applyTransactionsToInventory(freshDb.inventory, [finalTx]);

        const audit: AuditLogRecord = {
          logId: generateId('AUD'),
          entity: 'Transaction',
          entityId: txId,
          action: `STOCK_${txType}`,
          beforeJson: '',
          afterJson: JSON.stringify(finalTx),
          reason: finalTx.reason,
          userEmail,
          timestamp: ts,
        };

        await appendSheetRows(token, connection.spreadsheetId, 'Transactions', [
          serializeTransaction(finalTx),
        ]);
        await replaceTabRows(
          token,
          connection.spreadsheetId,
          'Inventory',
          updatedInventory.map(serializeInventory)
        );
        await appendSheetRows(token, connection.spreadsheetId, 'Audit_Logs', [
          serializeAuditLog(audit),
        ]);

        await onRefresh();
        setQty(1);
        setReferenceId('');
        setReason('');
        onNotify(`Recorded ${txType} (${txId}) and updated Google Sheets Inventory.`, 'success');
      },
    });
  };

  const handleReverseTransaction = (orig: TransactionRecord) => {
    if (orig.type === 'REVERSAL') {
      onNotify('A Reversal transaction cannot be reversed directly. Use ADJUST instead.', 'error');
      return;
    }

    let revDelta = 0;
    let revLoc = orig.toLocationId || orig.fromLocationId;
    if (orig.type === 'IN' || orig.type === 'RETURN_CUSTOMER') {
      revDelta = -Math.abs(orig.qty);
      revLoc = orig.toLocationId;
    } else if (orig.type === 'OUT' || orig.type === 'RETURN_VENDOR') {
      revDelta = Math.abs(orig.qty);
      revLoc = orig.fromLocationId;
    } else if (orig.type === 'ADJUST') {
      revDelta = -orig.qty;
      revLoc = orig.toLocationId || orig.fromLocationId;
    } else {
      onNotify(
        `To reverse ${orig.type}, please submit a counter ${orig.type === 'MOVE' ? 'MOVE' : orig.type === 'RESERVE' ? 'RELEASE' : 'RESERVE'} transaction.`,
        'info'
      );
      return;
    }

    const revId = generateId('REV');
    const idemp = `REVERSAL:${orig.transactionId}`;

    onRequestConfirm({
      title: `Create Reversal for ${orig.transactionId}?`,
      description: `Posted transactions are never deleted. This appends a REVERSAL entry (${revDelta > 0 ? `+${revDelta}` : revDelta} ${orig.unit}) for ${orig.internalSku} at ${revLoc}.`,
      details: [
        `Original Transaction: ${orig.transactionId} (${orig.type} ${orig.qty} ${orig.unit})`,
        `New Reversal Entry: ${revId} (${revDelta > 0 ? `+${revDelta}` : revDelta} at ${revLoc})`,
        `Audit_Logs Tab: +1 TRANSACTION_REVERSAL entry`,
      ],
      tone: 'danger',
      confirmLabel: 'Post Reversal',
      onConfirm: async () => {
        const freshDb = await loadDatabase(token, connection.spreadsheetId);
        if (freshDb.transactions.some((t) => t.idempotencyKey === idemp)) {
          throw new Error(`Transaction ${orig.transactionId} has already been reversed.`);
        }
        const ts = new Date().toISOString();
        const revTx: TransactionRecord = {
          transactionId: revId,
          idempotencyKey: idemp,
          type: 'REVERSAL',
          internalSku: orig.internalSku,
          qty: revDelta,
          unit: orig.unit,
          fromLocationId: '',
          toLocationId: revLoc,
          serialOrLotNo: orig.serialOrLotNo,
          referenceId: orig.transactionId,
          reason: `Reversal of ${orig.transactionId} (${orig.type})`,
          performedBy: userEmail,
          confirmedBy: userEmail,
          timestamp: ts,
        };

        const updatedInventory = applyTransactionsToInventory(freshDb.inventory, [revTx]);
        const audit: AuditLogRecord = {
          logId: generateId('AUD'),
          entity: 'Transaction',
          entityId: revId,
          action: 'TRANSACTION_REVERSAL',
          beforeJson: JSON.stringify(orig),
          afterJson: JSON.stringify(revTx),
          reason: revTx.reason,
          userEmail,
          timestamp: ts,
        };

        await appendSheetRows(token, connection.spreadsheetId, 'Transactions', [
          serializeTransaction(revTx),
        ]);
        await replaceTabRows(
          token,
          connection.spreadsheetId,
          'Inventory',
          updatedInventory.map(serializeInventory)
        );
        await appendSheetRows(token, connection.spreadsheetId, 'Audit_Logs', [
          serializeAuditLog(audit),
        ]);
        await onRefresh();
        onNotify(`Reversal ${revId} posted for ${orig.transactionId}.`, 'success');
      },
    });
  };

  const handleScanCode = (code: string) => {
    if (scanField === 'sku') {
      const match = activeProducts.find(
        (p) =>
          p.internalSku.toUpperCase() === code.toUpperCase() ||
          p.barcode.toUpperCase() === code.toUpperCase()
      );
      if (match) {
        setInternalSku(match.internalSku);
      } else {
        onNotify(`No active SKU matches "${code}".`, 'error');
      }
    } else if (scanField === 'from' || scanField === 'to') {
      const match = activeLocations.find(
        (l) =>
          l.locationId.toUpperCase() === code.toUpperCase() ||
          l.barcode.toUpperCase() === code.toUpperCase()
      );
      if (match) {
        if (scanField === 'from') setFromLocationId(match.locationId);
        else setToLocationId(match.locationId);
      } else {
        onNotify(`No active Bin matches "${code}".`, 'error');
      }
    }
    setScanField(null);
  };

  return (
    <div className="space-y-6">
      {/* Movement Form */}
      <section className="rounded-lg border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-4">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900">
              Record Stock Movement
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Supports OUT, MOVE, ADJUST, RESERVE, RELEASE, Return to Vendor, and Customer Return with negative-stock guardrails.
            </p>
          </div>
        </div>

        <div className="mt-4 flex flex-wrap gap-1.5">
          {MOVEMENT_TYPES.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTxType(t.id)}
              className={`rounded-md border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                txType === t.id
                  ? 'border-sky-700 bg-sky-700 text-white'
                  : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <form onSubmit={handleSubmit} className="mt-5 grid grid-cols-1 gap-4 md:grid-cols-12">
          <div className="md:col-span-5">
            <div className="flex items-center justify-between">
              <label className="text-xs font-medium text-slate-700">Internal SKU *</label>
              <button
                type="button"
                onClick={() => setScanField('sku')}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-sky-700 hover:text-sky-900"
              >
                <Camera className="h-3 w-3" />
                Scan SKU
              </button>
            </div>
            <select
              value={internalSku}
              onChange={(e) => setInternalSku(e.target.value)}
              className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900"
            >
              <option value="">-- Select Product SKU --</option>
              {activeProducts.map((p) => (
                <option key={p.internalSku} value={p.internalSku}>
                  {p.internalSku} · {p.description.slice(0, 45)} ({p.baseUnit})
                </option>
              ))}
            </select>
          </div>

          {needsFromBin && (
            <div className="md:col-span-4">
              <div className="flex items-center justify-between">
                <label className="text-xs font-medium text-slate-700">From Bin *</label>
                <button
                  type="button"
                  onClick={() => setScanField('from')}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-sky-700 hover:text-sky-900"
                >
                  <Camera className="h-3 w-3" />
                  Scan Bin
                </button>
              </div>
              <select
                value={fromLocationId}
                onChange={(e) => setFromLocationId(e.target.value)}
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900"
              >
                <option value="">-- Select Source Bin --</option>
                {activeLocations.map((l) => (
                  <option key={l.locationId} value={l.locationId}>
                    {l.locationId} (Z:{l.zone} R:{l.rack} S:{l.shelf} B:{l.bin})
                  </option>
                ))}
              </select>
            </div>
          )}

          {needsToBin && (
            <div className="md:col-span-4">
              <div className="flex items-center justify-between">
                <label className="text-xs font-medium text-slate-700">
                  {txType === 'ADJUST' ? 'Target Bin *' : 'To Bin *'}
                </label>
                <button
                  type="button"
                  onClick={() => setScanField('to')}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-sky-700 hover:text-sky-900"
                >
                  <Camera className="h-3 w-3" />
                  Scan Bin
                </button>
              </div>
              <select
                value={toLocationId}
                onChange={(e) => setToLocationId(e.target.value)}
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900"
              >
                <option value="">-- Select Target Bin --</option>
                {activeLocations.map((l) => (
                  <option key={l.locationId} value={l.locationId}>
                    {l.locationId} (Z:{l.zone} R:{l.rack} S:{l.shelf} B:{l.bin})
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="md:col-span-3">
            <label className="block text-xs font-medium text-slate-700">
              Quantity ({selectedProd?.baseUnit || 'PCS'}) *
            </label>
            <div className="mt-1 flex gap-1.5">
              {txType === 'ADJUST' && (
                <select
                  value={adjustDirection}
                  onChange={(e) => setAdjustDirection(e.target.value as '+' | '-')}
                  className="w-16 rounded-md border border-slate-300 bg-white px-2 py-2 font-mono text-xs font-semibold"
                >
                  <option value="+">+</option>
                  <option value="-">-</option>
                </select>
              )}
              <input
                type="number"
                step="any"
                min="0.0001"
                value={qty}
                onChange={(e) => setQty(Number(e.target.value) || 0)}
                className="w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-xs tabular-nums"
              />
            </div>
          </div>

          <div className="md:col-span-3">
            <label className="block text-xs font-medium text-slate-700">
              Serial / Lot No. {selectedProd?.serialLotControl ? '*' : '(Optional)'}
            </label>
            <input
              type="text"
              value={serialOrLotNo}
              onChange={(e) => setSerialOrLotNo(e.target.value)}
              placeholder={selectedProd?.serialLotControl ? 'Required' : 'Optional'}
              className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-xs"
            />
          </div>

          <div className="md:col-span-3">
            <label className="block text-xs font-medium text-slate-700">Reference Doc / Job No.</label>
            <input
              type="text"
              value={referenceId}
              onChange={(e) => setReferenceId(e.target.value)}
              placeholder="e.g. WO-2026-014, RTV-009"
              className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-xs"
            />
          </div>

          <div className="md:col-span-6">
            <label className="block text-xs font-medium text-slate-700">Reason / Audit Remark *</label>
            <input
              type="text"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Required reason for transaction & audit trail"
              className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-xs"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-3 md:col-span-12">
            <div className="font-mono text-xs text-slate-600 tabular-nums">
              {currentSourceStock ? (
                <span>
                  Current at <strong>{currentSourceStock.locationId}</strong>: On-hand{' '}
                  <strong>{currentSourceStock.onHandQty}</strong> · Reserved{' '}
                  <strong>{currentSourceStock.reservedQty}</strong> · Available{' '}
                  <strong className="text-emerald-700">
                    {Number((currentSourceStock.onHandQty - currentSourceStock.reservedQty).toFixed(4))}
                  </strong>
                </span>
              ) : (
                <span className="text-slate-400">
                  Select SKU and Bin to inspect live On-hand / Reserved / Available balance.
                </span>
              )}
            </div>

            <button
              type="submit"
              className="inline-flex items-center gap-1.5 rounded-md bg-sky-700 px-4 py-2 text-xs font-semibold text-white hover:bg-sky-800 whitespace-nowrap shrink-0"
            >
              <ArrowRightLeft className="h-3.5 w-3.5" />
              Post {txType}
            </button>
          </div>
        </form>
      </section>

      {/* Immutable Transactions Ledger */}
      <section className="rounded-lg border border-slate-200 bg-white">
        <div className="border-b border-slate-200 px-5 py-3.5">
          <h3 className="font-display text-sm font-semibold text-slate-900">
            Immutable Stock Transactions Ledger ({db.transactions.length} total)
          </h3>
          <p className="text-xs text-slate-500">
            Posted movements cannot be edited or deleted — corrections must use Reversal or Adjustment.
          </p>
        </div>

        {recentTransactions.length === 0 ? (
          <div className="px-6 py-12 text-center text-xs text-slate-500">
            No stock transactions recorded yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-slate-500">
                <tr>
                  <th className="px-4 py-2.5 font-medium">Timestamp</th>
                  <th className="px-4 py-2.5 font-medium">TX ID / Type</th>
                  <th className="px-4 py-2.5 font-medium">SKU / Serial</th>
                  <th className="px-4 py-2.5 text-right font-medium">Qty</th>
                  <th className="px-4 py-2.5 font-medium">From → To Bin</th>
                  <th className="px-4 py-2.5 font-medium">Ref &amp; Reason</th>
                  <th className="px-4 py-2.5 font-medium">By</th>
                  <th className="px-4 py-2.5 text-right font-medium">Correction</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {recentTransactions.map((tx) => (
                  <tr key={tx.transactionId} className="hover:bg-slate-50">
                    <td className="px-4 py-2.5 font-mono text-[11px] text-slate-500 tabular-nums whitespace-nowrap">
                      {tx.timestamp ? new Date(tx.timestamp).toLocaleString() : '-'}
                    </td>
                    <td className="px-4 py-2.5 whitespace-nowrap">
                      <span className="font-mono font-semibold text-slate-900">{tx.type}</span>
                      <span className="block font-mono text-[11px] text-slate-400">
                        {tx.transactionId}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 whitespace-nowrap">
                      <span className="font-mono font-medium text-slate-900">{tx.internalSku}</span>
                      {tx.serialOrLotNo && (
                        <span className="block font-mono text-[11px] text-slate-500">
                          S/N: {tx.serialOrLotNo}
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                      {tx.qty > 0 && tx.type === 'ADJUST' ? `+${tx.qty}` : tx.qty} {tx.unit}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-slate-600 whitespace-nowrap">
                      {tx.fromLocationId || '—'} → {tx.toLocationId || '—'}
                    </td>
                    <td className="px-4 py-2.5">
                      <div className="font-mono text-[11px] text-slate-500">{tx.referenceId || '-'}</div>
                      <div className="text-slate-700">{tx.reason}</div>
                    </td>
                    <td className="px-4 py-2.5 text-[11px] text-slate-500 whitespace-nowrap">
                      {tx.confirmedBy}
                    </td>
                    <td className="px-4 py-2.5 text-right whitespace-nowrap">
                      {['IN', 'OUT', 'ADJUST', 'RETURN_VENDOR', 'RETURN_CUSTOMER'].includes(tx.type) && (
                        <button
                          type="button"
                          onClick={() => handleReverseTransaction(tx)}
                          className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 hover:text-red-700"
                          title="Create immutable Reversal entry"
                        >
                          <RotateCcw className="h-3 w-3" />
                          Reverse
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <BarcodeScannerModal
        open={Boolean(scanField)}
        title={
          scanField === 'sku'
            ? 'Scan Product SKU Barcode'
            : scanField === 'from'
            ? 'Scan Source Bin Barcode'
            : 'Scan Target Bin Barcode'
        }
        onScan={handleScanCode}
        onClose={() => setScanField(null)}
      />
    </div>
  );
};
