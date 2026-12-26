import React, { useState } from 'react';
import { Camera, Link2, MapPin, Package, Plus, Truck } from 'lucide-react';
import {
  AuditLogRecord,
  LocationRecord,
  ProductRecord,
  SupplierRecord,
  SupplierSkuMapping,
  WorkspaceConnection,
  WorkspaceDatabase,
} from '../types';
import { generateId } from '../services/inventoryEngine';
import {
  appendSheetRows,
  replaceTabRows,
  serializeAuditLog,
  serializeLocation,
  serializeMapping,
  serializeProduct,
  serializeSupplier,
} from '../services/workspaceService';
import { ConfirmDialogConfig } from './ConfirmModal';
import { BarcodeScannerModal } from './BarcodeScannerModal';

interface MasterDataViewProps {
  db: WorkspaceDatabase;
  token: string;
  connection: WorkspaceConnection;
  userEmail: string;
  onRefresh: () => Promise<void>;
  onRequestConfirm: (config: ConfirmDialogConfig) => void;
  onNotify: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

export const MasterDataView: React.FC<MasterDataViewProps> = ({
  db,
  token,
  connection,
  userEmail,
  onRefresh,
  onRequestConfirm,
  onNotify,
}) => {
  const [subTab, setSubTab] = useState<'products' | 'suppliers' | 'mappings' | 'locations'>('products');
  const [scannerTarget, setScannerTarget] = useState<'product_barcode' | 'location_barcode' | null>(null);

  // Product form
  const [sku, setSku] = useState('');
  const [prodDesc, setProdDesc] = useState('');
  const [brand, setBrand] = useState('');
  const [model, setModel] = useState('');
  const [baseUnit, setBaseUnit] = useState('PCS');
  const [prodBarcode, setProdBarcode] = useState('');
  const [serialLotControl, setSerialLotControl] = useState(false);
  const [minStock, setMinStock] = useState(0);

  // Supplier form
  const [supplierId, setSupplierId] = useState('');
  const [supplierName, setSupplierName] = useState('');
  const [supplierContact, setSupplierContact] = useState('');
  const [supplierNotes, setSupplierNotes] = useState('');

  // Mapping form
  const [mapSupplierId, setMapSupplierId] = useState('');
  const [mapSupplierCode, setMapSupplierCode] = useState('');
  const [mapInternalSku, setMapInternalSku] = useState('');
  const [mapDescRef, setMapDescRef] = useState('');
  const [mapSupplierUnit, setMapSupplierUnit] = useState('PCS');
  const [mapConversionFactor, setMapConversionFactor] = useState(1);

  // Location form
  const [zone, setZone] = useState('A');
  const [rack, setRack] = useState('R01');
  const [shelf, setShelf] = useState('S01');
  const [bin, setBin] = useState('B01');
  const [locBarcode, setLocBarcode] = useState('');

  const handleSaveProduct = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanSku = sku.trim().toUpperCase();
    if (!cleanSku || !prodDesc.trim()) {
      onNotify('Internal SKU and Description are required.', 'error');
      return;
    }
    const existing = db.products.find((p) => p.internalSku.toUpperCase() === cleanSku);
    const record: ProductRecord = {
      internalSku: cleanSku,
      description: prodDesc.trim(),
      brand: brand.trim(),
      model: model.trim(),
      baseUnit: baseUnit.trim().toUpperCase() || 'PCS',
      barcode: prodBarcode.trim() || cleanSku,
      serialLotControl,
      minStock: Math.max(0, Number(minStock) || 0),
      active: true,
    };

    onRequestConfirm({
      title: existing ? `Update Product ${cleanSku}?` : `Add Product ${cleanSku} to Google Sheets?`,
      description: `${existing ? 'Update' : 'Create'} product master record for ${cleanSku} (${record.description}).`,
      details: [
        `Tab: Products`,
        `SKU: ${record.internalSku} · Unit: ${record.baseUnit} · Serial/Lot: ${record.serialLotControl ? 'Required' : 'Optional'}`,
      ],
      confirmLabel: existing ? 'Update Product' : 'Add Product',
      onConfirm: async () => {
        const next = existing
          ? db.products.map((p) => (p.internalSku.toUpperCase() === cleanSku ? record : p))
          : [...db.products, record];
        await replaceTabRows(token, connection.spreadsheetId, 'Products', next.map(serializeProduct));
        const audit: AuditLogRecord = {
          logId: generateId('AUD'),
          entity: 'Product',
          entityId: cleanSku,
          action: existing ? 'UPDATE_PRODUCT' : 'CREATE_PRODUCT',
          beforeJson: existing ? JSON.stringify(existing) : '',
          afterJson: JSON.stringify(record),
          reason: 'Master data update',
          userEmail,
          timestamp: new Date().toISOString(),
        };
        await appendSheetRows(token, connection.spreadsheetId, 'Audit_Logs', [serializeAuditLog(audit)]);
        await onRefresh();
        setSku('');
        setProdDesc('');
        setBrand('');
        setModel('');
        setProdBarcode('');
        setMinStock(0);
        setSerialLotControl(false);
        onNotify(`Product ${cleanSku} saved to Google Sheets.`, 'success');
      },
    });
  };

