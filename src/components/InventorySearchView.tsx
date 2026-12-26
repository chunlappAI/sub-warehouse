import React, { useMemo, useState } from 'react';
import { Camera, Layers, MapPin, Package, Search, X } from 'lucide-react';
import { InventoryRecord, WorkspaceDatabase } from '../types';
import { BarcodeScannerModal } from './BarcodeScannerModal';

interface InventorySearchViewProps {
  db: WorkspaceDatabase;
  onQuickMove?: (sku: string, locationId: string) => void;
}

export const InventorySearchView: React.FC<InventorySearchViewProps> = ({ db, onQuickMove }) => {
  const [query, setQuery] = useState('');
  const [viewMode, setViewMode] = useState<'by_sku' | 'by_bin'>('by_sku');
  const [stockFilter, setStockFilter] = useState<'all' | 'in_stock' | 'low_stock' | 'reserved'>('all');
  const [zoneFilter, setZoneFilter] = useState<string>('ALL');
  const [selectedSku, setSelectedSku] = useState<string | null>(null);
  const [scannerOpen, setScannerOpen] = useState(false);

  const zones = useMemo(() => {
    const set = new Set(db.locations.map((l) => l.zone).filter(Boolean));
    return Array.from(set).sort();
  }, [db.locations]);

  const locationMap = useMemo(() => new Map(db.locations.map((l) => [l.locationId, l])), [db.locations]);
  const productMap = useMemo(() => new Map(db.products.map((p) => [p.internalSku, p])), [db.products]);

  // Build lookup of supplier codes & document numbers per SKU for fast search
  const skuSearchIndex = useMemo(() => {
    const map = new Map<string, string>();
    const append = (sku: string, text: string) => {
      if (!sku || !text) return;
      map.set(sku, `${map.get(sku) || ''} ${text}`.toLowerCase());
    };

    db.products.forEach((p) =>
      append(p.internalSku, `${p.internalSku} ${p.description} ${p.brand} ${p.model} ${p.barcode}`)
    );
    db.mappings.forEach((m) =>
      append(m.internalSku, `${m.supplierItemCode} ${m.descriptionReference} ${m.supplierId}`)
    );
    db.inventory.forEach((inv) => {
      const loc = locationMap.get(inv.locationId);
      append(
        inv.internalSku,
        `${inv.locationId} ${inv.serialOrLotNo} ${loc?.zone || ''} ${loc?.rack || ''} ${loc?.bin || ''} ${loc?.barcode || ''}`
      );
    });
    db.transactions.forEach((tx) => append(tx.internalSku, `${tx.referenceId} ${tx.serialOrLotNo}`));
    db.documents.forEach((doc) => {
      const lines = db.documentLines.filter((l) => l.documentId === doc.documentId);
      lines.forEach((l) => {
        if (l.internalSku) {
          append(l.internalSku, `${doc.documentNo} ${doc.deliveryNo} ${doc.poNumber} ${doc.supplierName}`);
        }
      });
    });

    return map;
  }, [db, locationMap]);

  // Aggregate inventory by SKU
  const skuRows = useMemo(() => {
    const invBySku = new Map<string, InventoryRecord[]>();
    db.inventory.forEach((inv) => {
      if (zoneFilter !== 'ALL') {
        const loc = locationMap.get(inv.locationId);
        if (loc?.zone !== zoneFilter) return;
      }
      const list = invBySku.get(inv.internalSku) || [];
      list.push(inv);
      invBySku.set(inv.internalSku, list);
    });

    const allSkus = new Set<string>([
      ...db.products.map((p) => p.internalSku),
      ...Array.from(invBySku.keys()),
    ]);

    const q = query.trim().toLowerCase();

    return Array.from(allSkus)
      .map((sku) => {
        const prod = productMap.get(sku);
        const records = (invBySku.get(sku) || []).filter((r) => r.onHandQty > 0 || r.reservedQty > 0);
        const onHand = records.reduce((s, r) => s + r.onHandQty, 0);
        const reserved = records.reduce((s, r) => s + r.reservedQty, 0);
        const available = Number((onHand - reserved).toFixed(4));
        const supplierCodes = db.mappings
          .filter((m) => m.internalSku === sku)
          .map((m) => m.supplierItemCode);

        return {
          internalSku: sku,
          description: prod?.description || '(Unregistered SKU)',
          brand: prod?.brand || '',
          model: prod?.model || '',
          baseUnit: prod?.baseUnit || 'PCS',
          minStock: prod?.minStock || 0,
          serialLotControl: Boolean(prod?.serialLotControl),
          active: prod ? prod.active : true,
          onHand: Number(onHand.toFixed(4)),
          reserved: Number(reserved.toFixed(4)),
          available,
          binsCount: new Set(records.map((r) => r.locationId)).size,
          records,
          supplierCodes,
        };
      })
      .filter((row) => {
        if (zoneFilter !== 'ALL' && row.records.length === 0) return false;
        if (stockFilter === 'in_stock' && row.onHand <= 0) return false;
        if (stockFilter === 'low_stock' && !(row.minStock > 0 && row.onHand < row.minStock)) return false;
        if (stockFilter === 'reserved' && row.reserved <= 0) return false;
        if (q) {
          const hay = skuSearchIndex.get(row.internalSku) || row.internalSku.toLowerCase();
          return hay.includes(q);
        }
        return true;
      })
      .sort((a, b) => b.onHand - a.onHand || a.internalSku.localeCompare(b.internalSku));
  }, [db.products, db.inventory, db.mappings, productMap, locationMap, zoneFilter, stockFilter, query, skuSearchIndex]);

  // Aggregate inventory by Bin (supports 1 Bin holding multiple SKUs)
  const binRows = useMemo(() => {
    const q = query.trim().toLowerCase();
    const byLoc = new Map<string, InventoryRecord[]>();
    db.inventory.forEach((inv) => {
      if (inv.onHandQty <= 0 && inv.reservedQty <= 0) return;
      const list = byLoc.get(inv.locationId) || [];
      list.push(inv);
      byLoc.set(inv.locationId, list);
    });

    return db.locations
      .filter((loc) => (zoneFilter === 'ALL' ? true : loc.zone === zoneFilter))
      .map((loc) => {
        const items = byLoc.get(loc.locationId) || [];
        const totalOnHand = items.reduce((s, i) => s + i.onHandQty, 0);
        const totalReserved = items.reduce((s, i) => s + i.reservedQty, 0);
        return {
          location: loc,
          items,
          skuCount: new Set(items.map((i) => i.internalSku)).size,
          totalOnHand: Number(totalOnHand.toFixed(4)),
          totalReserved: Number(totalReserved.toFixed(4)),
        };
      })
      .filter((row) => {
        if (stockFilter === 'in_stock' && row.totalOnHand <= 0) return false;
        if (stockFilter === 'reserved' && row.totalReserved <= 0) return false;
        if (!q) return true;
        const locHay = `${row.location.locationId} ${row.location.zone} ${row.location.rack} ${row.location.shelf} ${row.location.bin} ${row.location.barcode}`.toLowerCase();
        if (locHay.includes(q)) return true;
        return row.items.some((i) => (skuSearchIndex.get(i.internalSku) || i.internalSku.toLowerCase()).includes(q));
      });
  }, [db.locations, db.inventory, zoneFilter, stockFilter, query, skuSearchIndex]);

  const selectedSkuDetail = useMemo(() => {
    if (!selectedSku) return null;
    const prod = productMap.get(selectedSku);
    const stockLines = db.inventory.filter(
      (i) => i.internalSku === selectedSku && (i.onHandQty > 0 || i.reservedQty > 0)
    );
    const mappings = db.mappings.filter((m) => m.internalSku === selectedSku);
    const history = db.transactions
      .filter((t) => t.internalSku === selectedSku)
      .sort((a, b) => (b.timestamp || '').localeCompare(a.timestamp || ''))
      .slice(0, 30);
    return { prod, stockLines, mappings, history };
  }, [selectedSku, productMap, db.inventory, db.mappings, db.transactions]);

  return (
    <div className="space-y-5">
      {/* Search & Filter Toolbar */}
      <section className="rounded-lg border border-slate-200 bg-white p-4">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-1 items-center gap-2">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search SKU, Supplier Code, Part Name, Bin ID, Serial/Lot, Invoice/PO No..."
                className="w-full rounded-md border border-slate-300 py-2 pl-9 pr-8 text-xs text-slate-900 placeholder:text-slate-400 focus:border-sky-600 focus:outline-none focus:ring-1 focus:ring-sky-600"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  className="absolute right-2.5 top-2.5 text-slate-400 hover:text-slate-600"
                  aria-label="Clear search"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
            <button
              type="button"
              onClick={() => setScannerOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3.5 py-2 text-xs font-medium text-white hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              <Camera className="h-3.5 w-3.5" />
              Scan Barcode
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={zoneFilter}
              onChange={(e) => setZoneFilter(e.target.value)}
              className="rounded-md border border-slate-300 bg-white px-2.5 py-2 text-xs text-slate-700"
            >
              <option value="ALL">All Zones</option>
              {zones.map((z) => (
                <option key={z} value={z}>
                  Zone {z}
                </option>
              ))}
            </select>

            <div className="flex items-center gap-1 rounded-md bg-slate-100 p-1">
              {(
                [
                  { id: 'all', label: 'All' },
                  { id: 'in_stock', label: 'In Stock' },
                  { id: 'low_stock', label: 'Low Stock' },
                  { id: 'reserved', label: 'Reserved' },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setStockFilter(f.id)}
                  className={`rounded px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    stockFilter === f.id
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1 rounded-md bg-slate-100 p-1">
              <button
                type="button"
                onClick={() => setViewMode('by_sku')}
                className={`inline-flex items-center gap-1 rounded px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  viewMode === 'by_sku'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Package className="h-3 w-3" />
                By SKU
              </button>
              <button
                type="button"
                onClick={() => setViewMode('by_bin')}
                className={`inline-flex items-center gap-1 rounded px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  viewMode === 'by_bin'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <MapPin className="h-3 w-3" />
                By Bin
              </button>
            </div>
          </div>
        </div>
      </section>

      <div className={`grid grid-cols-1 gap-5 ${selectedSkuDetail ? 'xl:grid-cols-12' : ''}`}>
        {/* Main Inventory Grid */}
        <section
          className={`rounded-lg border border-slate-200 bg-white ${
            selectedSkuDetail ? 'xl:col-span-7' : ''
          }`}
        >
          {viewMode === 'by_sku' ? (
            skuRows.length === 0 ? (
              <div className="px-6 py-14 text-center">
                <Layers className="mx-auto h-8 w-8 text-slate-300" />
                <p className="mt-2 text-sm font-medium text-slate-700">No inventory records match</p>
                <p className="mt-1 text-xs text-slate-500">
                  Add SKUs in Master Data and post verified receiving documents to populate live stock balances.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 bg-slate-50 text-slate-500">
                    <tr>
                      <th className="px-4 py-2.5 font-medium">Internal SKU</th>
                      <th className="px-4 py-2.5 font-medium">Part Description</th>
                      <th className="px-4 py-2.5 font-medium">Bins</th>
                      <th className="px-4 py-2.5 text-right font-medium">On-Hand</th>
                      <th className="px-4 py-2.5 text-right font-medium">Reserved</th>
                      <th className="px-4 py-2.5 text-right font-medium">Available</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {skuRows.map((row) => {
                      const isLow = row.minStock > 0 && row.onHand < row.minStock;
                      const isSelected = selectedSku === row.internalSku;
                      return (
                        <tr
                          key={row.internalSku}
                          onClick={() => setSelectedSku(row.internalSku)}
                          className={`cursor-pointer transition-colors ${
                            isSelected ? 'bg-sky-50/70' : 'hover:bg-slate-50'
                          }`}
                        >
                          <td className="px-4 py-3 whitespace-nowrap">
                            <div className="font-mono font-semibold text-slate-900">{row.internalSku}</div>
                            {row.supplierCodes.length > 0 && (
                              <div className="font-mono text-[11px] text-slate-500">
                                Sup: {row.supplierCodes.slice(0, 2).join(', ')}
                                {row.supplierCodes.length > 2 ? ` +${row.supplierCodes.length - 2}` : ''}
                              </div>
                            )}
                          </td>
                          <td className="px-4 py-3">
                            <div className="font-medium text-slate-800">{row.description}</div>
                            <div className="text-[11px] text-slate-500">
                              {[row.brand, row.model, row.serialLotControl ? 'Serial/Lot Controlled' : '']
                                .filter(Boolean)
                                .join(' · ') || row.baseUnit}
                            </div>
                          </td>
                          <td className="px-4 py-3 font-mono text-slate-600 tabular-nums whitespace-nowrap">
                            {row.records.length > 0
                              ? row.records
                                  .slice(0, 2)
                                  .map((r) => r.locationId)
                                  .join(', ') + (row.records.length > 2 ? ` +${row.records.length - 2}` : '')
                              : '-'}
                          </td>
                          <td className="px-4 py-3 text-right font-mono font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                            {row.onHand} <span className="font-normal text-slate-400">{row.baseUnit}</span>
                            {isLow && (
                              <span className="block text-[10px] font-medium text-amber-700">
                                Below Min ({row.minStock})
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-3 text-right font-mono text-slate-600 tabular-nums whitespace-nowrap">
                            {row.reserved}
                          </td>
                          <td className="px-4 py-3 text-right font-mono font-semibold text-emerald-700 tabular-nums whitespace-nowrap">
                            {row.available}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )
          ) : binRows.length === 0 ? (
            <div className="px-6 py-14 text-center">
              <MapPin className="mx-auto h-8 w-8 text-slate-300" />
              <p className="mt-2 text-sm font-medium text-slate-700">No bin locations found</p>
              <p className="mt-1 text-xs text-slate-500">
                Create Zone / Rack / Shelf / Bin locations in Master Data.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 text-slate-500">
                  <tr>
                    <th className="px-4 py-2.5 font-medium">Bin Location</th>
                    <th className="px-4 py-2.5 font-medium">Zone / Rack / Shelf / Bin</th>
                    <th className="px-4 py-2.5 font-medium">Stored SKUs (Multi-SKU)</th>
                    <th className="px-4 py-2.5 text-right font-medium">Total On-Hand</th>
                    <th className="px-4 py-2.5 text-right font-medium">Reserved</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {binRows.map((row) => (
                    <tr key={row.location.locationId} className="hover:bg-slate-50">
                      <td className="px-4 py-3 font-mono font-semibold text-slate-900 whitespace-nowrap">
                        {row.location.locationId}
                      </td>
                      <td className="px-4 py-3 font-mono text-slate-600 whitespace-nowrap">
                        {row.location.zone} / {row.location.rack} / {row.location.shelf} / {row.location.bin}
                      </td>
                      <td className="px-4 py-3">
                        {row.items.length === 0 ? (
                          <span className="text-slate-400">Empty bin</span>
                        ) : (
                          <div className="space-y-1">
                            {row.items.map((item) => (
                              <button
                                key={item.inventoryKey}
                                type="button"
                                onClick={() => setSelectedSku(item.internalSku)}
                                className="flex items-center gap-2 text-left hover:text-sky-700"
                              >
                                <span className="font-mono font-medium text-slate-900">
                                  {item.internalSku}
                                </span>
                                {item.serialOrLotNo && (
                                  <span className="font-mono text-[11px] text-slate-500">
                                    S/N: {item.serialOrLotNo}
                                  </span>
                                )}
                                <span className="font-mono text-[11px] text-slate-600 tabular-nums">
                                  ({item.onHandQty} on-hand)
                                </span>
                              </button>
                            ))}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right font-mono font-semibold text-slate-900 tabular-nums">
                        {row.totalOnHand}
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-slate-600 tabular-nums">
                        {row.totalReserved}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* Right Detail Panel: Bin Breakdown + Supplier Mappings + Transaction History */}
        {selectedSkuDetail && selectedSku && (
          <aside className="space-y-4 rounded-lg border border-slate-200 bg-white p-5 xl:col-span-5">
            <div className="flex items-start justify-between gap-3 border-b border-slate-200 pb-3">
              <div>
                <p className="font-mono text-sm font-bold text-slate-900">{selectedSku}</p>
                <p className="mt-0.5 text-xs text-slate-600">
                  {selectedSkuDetail.prod?.description || 'Product detail'}
                </p>
                <p className="mt-1 text-[11px] text-slate-500">
                  {[
                    selectedSkuDetail.prod?.brand,
                    selectedSkuDetail.prod?.model,
                    `Unit: ${selectedSkuDetail.prod?.baseUnit || 'PCS'}`,
                    selectedSkuDetail.prod?.barcode ? `Barcode: ${selectedSkuDetail.prod.barcode}` : '',
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedSku(null)}
                className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                aria-label="Close SKU details"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Bin & Serial Breakdown */}
            <div>
              <h4 className="mb-2 text-xs font-semibold text-slate-700">
                Stock by Bin &amp; Serial / Lot
              </h4>
              {selectedSkuDetail.stockLines.length === 0 ? (
                <p className="text-xs text-slate-500">Zero stock currently on hand.</p>
              ) : (
                <div className="divide-y divide-slate-100 rounded-md border border-slate-200">
                  {selectedSkuDetail.stockLines.map((line) => {
                    const avail = Number((line.onHandQty - line.reservedQty).toFixed(4));
                    return (
                      <div
                        key={line.inventoryKey}
                        className="flex items-center justify-between gap-2 px-3 py-2 text-xs"
                      >
                        <div>
                          <span className="font-mono font-semibold text-slate-900">
                            {line.locationId}
                          </span>
                          {line.serialOrLotNo && (
                            <span className="ml-2 font-mono text-[11px] text-slate-500">
                              S/N {line.serialOrLotNo}
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-3">
                          <span className="font-mono tabular-nums text-slate-700">
                            On-hand: <strong>{line.onHandQty}</strong> · Res: {line.reservedQty} · Avail:{' '}
                            <strong className="text-emerald-700">{avail}</strong>
                          </span>
                          {onQuickMove && (
                            <button
                              type="button"
                              onClick={() => onQuickMove(selectedSku, line.locationId)}
                              className="text-[11px] font-medium text-sky-700 hover:text-sky-900"
                            >
                              Move/Out
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Supplier Mappings */}
            <div>
              <h4 className="mb-2 text-xs font-semibold text-slate-700">
                Approved Supplier SKU Mappings ({selectedSkuDetail.mappings.length})
              </h4>
              {selectedSkuDetail.mappings.length === 0 ? (
                <p className="text-xs text-slate-500">No supplier code mappings yet.</p>
              ) : (
                <div className="space-y-1 text-xs text-slate-600">
                  {selectedSkuDetail.mappings.map((m) => (
                    <div key={m.mappingId} className="flex items-center justify-between font-mono">
                      <span>
                        {m.supplierId} · {m.supplierItemCode}
                      </span>
                      <span className="text-[11px] text-slate-500 tabular-nums">
                        1 {m.supplierUnit} = {m.conversionFactor} {selectedSkuDetail.prod?.baseUnit || 'PCS'}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Recent Movement History */}
            <div>
              <h4 className="mb-2 text-xs font-semibold text-slate-700">
                Movement History (Latest {selectedSkuDetail.history.length})
              </h4>
              {selectedSkuDetail.history.length === 0 ? (
                <p className="text-xs text-slate-500">No transactions recorded for this SKU.</p>
              ) : (
                <div className="max-h-64 divide-y divide-slate-100 overflow-y-auto rounded-md border border-slate-200">
                  {selectedSkuDetail.history.map((tx) => (
                    <div key={tx.transactionId} className="px-3 py-2 text-xs">
                      <div className="flex items-center justify-between">
                        <span className="font-mono font-semibold text-slate-800">
                          {tx.type} · {tx.qty > 0 ? `+${tx.qty}` : tx.qty} {tx.unit}
                        </span>
                        <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                          {tx.timestamp ? new Date(tx.timestamp).toLocaleString() : '-'}
                        </span>
                      </div>
                      <div className="mt-0.5 text-[11px] text-slate-500">
                        {tx.fromLocationId && `From ${tx.fromLocationId}`}
                        {tx.fromLocationId && tx.toLocationId && ' → '}
                        {tx.toLocationId && `To ${tx.toLocationId}`}
                        {tx.referenceId ? ` · Ref: ${tx.referenceId}` : ''}
                      </div>
                      {tx.reason && <div className="mt-0.5 text-[11px] text-slate-600">{tx.reason}</div>}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </aside>
        )}
      </div>

      <BarcodeScannerModal
        open={scannerOpen}
        title="Scan SKU or Bin Barcode to Search"
        onScan={(code) => setQuery(code)}
        onClose={() => setScannerOpen(false)}
      />
    </div>
  );
};
