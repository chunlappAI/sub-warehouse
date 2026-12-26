import React, { useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, Download, RefreshCw, Shield, Users } from 'lucide-react';
import {
  AuditLogRecord,
  UserRole,
  UserRoleRecord,
  WorkspaceConnection,
  WorkspaceDatabase,
} from '../types';
import {
  computeKpis,
  generateId,
  reconcileInventoryWithLedger,
} from '../services/inventoryEngine';
import {
  appendSheetRows,
  replaceTabRows,
  serializeAuditLog,
  serializeInventory,
  serializeUserRole,
} from '../services/workspaceService';
import { ConfirmDialogConfig } from './ConfirmModal';

interface ReportsAuditViewProps {
  db: WorkspaceDatabase;
  token: string;
  connection: WorkspaceConnection;
  userEmail: string;
  onRefresh: () => Promise<void>;
  onRequestConfirm: (config: ConfirmDialogConfig) => void;
  onNotify: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

export const ReportsAuditView: React.FC<ReportsAuditViewProps> = ({
  db,
  token,
  connection,
  userEmail,
  onRefresh,
  onRequestConfirm,
  onNotify,
}) => {
  const [section, setSection] = useState<'kpi' | 'exceptions' | 'reconciliation' | 'users' | 'audit'>('kpi');
  const [auditSearch, setAuditSearch] = useState('');

  // Add user role form
  const [newEmail, setNewEmail] = useState('');
  const [newDisplayName, setNewDisplayName] = useState('');
  const [newRole, setNewRole] = useState<UserRole>('Operator / Receiver');

  const kpis = useMemo(() => computeKpis(db), [db]);
  const reconciliation = useMemo(() => reconcileInventoryWithLedger(db), [db]);

  const varianceExceptions = useMemo(
    () => db.receivings.filter((r) => r.damagedQtyBase > 0 || Math.abs(r.varianceQtyBase) > 1e-6),
    [db.receivings]
  );

  const unmappedExceptions = useMemo(() => {
    const activeDocIds = new Set(
      db.documents
        .filter((d) => d.status !== 'Posted' && d.status !== 'Rejected')
        .map((d) => d.documentId)
    );
    return db.documentLines.filter((l) => activeDocIds.has(l.documentId) && !l.internalSku.trim());
  }, [db.documents, db.documentLines]);

  const filteredAudits = useMemo(() => {
    const q = auditSearch.trim().toLowerCase();
    return [...db.auditLogs]
      .sort((a, b) => (b.timestamp || '').localeCompare(a.timestamp || ''))
      .filter((a) => {
        if (!q) return true;
        return `${a.entity} ${a.entityId} ${a.action} ${a.userEmail} ${a.reason}`
          .toLowerCase()
          .includes(q);
      })
      .slice(0, 100);
  }, [db.auditLogs, auditSearch]);

  const exportCsv = (filename: string, headers: string[], rows: Array<Array<string | number>>) => {
    const escape = (v: string | number) => {
      const s = String(v ?? '');
      return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const csv = [headers.join(','), ...rows.map((r) => r.map(escape).join(','))].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleRebuildInventoryFromLedger = () => {
    onRequestConfirm({
      title: 'Rebuild Inventory Snapshot from Transactions Ledger?',
      description: `Recalculate all ${reconciliation.recomputedInventory.length} Inventory balance row(s) strictly by replaying the immutable Transactions tab and overwrite the Inventory sheet.`,
      details: [
        `Discrepancies detected: ${reconciliation.discrepancies.length}`,
        `Tab: Inventory (rebuilt from ${db.transactions.length} transactions)`,
        `Audit_Logs Tab: +1 INVENTORY_RECONCILIATION entry`,
      ],
      tone: 'danger',
      confirmLabel: 'Rebuild Inventory',
      onConfirm: async () => {
        await replaceTabRows(
          token,
          connection.spreadsheetId,
          'Inventory',
          reconciliation.recomputedInventory.map(serializeInventory)
        );
        const audit: AuditLogRecord = {
          logId: generateId('AUD'),
          entity: 'Inventory',
          entityId: 'RECONCILE',
          action: 'INVENTORY_RECONCILIATION',
          beforeJson: JSON.stringify({ discrepancies: reconciliation.discrepancies.length }),
          afterJson: JSON.stringify({ rebuiltRows: reconciliation.recomputedInventory.length }),
          reason: 'Rebuilt Inventory snapshot from immutable Transactions ledger',
          userEmail,
          timestamp: new Date().toISOString(),
        };
        await appendSheetRows(token, connection.spreadsheetId, 'Audit_Logs', [serializeAuditLog(audit)]);
        await onRefresh();
        onNotify('Inventory snapshot reconciled with Transactions ledger.', 'success');
      },
    });
  };

  const handleAddUserRole = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanEmail = newEmail.trim().toLowerCase();
    if (!cleanEmail || !cleanEmail.includes('@')) {
      onNotify('Enter a valid Google account email address.', 'error');
      return;
    }
    const existing = db.usersRoles.find((u) => u.email.toLowerCase() === cleanEmail);
    const record: UserRoleRecord = {
      userId: existing?.userId || generateId('USR'),
      email: cleanEmail,
      displayName: newDisplayName.trim() || cleanEmail.split('@')[0],
      role: newRole,
      active: true,
    };

    onRequestConfirm({
      title: existing ? `Update Role for ${cleanEmail}?` : `Add User ${cleanEmail}?`,
      description: `Assign role "${newRole}" in the Users_Roles sheet.`,
      details: [`Tab: Users_Roles`, `${cleanEmail} -> ${newRole}`],
      confirmLabel: 'Save User Role',
      onConfirm: async () => {
        const next = existing
          ? db.usersRoles.map((u) => (u.email.toLowerCase() === cleanEmail ? record : u))
          : [...db.usersRoles, record];
        await replaceTabRows(token, connection.spreadsheetId, 'Users_Roles', next.map(serializeUserRole));
        const audit: AuditLogRecord = {
          logId: generateId('AUD'),
          entity: 'User_Role',
          entityId: record.userId,
          action: existing ? 'UPDATE_USER_ROLE' : 'ADD_USER_ROLE',
          beforeJson: existing ? JSON.stringify(existing) : '',
          afterJson: JSON.stringify(record),
          reason: 'User access control update',
          userEmail,
          timestamp: new Date().toISOString(),
        };
        await appendSheetRows(token, connection.spreadsheetId, 'Audit_Logs', [serializeAuditLog(audit)]);
        await onRefresh();
        setNewEmail('');
        setNewDisplayName('');
        onNotify(`Saved role ${newRole} for ${cleanEmail}.`, 'success');
      },
    });
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1 rounded-md border border-slate-200 bg-white p-1.5">
          {(
            [
              { id: 'kpi', label: 'KPI & Reports' },
              { id: 'exceptions', label: `Exceptions (${varianceExceptions.length + unmappedExceptions.length})` },
              { id: 'reconciliation', label: `Reconciliation (${reconciliation.discrepancies.length})` },
              { id: 'users', label: `Users & Roles (${db.usersRoles.length})` },
              { id: 'audit', label: `Audit Logs (${db.auditLogs.length})` },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setSection(t.id)}
              className={`rounded px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                section === t.id
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() =>
              exportCsv(
                `inventory_balance_${new Date().toISOString().slice(0, 10)}.csv`,
                ['SKU', 'Location', 'Serial_Lot', 'On_Hand', 'Reserved', 'Available', 'Updated_At'],
                db.inventory.map((i) => [
                  i.internalSku,
                  i.locationId,
                  i.serialOrLotNo,
                  i.onHandQty,
                  i.reservedQty,
                  Number((i.onHandQty - i.reservedQty).toFixed(4)),
                  i.updatedAt,
                ])
              )
            }
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
          >
            <Download className="h-3.5 w-3.5" />
            Export Inventory CSV
          </button>
          <button
            type="button"
            onClick={() =>
              exportCsv(
                `transactions_ledger_${new Date().toISOString().slice(0, 10)}.csv`,
                ['TX_ID', 'Type', 'SKU', 'Qty', 'Unit', 'From_Bin', 'To_Bin', 'Serial_Lot', 'Ref', 'Reason', 'Confirmed_By', 'Timestamp'],
                db.transactions.map((t) => [
                  t.transactionId,
                  t.type,
                  t.internalSku,
                  t.qty,
                  t.unit,
                  t.fromLocationId,
                  t.toLocationId,
                  t.serialOrLotNo,
                  t.referenceId,
                  t.reason,
                  t.confirmedBy,
                  t.timestamp,
                ])
              )
            }
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
          >
            <Download className="h-3.5 w-3.5" />
            Export Transactions CSV
          </button>
        </div>
      </div>

      {/* KPI SECTION */}
      {section === 'kpi' && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-lg border border-slate-200 bg-white p-4">
              <p className="text-xs font-medium text-slate-500">AI Field Accuracy (Pre-Edit)</p>
              <p className="mt-2 font-mono text-2xl font-bold text-slate-900 tabular-nums">
                {kpis.aiFieldAccuracyPct !== null ? `${kpis.aiFieldAccuracyPct}%` : 'Baseline'}
              </p>
              <p className="mt-1 text-[11px] text-slate-500 tabular-nums">
                {kpis.aiFieldsSampled > 0
                  ? `Measured across ${kpis.aiFieldsSampled} reviewed fields`
                  : 'Populates once first AI-extracted doc is posted'}
              </p>
            </div>
            <div className="rounded-lg border border-slate-200 bg-white p-4">
              <p className="text-xs font-medium text-slate-500">Avg Receiving Cycle Time</p>
              <p className="mt-2 font-mono text-2xl font-bold text-slate-900 tabular-nums">
                {kpis.avgCycleMinutes !== null ? `${kpis.avgCycleMinutes}m` : '—'}
              </p>
              <p className="mt-1 text-[11px] text-slate-500">Upload timestamp to Posted confirmation</p>
            </div>
            <div className="rounded-lg border border-slate-200 bg-white p-4">
              <p className="text-xs font-medium text-slate-500">Duplicate Posting Incidents</p>
              <p
                className={`mt-2 font-mono text-2xl font-bold tabular-nums ${
                  kpis.duplicateIdempotencyCount === 0 ? 'text-emerald-700' : 'text-red-700'
                }`}
              >
                {kpis.duplicateIdempotencyCount}
              </p>
              <p className="mt-1 text-[11px] text-slate-500">Target: 0 (Idempotency Key enforced)</p>
            </div>
            <div className="rounded-lg border border-slate-200 bg-white p-4">
              <p className="text-xs font-medium text-slate-500">Ledger Integrity Status</p>
              <p
                className={`mt-2 font-mono text-2xl font-bold tabular-nums ${
                  reconciliation.discrepancies.length === 0 ? 'text-emerald-700' : 'text-amber-700'
                }`}
              >
                {reconciliation.discrepancies.length === 0 ? 'Matched' : `${reconciliation.discrepancies.length} Drift`}
              </p>
              <p className="mt-1 text-[11px] text-slate-500">Transactions sum vs Inventory snapshot</p>
            </div>
          </div>

          <section className="rounded-lg border border-slate-200 bg-white">
            <div className="border-b border-slate-200 px-5 py-3.5">
              <h3 className="font-display text-sm font-semibold text-slate-900">
                Receiving Summary by Document
              </h3>
            </div>
            {db.documents.filter((d) => d.status === 'Posted').length === 0 ? (
              <div className="px-6 py-10 text-center text-xs text-slate-500">
                No posted receiving documents yet.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 bg-slate-50 text-slate-500">
                    <tr>
                      <th className="px-4 py-2.5 font-medium">Posted At</th>
                      <th className="px-4 py-2.5 font-medium">Document No.</th>
                      <th className="px-4 py-2.5 font-medium">Supplier</th>
                      <th className="px-4 py-2.5 text-right font-medium">AI Field Match</th>
                      <th className="px-4 py-2.5 font-medium">Uploaded By</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {db.documents
                      .filter((d) => d.status === 'Posted')
                      .sort((a, b) => (b.postedAt || '').localeCompare(a.postedAt || ''))
                      .map((doc) => (
                        <tr key={doc.documentId} className="hover:bg-slate-50">
                          <td className="px-4 py-2.5 font-mono text-[11px] text-slate-500 tabular-nums">
                            {doc.postedAt ? new Date(doc.postedAt).toLocaleString() : '-'}
                          </td>
                          <td className="px-4 py-2.5 font-mono font-medium text-slate-900">
                            {doc.documentNo} ({doc.documentId})
                          </td>
                          <td className="px-4 py-2.5 text-slate-700">{doc.supplierName || '-'}</td>
                          <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-700">
                            {doc.aiFieldsTotal > 0
                              ? `${doc.aiFieldsUnchanged}/${doc.aiFieldsTotal} (${Math.round(
                                  (doc.aiFieldsUnchanged / doc.aiFieldsTotal) * 100
                                )}%)`
                              : '-'}
                          </td>
                          <td className="px-4 py-2.5 text-slate-600">{doc.uploadedBy}</td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}

      {/* EXCEPTIONS SECTION */}
      {section === 'exceptions' && (
        <div className="space-y-5">
          <section className="rounded-lg border border-slate-200 bg-white">
            <div className="border-b border-slate-200 px-5 py-3.5">
              <h3 className="font-display text-sm font-semibold text-slate-900">
                Shortage, Over Quantity &amp; Damaged Goods ({varianceExceptions.length})
              </h3>
            </div>
            {varianceExceptions.length === 0 ? (
              <div className="px-6 py-10 text-center text-xs text-slate-500">
                No receiving shortages, overages, or damaged items logged.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 bg-slate-50 text-slate-500">
                    <tr>
                      <th className="px-4 py-2.5 font-medium">Receiving ID</th>
                      <th className="px-4 py-2.5 font-medium">SKU</th>
                      <th className="px-4 py-2.5 text-right font-medium">Doc Qty</th>
                      <th className="px-4 py-2.5 text-right font-medium">Actual</th>
                      <th className="px-4 py-2.5 text-right font-medium">Accepted</th>
                      <th className="px-4 py-2.5 text-right font-medium">Damaged</th>
                      <th className="px-4 py-2.5 text-right font-medium">Variance</th>
                      <th className="px-4 py-2.5 font-medium">Notes</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {varianceExceptions.map((r) => (
                      <tr key={r.receivingId}>
                        <td className="px-4 py-2.5 font-mono text-slate-800">{r.receivingId}</td>
                        <td className="px-4 py-2.5 font-mono font-semibold text-slate-900">{r.internalSku}</td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums">{r.documentQtyBase}</td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums">{r.actualQtyBase}</td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums text-emerald-700">{r.acceptedQtyBase}</td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums text-red-700">{r.damagedQtyBase}</td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums text-amber-700">
                          {r.varianceQtyBase > 0 ? `+${r.varianceQtyBase}` : r.varianceQtyBase}
                        </td>
                        <td className="px-4 py-2.5 text-slate-600">{r.notes || '-'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="rounded-lg border border-slate-200 bg-white">
            <div className="border-b border-slate-200 px-5 py-3.5">
              <h3 className="font-display text-sm font-semibold text-slate-900">
                Unmapped Supplier Item Codes in Pending Documents ({unmappedExceptions.length})
              </h3>
            </div>
            {unmappedExceptions.length === 0 ? (
              <div className="px-6 py-10 text-center text-xs text-slate-500">
                No unmapped supplier item codes pending review.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 bg-slate-50 text-slate-500">
                    <tr>
                      <th className="px-4 py-2.5 font-medium">Document ID</th>
                      <th className="px-4 py-2.5 font-medium">Supplier Code</th>
                      <th className="px-4 py-2.5 font-medium">Extracted Description</th>
                      <th className="px-4 py-2.5 text-right font-medium">Doc Qty</th>
                      <th className="px-4 py-2.5 font-medium">Reason</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {unmappedExceptions.map((l) => (
                      <tr key={l.documentLineId}>
                        <td className="px-4 py-2.5 font-mono text-slate-800">{l.documentId}</td>
                        <td className="px-4 py-2.5 font-mono font-semibold text-amber-800">
                          {l.supplierItemCode || '(Missing)'}
                        </td>
                        <td className="px-4 py-2.5 text-slate-700">{l.description}</td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                          {l.documentQty} {l.unit}
                        </td>
                        <td className="px-4 py-2.5 text-slate-500">{l.reviewReason || 'Unmapped'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}

      {/* RECONCILIATION SECTION */}
      {section === 'reconciliation' && (
        <section className="rounded-lg border border-slate-200 bg-white p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="font-display text-sm font-semibold text-slate-900">
                Transactions Ledger vs. Inventory Sheet Reconciliation
              </h3>
              <p className="mt-0.5 text-xs text-slate-500">
                Verifies that every SKU + Bin + Serial balance in the Inventory tab matches the sum of immutable Transactions.
              </p>
            </div>
            <button
              type="button"
              onClick={handleRebuildInventoryFromLedger}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Rebuild Inventory from Ledger
            </button>
          </div>

          {reconciliation.discrepancies.length === 0 ? (
            <div className="flex items-center gap-2.5 rounded-md border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-800">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
              All {db.inventory.length} inventory rows match the {db.transactions.length} immutable ledger transactions with zero drift.
            </div>
          ) : (
            <div className="space-y-3">
              <div className="flex items-center gap-2.5 rounded-md border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900">
                <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
                Detected {reconciliation.discrepancies.length} discrepancy row(s) between Google Sheets Inventory and Transactions ledger.
              </div>
              <div className="overflow-x-auto rounded-md border border-slate-200">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 bg-slate-50 text-slate-500">
                    <tr>
                      <th className="px-4 py-2.5 font-medium">SKU</th>
                      <th className="px-4 py-2.5 font-medium">Location</th>
                      <th className="px-4 py-2.5 font-medium">Serial/Lot</th>
                      <th className="px-4 py-2.5 text-right font-medium">Ledger On-Hand</th>
                      <th className="px-4 py-2.5 text-right font-medium">Sheet On-Hand</th>
                      <th className="px-4 py-2.5 text-right font-medium">Delta</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {reconciliation.discrepancies.map((d) => (
                      <tr key={d.inventoryKey}>
                        <td className="px-4 py-2.5 font-mono font-semibold">{d.internalSku}</td>
                        <td className="px-4 py-2.5 font-mono">{d.locationId}</td>
                        <td className="px-4 py-2.5 font-mono text-slate-500">{d.serialOrLotNo || '-'}</td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums">{d.ledgerOnHand}</td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums">{d.sheetOnHand}</td>
                        <td className="px-4 py-2.5 text-right font-mono font-semibold text-red-700 tabular-nums">
                          {d.deltaOnHand > 0 ? `+${d.deltaOnHand}` : d.deltaOnHand}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </section>
      )}

      {/* USERS & ROLES SECTION */}
      {section === 'users' && (
        <div className="space-y-5">
          <form onSubmit={handleAddUserRole} className="rounded-lg border border-slate-200 bg-white p-5">
            <div className="flex items-center gap-2">
              <Users className="h-4 w-4 text-sky-700" />
              <h3 className="font-display text-sm font-semibold text-slate-900">
                Manage Team Roles (Users_Roles Tab)
              </h3>
            </div>
            <p className="mt-1 text-xs text-slate-500">
              Staff (Operator / Receiver) can confirm and post receiving directly. Share the Google Sheet &amp; Drive folder with team members listed here.
            </p>
            <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-12">
              <div className="sm:col-span-4">
                <label className="block text-xs font-medium text-slate-600">Google Email *</label>
                <input
                  type="email"
                  value={newEmail}
                  onChange={(e) => setNewEmail(e.target.value)}
                  placeholder="staff@company.com"
                  className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-2 text-xs"
                />
              </div>
              <div className="sm:col-span-3">
                <label className="block text-xs font-medium text-slate-600">Display Name</label>
                <input
                  type="text"
                  value={newDisplayName}
                  onChange={(e) => setNewDisplayName(e.target.value)}
                  placeholder="Staff Name"
                  className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-2 text-xs"
                />
              </div>
              <div className="sm:col-span-3">
                <label className="block text-xs font-medium text-slate-600">Role</label>
                <select
                  value={newRole}
                  onChange={(e) => setNewRole(e.target.value as UserRole)}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 text-xs"
                >
                  <option value="Operator / Receiver">Operator / Receiver</option>
                  <option value="Reviewer / Supervisor">Reviewer / Supervisor</option>
                  <option value="Administrator">Administrator</option>
                </select>
              </div>
              <div className="flex items-end sm:col-span-2">
                <button
                  type="submit"
                  className="w-full rounded-md bg-sky-700 px-3 py-2 text-xs font-semibold text-white hover:bg-sky-800"
                >
                  Save Role
                </button>
              </div>
            </div>
          </form>

          <div className="rounded-lg border border-slate-200 bg-white overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-slate-500">
                <tr>
                  <th className="px-4 py-2.5 font-medium">User ID</th>
                  <th className="px-4 py-2.5 font-medium">Email</th>
                  <th className="px-4 py-2.5 font-medium">Name</th>
                  <th className="px-4 py-2.5 font-medium">Role</th>
                  <th className="px-4 py-2.5 text-right font-medium">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {db.usersRoles.map((u) => (
                  <tr key={u.userId}>
                    <td className="px-4 py-2.5 font-mono text-slate-700">{u.userId}</td>
                    <td className="px-4 py-2.5 font-medium text-slate-900">{u.email}</td>
                    <td className="px-4 py-2.5 text-slate-700">{u.displayName}</td>
                    <td className="px-4 py-2.5 font-medium text-sky-800">{u.role}</td>
                    <td className="px-4 py-2.5 text-right text-emerald-700">
                      {u.active ? 'Active' : 'Inactive'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* AUDIT LOG SECTION */}
      {section === 'audit' && (
        <section className="rounded-lg border border-slate-200 bg-white">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3.5">
            <div className="flex items-center gap-2">
              <Shield className="h-4 w-4 text-slate-600" />
              <h3 className="font-display text-sm font-semibold text-slate-900">
                Audit Trail (Latest 100 entries)
              </h3>
            </div>
            <input
              type="text"
              value={auditSearch}
              onChange={(e) => setAuditSearch(e.target.value)}
              placeholder="Filter by user, action, entity ID..."
              className="w-64 rounded-md border border-slate-300 px-3 py-1.5 text-xs"
            />
          </div>

          {filteredAudits.length === 0 ? (
            <div className="px-6 py-10 text-center text-xs text-slate-500">
              No audit log entries recorded yet.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 text-slate-500">
                  <tr>
                    <th className="px-4 py-2.5 font-medium">Timestamp</th>
                    <th className="px-4 py-2.5 font-medium">Action</th>
                    <th className="px-4 py-2.5 font-medium">Entity / ID</th>
                    <th className="px-4 py-2.5 font-medium">User</th>
                    <th className="px-4 py-2.5 font-medium">Reason</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredAudits.map((log) => (
                    <tr key={log.logId} className="hover:bg-slate-50">
                      <td className="px-4 py-2.5 font-mono text-[11px] text-slate-500 tabular-nums whitespace-nowrap">
                        {log.timestamp ? new Date(log.timestamp).toLocaleString() : '-'}
                      </td>
                      <td className="px-4 py-2.5 font-mono font-semibold text-slate-900 whitespace-nowrap">
                        {log.action}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-slate-700 whitespace-nowrap">
                        {log.entity} · {log.entityId}
                      </td>
                      <td className="px-4 py-2.5 text-slate-700 whitespace-nowrap">{log.userEmail}</td>
                      <td className="px-4 py-2.5 text-slate-600">{log.reason || '-'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </div>
  );
};