  const handleToggleProductActive = (prod: ProductRecord) => {
    const updated = { ...prod, active: !prod.active };
    onRequestConfirm({
      title: `${updated.active ? 'Activate' : 'Deactivate'} SKU ${prod.internalSku}?`,
      description: `Change Active Status of ${prod.internalSku} to ${updated.active ? 'Active' : 'Inactive'} in the Products sheet.`,
      details: [`Tab: Products · ${prod.internalSku} -> active=${updated.active}`],
      confirmLabel: 'Confirm Change',
      onConfirm: async () => {
        const next = db.products.map((p) => (p.internalSku === prod.internalSku ? updated : p));
        await replaceTabRows(token, connection.spreadsheetId, 'Products', next.map(serializeProduct));
        await onRefresh();
        onNotify(`SKU ${prod.internalSku} updated.`, 'info');
      },
    });
  };

  const handleSaveSupplier = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanId = (supplierId.trim() || generateId('SUP')).toUpperCase();
    if (!supplierName.trim()) {
      onNotify('Supplier Name is required.', 'error');
      return;
    }
    const existing = db.suppliers.find((s) => s.supplierId.toUpperCase() === cleanId);
    const record: SupplierRecord = {
      supplierId: cleanId,
      supplierName: supplierName.trim(),
      contact: supplierContact.trim(),
      documentProfileNotes: supplierNotes.trim(),
      active: true,
    };

