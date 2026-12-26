import React, { useMemo } from 'react';
import {
  ArrowRightLeft,
  Database,
  ExternalLink,
  FileScan,
  FolderArchive,
  Search,
  Settings,
} from 'lucide-react';
import { WorkspaceConnection, WorkspaceDatabase } from '../types';
import { computeKpis } from '../services/inventoryEngine';

export type NavTab = 'dashboard' | 'receiving' | 'inventory' | 'movements' | 'master' | 'reports';

interface DashboardViewProps {
  db: WorkspaceDatabase;
  connection: WorkspaceConnection;
  onNavigate: (tab: NavTab) => void;
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  db,
  connection,
  onNavigate,
}) => {
  const kpis = useMemo(() => computeKpis(db), [db]);

  const pendingDocs = useMemo(
    () =>
      db.documents
        .filter((d) => d.status === 'Pending Review' || d.status === 'Needs Correction' || d.status === 'Uploaded')
        .sort((a, b) => (b.uploadedAt || '').localeCompare(a.uploadedAt || ''))
        .slice(0, 6),
    [db.documents]
  );

  const recentTxs = useMemo(
    () =>
      [...db.transactions]
        .sort((a, b) => (b.timestamp || '').localeCompare(a.timestamp || ''))
        .slice(0, 6),
    [db.transactions]
  );

  return (
    <div className="space-y-6">
      {/* KPI Strip */}
      <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <p className="text-xs font-medium text-slate-500">Total On-Hand / Available</p>
          <p className="mt-2 font-mono text-2xl font-bold text-slate-900 tabular-nums">
            {kpis.totalOnHandUnits.toLocaleString()}
          </p>
          <p className="mt-1 font-mono text-xs text-slate-500 tabular-nums">
            Available {kpis.totalAvailableUnits.toLocaleString()} · Reserved {kpis.totalReservedUnits.toLocaleString()}
          </p>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <p className="text-xs font-medium text-slate-500">Documents Pending Review</p>
          <p
            className={`mt-2 font-mono text-2xl font-bold tabular-nums ${
              kpis.pendingReviewDocsCount > 0 ? 'text-amber-700' : 'text-slate-900'
            }`}
          >
            {kpis.pendingReviewDocsCount}
          </p>
          <p className="mt-1 text-xs text-slate-500 tabular-nums">
            {kpis.unmappedLinesCount} unmapped SKU line(s)
          </p>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <p className="text-xs font-medium text-slate-500">Posted Receivings</p>
          <p className="mt-2 font-mono text-2xl font-bold text-slate-900 tabular-nums">
            {kpis.receivingPostedCount}
          </p>
          <p className="mt-1 text-xs text-slate-500 tabular-nums">
            {kpis.varianceOrDamagedLinesCount} variance / damaged item(s)
          </p>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <p className="text-xs font-medium text-slate-500">Active SKUs &amp; Master Data</p>
          <p className="mt-2 font-mono text-2xl font-bold text-slate-900 tabular-nums">
            {db.products.filter((p) => p.active).length}
          </p>
          <p className="mt-1 text-xs text-slate-500 tabular-nums">
            {kpis.activeSkusInStock} in stock · {kpis.lowStockSkusCount} below min · {db.locations.length} bins
          </p>
        </div>
      </section>

      {/* Quick Operational Shortcuts */}
      <section className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <button
          type="button"
          onClick={() => onNavigate('receiving')}
          className="flex items-start gap-3 rounded-lg border border-slate-200 bg-white p-4 text-left transition-colors hover:border-sky-400 hover:bg-sky-50/30"
        >
          <FileScan className="mt-0.5 h-5 w-5 shrink-0 text-sky-700" />
          <div>
            <p className="text-xs font-semibold text-slate-900">Upload &amp; Extract Invoice</p>
            <p className="mt-0.5 text-[11px] text-slate-500">AI OCR + Human Review &amp; Put-away</p>
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('inventory')}
          className="flex items-start gap-3 rounded-lg border border-slate-200 bg-white p-4 text-left transition-colors hover:border-sky-400 hover:bg-sky-50/30"
        >
          <Search className="mt-0.5 h-5 w-5 shrink-0 text-sky-700" />
          <div>
            <p className="text-xs font-semibold text-slate-900">Search Stock &amp; Scan Bin</p>
            <p className="mt-0.5 text-[11px] text-slate-500">Find SKU, Supplier Code, Bin or Serial</p>
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('movements')}
          className="flex items-start gap-3 rounded-lg border border-slate-200 bg-white p-4 text-left transition-colors hover:border-sky-400 hover:bg-sky-50/30"
        >
          <ArrowRightLeft className="mt-0.5 h-5 w-5 shrink-0 text-sky-700" />
          <div>
            <p className="text-xs font-semibold text-slate-900">Record Stock Movement</p>
            <p className="mt-0.5 text-[11px] text-slate-500">OUT, MOVE, ADJUST, Reserve &amp; Return</p>
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('master')}
          className="flex items-start gap-3 rounded-lg border border-slate-200 bg-white p-4 text-left transition-colors hover:border-sky-400 hover:bg-sky-50/30"
        >
          <Settings className="mt-0.5 h-5 w-5 shrink-0 text-sky-700" />
          <div>
            <p className="text-xs font-semibold text-slate-900">Manage Master Data</p>
            <p className="mt-0.5 text-[11px] text-slate-500">Products, Suppliers, Mappings &amp; Bins</p>
          </div>
        </button>
      </section>

      {/* Two-Column Operational Queues */}
      <section className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <div className="rounded-lg border border-slate-200 bg-white">
          <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
            <h3 className="font-display text-sm font-semibold text-slate-900">
              Pending Verification Queue
            </h3>
            <button
              type="button"
              onClick={() => onNavigate('receiving')}
              className="text-xs font-medium text-sky-700 hover:text-sky-900"
            >
              Open Queue →
            </button>
          </div>
          {pendingDocs.length === 0 ? (
            <div className="px-5 py-10 text-center text-xs text-slate-500">
              No pending documents waiting for human review.
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {pendingDocs.map((doc) => (
                <div
                  key={doc.documentId}
                  className="flex items-center justify-between gap-3 px-5 py-3 text-xs"
                >
                  <div>
                    <p className="font-mono font-semibold text-slate-900">
                      {doc.documentNo || doc.fileName}
                    </p>
                    <p className="text-[11px] text-slate-500">
                      {doc.supplierName || 'Unknown Supplier'} · {doc.documentType}
                    </p>
                  </div>
                  <span
                    className={`font-medium whitespace-nowrap ${
                      doc.status === 'Needs Correction' ? 'text-amber-700' : 'text-sky-700'
                    }`}
                  >
                    {doc.status}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-lg border border-slate-200 bg-white">
          <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
            <h3 className="font-display text-sm font-semibold text-slate-900">
              Recent Stock Transactions
            </h3>
            <button
              type="button"
              onClick={() => onNavigate('movements')}
              className="text-xs font-medium text-sky-700 hover:text-sky-900"
            >
              View Ledger →
            </button>
          </div>
          {recentTxs.length === 0 ? (
            <div className="px-5 py-10 text-center text-xs text-slate-500">
              No transactions posted in Google Sheets yet.
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {recentTxs.map((tx) => (
                <div
                  key={tx.transactionId}
                  className="flex items-center justify-between gap-3 px-5 py-3 text-xs"
                >
                  <div>
                    <p className="font-mono font-semibold text-slate-900">
                      {tx.type} · {tx.internalSku}
                    </p>
                    <p className="text-[11px] text-slate-500">
                      {tx.fromLocationId || '—'} → {tx.toLocationId || '—'} · {tx.confirmedBy}
                    </p>
                  </div>
                  <span className="font-mono font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                    {tx.qty} {tx.unit}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* Connected Google Workspace Resources Footer Card */}
      <section className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-slate-200 bg-white px-5 py-4 text-xs">
        <div className="flex flex-wrap items-center gap-6">
          <div className="flex items-center gap-2">
            <Database className="h-4 w-4 text-emerald-700" />
            <span className="text-slate-500">Google Sheets DB:</span>
            <a
              href={connection.spreadsheetUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 font-medium text-slate-900 hover:text-sky-700"
            >
              {connection.spreadsheetName}
              <ExternalLink className="h-3 w-3" />
            </a>
          </div>
          <div className="flex items-center gap-2">
            <FolderArchive className="h-4 w-4 text-sky-700" />
            <span className="text-slate-500">Drive Archive:</span>
            <a
              href={connection.driveFolderUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 font-medium text-slate-900 hover:text-sky-700"
            >
              {connection.driveFolderName}
              <ExternalLink className="h-3 w-3" />
            </a>
          </div>
        </div>
        <span className="font-mono text-[11px] text-slate-400">
          12 Schema Tabs · Live Sync
        </span>
      </section>
    </div>
  );
};