    onRequestConfirm({
      title: existing ? `Update Supplier ${cleanId}?` : `Add Supplier ${record.supplierName}?`,
      description: `Write supplier record to the Suppliers tab in Google Sheets.`,
      details: [`Tab: Suppliers`, `${record.supplierId} · ${record.supplierName}`],
      confirmLabel: 'Save Supplier',
      onConfirm: async () => {
        const next = existing
          ? db.suppliers.map((s) => (s.supplierId.toUpperCase() === cleanId ? record : s))
          : [...db.suppliers, record];
        await replaceTabRows(token, connection.spreadsheetId, 'Suppliers', next.map(serializeSupplier));
        const audit: AuditLogRecord = {
          logId: generateId('AUD'),
          entity: 'Supplier',
          entityId: cleanId,
          action: existing ? 'UPDATE_SUPPLIER' : 'CREATE_SUPPLIER',
          beforeJson: existing ? JSON.stringify(existing) : '',
          afterJson: JSON.stringify(record),
          reason: 'Supplier master update',
          userEmail,
          timestamp: new Date().toISOString(),
        };
        await appendSheetRows(token, connection.spreadsheetId, 'Audit_Logs', [serializeAuditLog(audit)]);
        await onRefresh();
        setSupplierId('');
        setSupplierName('');
        setSupplierContact('');
        setSupplierNotes('');
        onNotify(`Supplier ${record.supplierName} saved.`, 'success');
      },
    });
  };

  const handleSaveMapping = (e: React.FormEvent) => {
    e.preventDefault();
    if (!mapSupplierId || !mapSupplierCode.trim() || !mapInternalSku) {
      onNotify('Supplier, Supplier Item Code, and Internal SKU are all required.', 'error');
      return;
    }
    const factor = Number(mapConversionFactor);
    if (!Number.isFinite(factor) || factor <= 0) {
      onNotify('Conversion Factor must be a positive number.', 'error');
      return;
    }
    const existing = db.mappings.find(
      (m) =>
        m.supplierId === mapSupplierId &&
        m.supplierItemCode.trim().toUpperCase() === mapSupplierCode.trim().toUpperCase()
    );
    const record: SupplierSkuMapping = {
      mappingId: existing?.mappingId || generateId('MAP'),
      supplierId: mapSupplierId,
      supplierItemCode: mapSupplierCode.trim(),
      internalSku: mapInternalSku,
      descriptionReference: mapDescRef.trim(),
      supplierUnit: mapSupplierUnit.trim().toUpperCase() || 'PCS',
      conversionFactor: factor,
      effectiveDate: new Date().toISOString().slice(0, 10),
      approvedBy: userEmail,
    };

    onRequestConfirm({
      title: existing ? 'Update Supplier SKU Mapping?' : 'Approve New Supplier SKU Mapping?',
      description: `Map supplier code "${record.supplierItemCode}" (1 ${record.supplierUnit} = ${record.conversionFactor} base units) to Internal SKU "${record.internalSku}".`,
      details: [
        `Tab: Supplier_SKU_Mapping`,
        `${record.supplierId} · ${record.supplierItemCode} -> ${record.internalSku}`,
      ],
      confirmLabel: 'Save Mapping',
      onConfirm: async () => {
        const next = existing
          ? db.mappings.map((m) => (m.mappingId === existing.mappingId ? record : m))
          : [...db.mappings, record];
        await replaceTabRows(
          token,
          connection.spreadsheetId,
          'Supplier_SKU_Mapping',
          next.map(serializeMapping)
        );
        const audit: AuditLogRecord = {
          logId: generateId('AUD'),
          entity: 'Supplier_SKU_Mapping',
          entityId: record.mappingId,
          action: existing ? 'UPDATE_MAPPING' : 'APPROVE_MAPPING',
          beforeJson: existing ? JSON.stringify(existing) : '',
          afterJson: JSON.stringify(record),
          reason: 'Manual SKU mapping approval',
          userEmail,
          timestamp: new Date().toISOString(),
        };
        await appendSheetRows(token, connection.spreadsheetId, 'Audit_Logs', [serializeAuditLog(audit)]);
        await onRefresh();
        setMapSupplierCode('');
        setMapDescRef('');
        setMapConversionFactor(1);
        onNotify(`Mapping ${record.supplierItemCode} -> ${record.internalSku} saved.`, 'success');
      },
    });
  };

  const handleSaveLocation = (e: React.FormEvent) => {
    e.preventDefault();
    const z = zone.trim().toUpperCase();
    const r = rack.trim().toUpperCase();
    const s = shelf.trim().toUpperCase();
    const b = bin.trim().toUpperCase();
    if (!z || !r || !s || !b) {
      onNotify('Zone, Rack, Shelf, and Bin are all required.', 'error');
      return;
    }
    const locId = `${z}-${r}-${s}-${b}`;
    const existing = db.locations.find((l) => l.locationId.toUpperCase() === locId);
    const record: LocationRecord = {
      locationId: locId,
      zone: z,
      rack: r,
      shelf: s,
      bin: b,
      barcode: locBarcode.trim() || locId,
      active: true,
    };

    onRequestConfirm({
      title: existing ? `Update Bin Location ${locId}?` : `Create Bin Location ${locId}?`,
      description: `Save storage bin ${locId} (Zone ${z} / Rack ${r} / Shelf ${s} / Bin ${b}) in Google Sheets.`,
      details: [`Tab: Locations`, `Location ID: ${locId} · Barcode: ${record.barcode}`],
      confirmLabel: 'Save Location',
      onConfirm: async () => {
        const next = existing
          ? db.locations.map((l) => (l.locationId.toUpperCase() === locId ? record : l))
          : [...db.locations, record];
        await replaceTabRows(token, connection.spreadsheetId, 'Locations', next.map(serializeLocation));
        const audit: AuditLogRecord = {
          logId: generateId('AUD'),
          entity: 'Location',
          entityId: locId,
          action: existing ? 'UPDATE_LOCATION' : 'CREATE_LOCATION',
          beforeJson: existing ? JSON.stringify(existing) : '',
          afterJson: JSON.stringify(record),
          reason: 'Bin location master update',
          userEmail,
          timestamp: new Date().toISOString(),
        };
        await appendSheetRows(token, connection.spreadsheetId, 'Audit_Logs', [serializeAuditLog(audit)]);
        await onRefresh();
        setLocBarcode('');
        onNotify(`Bin location ${locId} saved.`, 'success');
      },
    });
  };

  return (
    <div className="space-y-5">
      {/* Sub-navigation tabs */}
      <div className="flex flex-wrap items-center gap-1 rounded-md border border-slate-200 bg-white p-1.5">
        {(
          [
            { id: 'products', label: `Products (${db.products.length})`, icon: Package },
            { id: 'suppliers', label: `Suppliers (${db.suppliers.length})`, icon: Truck },
            { id: 'mappings', label: `SKU Mapping (${db.mappings.length})`, icon: Link2 },
            { id: 'locations', label: `Bins / Locations (${db.locations.length})`, icon: MapPin },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSubTab(tab.id)}
              className={`inline-flex items-center gap-1.5 rounded px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                subTab === tab.id
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* PRODUCTS TAB */}
      {subTab === 'products' && (
        <div className="space-y-5">
          <form onSubmit={handleSaveProduct} className="rounded-lg border border-slate-200 bg-white p-5">
            <h3 className="font-display text-sm font-semibold text-slate-900">
              Add or Update Product Master (Internal SKU)
            </h3>
            <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-12">
              <div className="sm:col-span-3">
                <label className="block text-xs font-medium text-slate-600">Internal SKU *</label>
                <input
                  type="text"
                  value={sku}
                  onChange={(e) => setSku(e.target.value)}
                  placeholder="e.g. TCK-1511N"
                  className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-2 font-mono text-xs uppercase"
                />
              </div>
              <div className="sm:col-span-5">
                <label className="block text-xs font-medium text-slate-600">Description *</label>
                <input
                  type="text"
                  value={prodDesc}
                  onChange={(e) => setProdDesc(e.target.value)}
                  placeholder="Part name and specification"
                  className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-2 text-xs"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-600">Brand</label>
                <input
                  type="text"
                  value={brand}
                  onChange={(e) => setBrand(e.target.value)}
                  placeholder="e.g. BOSCH"
                  className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-2 text-xs"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-600">Model</label>
                <input
                  type="text"
                  value={model}
                  onChange={(e) => setModel(e.target.value)}
                  placeholder="Model / Spec"
                  className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-2 text-xs"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-600">Base Unit *</label>
                <input
                  type="text"
                  value={baseUnit}
                  onChange={(e) => setBaseUnit(e.target.value.toUpperCase())}
                  placeholder="PCS"
                  className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-2 font-mono text-xs uppercase"
                />
              </div>
              <div className="sm:col-span-3">
                <div className="flex items-center justify-between">
                  <label className="block text-xs font-medium text-slate-600">Barcode / QR</label>
                  <button
                    type="button"
                    onClick={() => setScannerTarget('product_barcode')}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-sky-700"
                  >
                    <Camera className="h-3 w-3" />
                    Scan
                  </button>
                </div>
                <input
                  type="text"
                  value={prodBarcode}
                  onChange={(e) => setProdBarcode(e.target.value)}
                  placeholder="Defaults to SKU"
                  className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-2 font-mono text-xs"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-600">Min Stock Alert</label>
                <input
                  type="number"
                  min="0"
                  value={minStock}
                  onChange={(e) => setMinStock(Number(e.target.value) || 0)}
                  className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-2 font-mono text-xs tabular-nums"
                />
              </div>
              <div className="flex items-end sm:col-span-3">
                <label className="flex cursor-pointer items-center gap-2 pb-2 text-xs text-slate-700">
                  <input
                    type="checkbox"
                    checked={serialLotControl}
                    onChange={(e) => setSerialLotControl(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-sky-700"
                  />
                  Require Serial / Lot No.
                </label>
              </div>
              <div className="flex items-end justify-end sm:col-span-2">
                <button
                  type="submit"
                  className="inline-flex w-full items-center justify-center gap-1.5 rounded-md bg-sky-700 px-3 py-2 text-xs font-semibold text-white hover:bg-sky-800 whitespace-nowrap"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Save SKU
                </button>
              </div>
            </div>
          </form>

          <div className="rounded-lg border border-slate-200 bg-white overflow-x-auto">
            {db.products.length === 0 ? (
              <div className="px-6 py-10 text-center text-xs text-slate-500">
                No products registered yet. Add your first Internal SKU above.
              </div>
            ) : (
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 text-slate-500">
                  <tr>
                    <th className="px-4 py-2.5 font-medium">Internal SKU</th>
                    <th className="px-4 py-2.5 font-medium">Description</th>
                    <th className="px-4 py-2.5 font-medium">Brand / Model</th>
                    <th className="px-4 py-2.5 font-medium">Unit</th>
                    <th className="px-4 py-2.5 font-medium">Barcode</th>
                    <th className="px-4 py-2.5 font-medium">Serial/Lot</th>
                    <th className="px-4 py-2.5 text-right font-medium">Min</th>
                    <th className="px-4 py-2.5 text-right font-medium">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {db.products.map((p) => (
                    <tr key={p.internalSku} className="hover:bg-slate-50">
                      <td className="px-4 py-2.5 font-mono font-semibold text-slate-900">{p.internalSku}</td>
                      <td className="px-4 py-2.5 text-slate-700">{p.description}</td>
                      <td className="px-4 py-2.5 text-slate-600">{[p.brand, p.model].filter(Boolean).join(' / ') || '-'}</td>
                      <td className="px-4 py-2.5 font-mono text-slate-700">{p.baseUnit}</td>
                      <td className="px-4 py-2.5 font-mono text-slate-500">{p.barcode || '-'}</td>
                      <td className="px-4 py-2.5 text-slate-600">{p.serialLotControl ? 'Required' : 'Optional'}</td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-600">{p.minStock}</td>
                      <td className="px-4 py-2.5 text-right">
                        <button
                          type="button"
                          onClick={() => handleToggleProductActive(p)}
                          className={`text-xs font-medium ${p.active ? 'text-emerald-700 hover:text-emerald-900' : 'text-slate-400 hover:text-slate-700'}`}
                        >
                          {p.active ? 'Active' : 'Inactive'}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}

      {/* SUPPLIERS TAB */}
      {subTab === 'suppliers' && (
        <div className="space-y-5">
          <form onSubmit={handleSaveSupplier} className="rounded-lg border border-slate-200 bg-white p-5">
            <h3 className="font-display text-sm font-semibold text-slate-900">Add or Update Supplier</h3>
            <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-12">
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-600">Supplier ID</label>
                <input
                  type="text"
                  value={supplierId}
                  onChange={(e) => setSupplierId(e.target.value)}
                  placeholder="Auto if blank"
                  className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-2 font-mono text-xs uppercase"
                />
              </div>
              <div className="sm:col-span-4">
                <label className="block text-xs font-medium text-slate-600">Supplier Name *</label>
                <input
                  type="text"
                  value={supplierName}
                  onChange={(e) => setSupplierName(e.target.value)}
                  placeholder="e.g. BOSCH, Seri Wathana Enterprise"
                  className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-2 text-xs"
                />
              </div>
              <div className="sm:col-span-3">
                <label className="block text-xs font-medium text-slate-600">Contact</label>
                <input
                  type="text"
                  value={supplierContact}
                  onChange={(e) => setSupplierContact(e.target.value)}
                  placeholder="Phone / Email"
                  className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-2 text-xs"
                />
              </div>
              <div className="sm:col-span-3">
                <label className="block text-xs font-medium text-slate-600">Document Profile Note</label>
                <input
                  type="text"
                  value={supplierNotes}
                  onChange={(e) => setSupplierNotes(e.target.value)}
                  placeholder="e.g. Thai Tax Invoice / EN Material No."
                  className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-2 text-xs"
                />
              </div>
            </div>
            <div className="mt-3 flex justify-end">
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 rounded-md bg-sky-700 px-4 py-2 text-xs font-semibold text-white hover:bg-sky-800"
              >
                <Plus className="h-3.5 w-3.5" />
                Save Supplier
              </button>
            </div>
          </form>

          <div className="rounded-lg border border-slate-200 bg-white overflow-x-auto">
            {db.suppliers.length === 0 ? (
              <div className="px-6 py-10 text-center text-xs text-slate-500">
                No suppliers registered yet.
              </div>
            ) : (
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 text-slate-500">
                  <tr>
                    <th className="px-4 py-2.5 font-medium">Supplier ID</th>
                    <th className="px-4 py-2.5 font-medium">Supplier Name</th>
                    <th className="px-4 py-2.5 font-medium">Contact</th>
                    <th className="px-4 py-2.5 font-medium">Document Profile Notes</th>
                    <th className="px-4 py-2.5 text-right font-medium">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {db.suppliers.map((s) => (
                    <tr key={s.supplierId} className="hover:bg-slate-50">
                      <td className="px-4 py-2.5 font-mono font-semibold text-slate-900">{s.supplierId}</td>
                      <td className="px-4 py-2.5 font-medium text-slate-800">{s.supplierName}</td>
                      <td className="px-4 py-2.5 text-slate-600">{s.contact || '-'}</td>
                      <td className="px-4 py-2.5 text-slate-500">{s.documentProfileNotes || '-'}</td>
                      <td className="px-4 py-2.5 text-right font-medium text-emerald-700">
                        {s.active ? 'Active' : 'Inactive'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}

      {/* SKU MAPPINGS TAB */}
      {subTab === 'mappings' && (
        <div className="space-y-5">
          <form onSubmit={handleSaveMapping} className="rounded-lg border border-slate-200 bg-white p-5">
            <h3 className="font-display text-sm font-semibold text-slate-900">
              Approve Supplier Item Code → Internal SKU Mapping &amp; Unit Conversion
            </h3>
            <p className="mt-0.5 text-xs text-slate-500">
              AI only auto-fills Internal SKU when an approved exact match exists in this table.
            </p>
            <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-12">
              <div className="sm:col-span-3">
                <label className="block text-xs font-medium text-slate-600">Supplier *</label>
                <select
                  value={mapSupplierId}
                  onChange={(e) => setMapSupplierId(e.target.value)}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 text-xs"
                >
                  <option value="">-- Select Supplier --</option>
                  {db.suppliers.map((s) => (
                    <option key={s.supplierId} value={s.supplierId}>
                      {s.supplierId} · {s.supplierName}
                    </option>
                  ))}
                </select>
              </div>
              <div className="sm:col-span-3">
                <label className="block text-xs font-medium text-slate-600">Supplier Item Code *</label>
                <input
                  type="text"
                  value={mapSupplierCode}
                  onChange={(e) => setMapSupplierCode(e.target.value)}
                  placeholder="Code on Invoice"
                  className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-2 font-mono text-xs"
                />
              </div>
              <div className="sm:col-span-3">
                <label className="block text-xs font-medium text-slate-600">Internal SKU *</label>
                <select
                  value={mapInternalSku}
                  onChange={(e) => setMapInternalSku(e.target.value)}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 font-mono text-xs"
                >
                  <option value="">-- Select Internal SKU --</option>
                  {db.products.filter((p) => p.active).map((p) => (
                    <option key={p.internalSku} value={p.internalSku}>
                      {p.internalSku} ({p.baseUnit})
                    </option>
                  ))}
                </select>
              </div>
              <div className="sm:col-span-1">
                <label className="block text-xs font-medium text-slate-600">Sup. Unit</label>
                <input
                  type="text"
                  value={mapSupplierUnit}
                  onChange={(e) => setMapSupplierUnit(e.target.value.toUpperCase())}
                  placeholder="BOX"
                  className="mt-1 w-full rounded-md border border-slate-300 px-2 py-2 font-mono text-xs uppercase"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-600">× Base Factor</label>
                <input
                  type="number"
                  step="any"
                  min="0.0001"
                  value={mapConversionFactor}
                  onChange={(e) => setMapConversionFactor(Number(e.target.value) || 1)}
                  className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-2 font-mono text-xs tabular-nums"
                />
              </div>
              <div className="sm:col-span-9">
                <label className="block text-xs font-medium text-slate-600">Description Reference</label>
                <input
                  type="text"
                  value={mapDescRef}
                  onChange={(e) => setMapDescRef(e.target.value)}
                  placeholder="Optional supplier catalog description"
                  className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-2 text-xs"
                />
              </div>
              <div className="flex items-end sm:col-span-3">
                <button
                  type="submit"
                  className="inline-flex w-full items-center justify-center gap-1.5 rounded-md bg-sky-700 px-3 py-2 text-xs font-semibold text-white hover:bg-sky-800"
                >
                  <Link2 className="h-3.5 w-3.5" />
                  Approve Mapping
                </button>
              </div>
            </div>
          </form>

          <div className="rounded-lg border border-slate-200 bg-white overflow-x-auto">
            {db.mappings.length === 0 ? (
              <div className="px-6 py-10 text-center text-xs text-slate-500">
                No supplier SKU mappings approved yet.
              </div>
            ) : (
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 text-slate-500">
                  <tr>
                    <th className="px-4 py-2.5 font-medium">Supplier</th>
                    <th className="px-4 py-2.5 font-medium">Supplier Item Code</th>
                    <th className="px-4 py-2.5 font-medium">Internal SKU</th>
                    <th className="px-4 py-2.5 font-medium">Unit Conversion</th>
                    <th className="px-4 py-2.5 font-medium">Approved By</th>
                    <th className="px-4 py-2.5 font-medium">Effective</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {db.mappings.map((m) => (
                    <tr key={m.mappingId} className="hover:bg-slate-50">
                      <td className="px-4 py-2.5 font-mono text-slate-700">{m.supplierId}</td>
                      <td className="px-4 py-2.5 font-mono font-semibold text-slate-900">{m.supplierItemCode}</td>
                      <td className="px-4 py-2.5 font-mono font-semibold text-sky-800">{m.internalSku}</td>
                      <td className="px-4 py-2.5 font-mono text-slate-600 tabular-nums">
                        1 {m.supplierUnit} = {m.conversionFactor} Base
                      </td>
                      <td className="px-4 py-2.5 text-slate-600">{m.approvedBy}</td>
                      <td className="px-4 py-2.5 font-mono text-slate-500">{m.effectiveDate}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}

      {/* LOCATIONS TAB */}
      {subTab === 'locations' && (
        <div className="space-y-5">
          <form onSubmit={handleSaveLocation} className="rounded-lg border border-slate-200 bg-white p-5">
            <h3 className="font-display text-sm font-semibold text-slate-900">
              Define Storage Bin Location (Zone / Rack / Shelf / Bin)
            </h3>
            <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-12">
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-600">Zone *</label>
                <input
                  type="text"
                  value={zone}
                  onChange={(e) => setZone(e.target.value)}
                  placeholder="A"
                  className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-2 font-mono text-xs uppercase"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-600">Rack *</label>
                <input
                  type="text"
                  value={rack}
                  onChange={(e) => setRack(e.target.value)}
                  placeholder="R01"
                  className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-2 font-mono text-xs uppercase"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-600">Shelf *</label>
                <input
                  type="text"
                  value={shelf}
                  onChange={(e) => setShelf(e.target.value)}
                  placeholder="S01"
                  className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-2 font-mono text-xs uppercase"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-600">Bin *</label>
                <input
                  type="text"
                  value={bin}
                  onChange={(e) => setBin(e.target.value)}
                  placeholder="B01"
                  className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-2 font-mono text-xs uppercase"
                />
              </div>
              <div className="col-span-2 sm:col-span-2">
                <div className="flex items-center justify-between">
                  <label className="block text-xs font-medium text-slate-600">Bin Barcode</label>
                  <button
                    type="button"
                    onClick={() => setScannerTarget('location_barcode')}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-sky-700"
                  >
                    <Camera className="h-3 w-3" />
                    Scan
                  </button>
                </div>
                <input
                  type="text"
                  value={locBarcode}
                  onChange={(e) => setLocBarcode(e.target.value)}
                  placeholder="Auto"
                  className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-2 font-mono text-xs"
                />
              </div>
              <div className="col-span-2 flex items-end sm:col-span-2">
                <button
                  type="submit"
                  className="inline-flex w-full items-center justify-center gap-1.5 rounded-md bg-sky-700 px-3 py-2 text-xs font-semibold text-white hover:bg-sky-800"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Save Bin
                </button>
              </div>
            </div>
          </form>

          <div className="rounded-lg border border-slate-200 bg-white overflow-x-auto">
            {db.locations.length === 0 ? (
              <div className="px-6 py-10 text-center text-xs text-slate-500">
                No storage bins defined yet. Add Zone / Rack / Shelf / Bin locations above.
              </div>
            ) : (
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 text-slate-500">
                  <tr>
                    <th className="px-4 py-2.5 font-medium">Location ID</th>
                    <th className="px-4 py-2.5 font-medium">Zone</th>
                    <th className="px-4 py-2.5 font-medium">Rack</th>
                    <th className="px-4 py-2.5 font-medium">Shelf</th>
                    <th className="px-4 py-2.5 font-medium">Bin</th>
                    <th className="px-4 py-2.5 font-medium">Barcode</th>
                    <th className="px-4 py-2.5 text-right font-medium">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {db.locations.map((loc) => (
                    <tr key={loc.locationId} className="hover:bg-slate-50">
                      <td className="px-4 py-2.5 font-mono font-semibold text-slate-900">{loc.locationId}</td>
                      <td className="px-4 py-2.5 font-mono text-slate-700">{loc.zone}</td>
                      <td className="px-4 py-2.5 font-mono text-slate-700">{loc.rack}</td>
                      <td className="px-4 py-2.5 font-mono text-slate-700">{loc.shelf}</td>
                      <td className="px-4 py-2.5 font-mono text-slate-700">{loc.bin}</td>
                      <td className="px-4 py-2.5 font-mono text-slate-500">{loc.barcode || loc.locationId}</td>
                      <td className="px-4 py-2.5 text-right font-medium text-emerald-700">
                        {loc.active ? 'Active' : 'Inactive'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}

      <BarcodeScannerModal
        open={Boolean(scannerTarget)}
        title={scannerTarget === 'product_barcode' ? 'Scan Product Barcode' : 'Scan Bin Location Barcode'}
        onScan={(code) => {
          if (scannerTarget === 'product_barcode') setProdBarcode(code);
          if (scannerTarget === 'location_barcode') setLocBarcode(code);
          setScannerTarget(null);
        }}
        onClose={() => setScannerTarget(null)}
      />
    </div>
  );
};
