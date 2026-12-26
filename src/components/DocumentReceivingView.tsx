import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  ExternalLink,
  FileText,
  Link2,
  Loader2,
  Plus,
  RotateCw,
  Save,
  Trash2,
  Upload,
  XCircle,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  AiExtractionResponse,
  AuditLogRecord,
  DocumentLineRecord,
  DocumentRecord,
  ReceivingAllocation,
  ReceivingRecord,
  SupplierSkuMapping,
  TransactionRecord,
  WorkspaceConnection,
  WorkspaceDatabase,
} from '../types';
import {
  applyTransactionsToInventory,
  computeFileSha256,
  findDuplicateDocument,
  generateId,
} from '../services/inventoryEngine';
import { createDemoAiExtraction, isDemoToken } from '../services/demoWorkspace';
import {
  appendSheetRows,
  fetchDriveFileBlobUrl,
  loadDatabase,
  replaceTabRows,
  serializeAuditLog,
  serializeDocument,
  serializeDocumentLine,
  serializeInventory,
  serializeMapping,
  serializeReceiving,
  serializeTransaction,
  uploadFileToDrive,
} from '../services/workspaceService';
import { ConfirmDialogConfig } from './ConfirmModal';
import { BarcodeScannerModal } from './BarcodeScannerModal';

interface DocumentReceivingViewProps {
  db: WorkspaceDatabase;
  token: string;
  connection: WorkspaceConnection;
  userEmail: string;
  onRefresh: () => Promise<void>;
  onRequestConfirm: (config: ConfirmDialogConfig) => void;
  onNotify: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

interface EditableReceivingLine extends DocumentLineRecord {
  actualQtyBase: number;
  acceptedQtyBase: number;
  damagedQtyBase: number;
  allocations: ReceivingAllocation[];
  notes: string;
}

export const DocumentReceivingView: React.FC<DocumentReceivingViewProps> = ({
  db,
  token,
  connection,
  userEmail,
  onRefresh,
  onRequestConfirm,
  onNotify,
}) => {
  const [docTypeHint, setDocTypeHint] = useState<'Auto' | 'Invoice' | 'Tax Invoice' | 'Delivery Note'>('Auto');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [localPreviewUrl, setLocalPreviewUrl] = useState<string | null>(null);
  const [isExtracting, setIsExtracting] = useState(false);
  const [extractError, setExtractError] = useState<string | null>(null);

  const [activeDocId, setActiveDocId] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<'pending' | 'posted' | 'all'>('pending');

  // Review editor state
  const [headerDraft, setHeaderDraft] = useState<DocumentRecord | null>(null);
  const [linesDraft, setLinesDraft] = useState<EditableReceivingLine[]>([]);
  const [drivePreviewUrl, setDrivePreviewUrl] = useState<string | null>(null);
  const [isLoadingPreview, setIsLoadingPreview] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [rotation, setRotation] = useState(0);

  // Scanner binding for bin/SKU quick scan inside receiving
  const [scanTarget, setScanTarget] = useState<
    { type: 'bin'; lineIdx: number; allocIdx: number } | { type: 'sku'; lineIdx: number } | null
  >(null);

  // Active locations and products
  const activeProducts = useMemo(() => db.products.filter((p) => p.active), [db.products]);
  const activeLocations = useMemo(() => db.locations.filter((l) => l.active), [db.locations]);
  const activeSuppliers = useMemo(() => db.suppliers.filter((s) => s.active), [db.suppliers]);

  const filteredDocuments = useMemo(() => {
    return [...db.documents]
      .sort((a, b) => (b.uploadedAt || '').localeCompare(a.uploadedAt || ''))
      .filter((d) => {
        if (statusFilter === 'pending') {
          return d.status === 'Pending Review' || d.status === 'Needs Correction' || d.status === 'Uploaded';
        }
        if (statusFilter === 'posted') return d.status === 'Posted';
        return true;
      });
  }, [db.documents, statusFilter]);

  // Clean up local preview blob
  useEffect(() => {
    return () => {
      if (localPreviewUrl) URL.revokeObjectURL(localPreviewUrl);
    };
  }, [localPreviewUrl]);

  // Clean up Drive preview blob
  useEffect(() => {
    return () => {
      if (drivePreviewUrl) URL.revokeObjectURL(drivePreviewUrl);
    };
  }, [drivePreviewUrl]);

  // Open selected document in split-screen reviewer
  const openDocumentForReview = async (doc: DocumentRecord) => {
    setActiveDocId(doc.documentId);
    setHeaderDraft({ ...doc });
    setZoom(1);
    setRotation(0);

    const docLines = db.documentLines
      .filter((l) => l.documentId === doc.documentId)
      .sort((a, b) => a.lineNo - b.lineNo);

    const existingReceivings = db.receivings.filter((r) => r.documentId === doc.documentId);
    const defaultLocId = activeLocations[0]?.locationId || '';

    const editable: EditableReceivingLine[] = docLines.map((line) => {
      const existingRec = existingReceivings.find((r) => r.documentLineId === line.documentLineId);
      // Exact approved mapping lookup (never guess)
      let matchedSku = line.internalSku;
      let convFactor = line.conversionFactor || 1;
      if (!matchedSku && line.supplierItemCode) {
        const mapping = db.mappings.find(
          (m) =>
            m.supplierItemCode.trim().toUpperCase() === line.supplierItemCode.trim().toUpperCase() &&
            (!doc.supplierId || m.supplierId === doc.supplierId)
        );
        if (mapping) {
          matchedSku = mapping.internalSku;
          convFactor = mapping.conversionFactor || 1;
        }
      }

      const docQtyBase = Number((line.documentQty * convFactor).toFixed(4));
      let allocations: ReceivingAllocation[] = [];
      if (existingRec?.allocationsJson) {
        try {
          allocations = JSON.parse(existingRec.allocationsJson) as ReceivingAllocation[];
        } catch {
          allocations = [];
        }
      }
      if (allocations.length === 0) {
        allocations = [{ locationId: defaultLocId, quantity: existingRec ? existingRec.acceptedQtyBase : docQtyBase }];
      }

      return {
        ...line,
        internalSku: matchedSku,
        conversionFactor: convFactor,
        actualQtyBase: existingRec ? existingRec.actualQtyBase : docQtyBase,
        acceptedQtyBase: existingRec ? existingRec.acceptedQtyBase : docQtyBase,
        damagedQtyBase: existingRec ? existingRec.damagedQtyBase : 0,
        allocations,
        notes: existingRec?.notes || '',
      };
    });

    setLinesDraft(editable);

    if (drivePreviewUrl) {
      URL.revokeObjectURL(drivePreviewUrl);
      setDrivePreviewUrl(null);
    }

    if (doc.driveFileId) {
      setIsLoadingPreview(true);
      try {
        const blobUrl = await fetchDriveFileBlobUrl(token, doc.driveFileId);
        setDrivePreviewUrl(blobUrl);
      } catch (err) {
        console.error('Preview fetch error:', err);
      } finally {
        setIsLoadingPreview(false);
      }
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] || null;
    setExtractError(null);
    if (localPreviewUrl) URL.revokeObjectURL(localPreviewUrl);
    if (!file) {
      setSelectedFile(null);
      setLocalPreviewUrl(null);
      return;
    }
    if (file.size > 15 * 1024 * 1024) {
      setExtractError('File exceeds 15 MB limit. Please compress or upload a smaller scan.');
      return;
    }
    setSelectedFile(file);
    setLocalPreviewUrl(URL.createObjectURL(file));
  };

  const fileToBase64 = (file: File): Promise<string> =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('Failed to read file bytes.'));
      reader.readAsDataURL(file);
    });

  const handleUploadAndExtract = async () => {
    if (!selectedFile) return;
    setExtractError(null);
    setIsExtracting(true);

    try {
      const fileHash = await computeFileSha256(selectedFile);
      const dupHash = findDuplicateDocument(db.documents, { fileHash });
      if (dupHash.isDuplicate) {
        setIsExtracting(false);
        setExtractError(`Duplicate document blocked: ${dupHash.reason}`);
        return;
      }

      let payload: AiExtractionResponse & { error?: string };
      if (isDemoToken(token)) {
        // Simulate a brief processing delay in Local Demo Mode
        await new Promise((resolve) => setTimeout(resolve, 600));
        payload = createDemoAiExtraction(selectedFile.name, docTypeHint);
      } else {
        const fileBase64 = await fileToBase64(selectedFile);
        const extractRes = await fetch('/api/ai/extract-document', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            fileBase64,
            mimeType: selectedFile.type,
            documentTypeHint: docTypeHint,
            fileName: selectedFile.name,
            supplierNames: activeSuppliers.map((s) => s.supplierName),
          }),
        });

        payload = (await extractRes.json()) as AiExtractionResponse & { error?: string };
        if (!extractRes.ok) {
          throw new Error(payload.error || `AI extraction failed (${extractRes.status})`);
        }
      }

      const matchedSupplier = activeSuppliers.find(
        (s) =>
          s.supplierName.trim().toLowerCase() === payload.header.supplierName.trim().toLowerCase() ||
          (payload.header.supplierName &&
            s.supplierName.toLowerCase().includes(payload.header.supplierName.toLowerCase()))
      );

      const dupDoc = findDuplicateDocument(db.documents, {
        supplierId: matchedSupplier?.supplierId,
        supplierName: payload.header.supplierName,
        documentType: payload.header.documentType,
        documentNo: payload.header.documentNo,
        fileHash,
      });

      setIsExtracting(false);

      const documentId = generateId('DOC');
      const uploadedAt = new Date().toISOString();

      onRequestConfirm({
        title: dupDoc.isDuplicate
          ? 'Duplicate Document Warning — Save Draft Anyway?'
          : 'Upload to Google Drive & Save Draft to Sheets?',
        description: dupDoc.isDuplicate
          ? `${dupDoc.reason}. Do you still want to archive this file in Google Drive and create a Pending Review draft (no stock will be added yet)?`
          : `Gemini extracted ${payload.lines.length} line item(s) from "${selectedFile.name}". Confirm to archive the original file in Google Drive and save the draft to Google Sheets for Human Verification (stock will NOT change until posted).`,
        details: [
          `Drive Folder: ${connection.driveFolderName} / ${documentId}_${selectedFile.name}`,
          `Documents Tab: +1 draft row (${payload.header.documentType} · ${payload.header.documentNo || 'No Doc#'})`,
          `Document_Lines Tab: +${payload.lines.length} extracted line(s)`,
          `Audit_Logs Tab: +1 DOCUMENT_UPLOADED entry`,
        ],
        tone: dupDoc.isDuplicate ? 'danger' : 'primary',
        confirmLabel: 'Archive & Open Review',
        onConfirm: async () => {
          const uploadedFile = await uploadFileToDrive(
            token,
            connection.driveFolderId,
            selectedFile,
            `${documentId}_${selectedFile.name}`
          );

          const hasFlags =
            payload.header.qualityWarnings.length > 0 ||
            payload.lines.some((l) => l.reviewFlag) ||
            dupDoc.isDuplicate;

          const newDoc: DocumentRecord = {
            documentId,
            documentType: payload.header.documentType || (docTypeHint === 'Auto' ? 'Invoice' : docTypeHint),
            supplierId: matchedSupplier?.supplierId || '',
            supplierName: matchedSupplier?.supplierName || payload.header.supplierName || '',
            documentNo: payload.header.documentNo || '',
            documentDate: payload.header.documentDate || '',
            deliveryNo: payload.header.deliveryNo || '',
            customerShipTo: payload.header.customerShipTo || '',
            poNumber: payload.header.poNumber || '',
            currency: payload.header.currency || 'THB',
            subtotal: payload.header.subtotal || 0,
            discount: payload.header.discount || 0,
            vat: payload.header.vat || 0,
            total: payload.header.total || 0,
            driveFileId: uploadedFile.id,
            driveUrl: uploadedFile.webViewLink,
            fileName: selectedFile.name,
            fileMimeType: selectedFile.type,
            fileHash,
            status: hasFlags ? 'Needs Correction' : 'Pending Review',
            uploadedBy: userEmail,
            uploadedAt,
            postedAt: '',
            aiOverallConfidence: payload.header.overallConfidence || 0,
            aiQualityWarnings: [
              ...payload.header.qualityWarnings,
              ...(dupDoc.isDuplicate ? [dupDoc.reason] : []),
            ].join(' | '),
            aiFieldsTotal: 0,
            aiFieldsUnchanged: 0,
          };

          const newLines: DocumentLineRecord[] = payload.lines.map((line, i) => {
            // Exact lookup only in Supplier_SKU_Mapping
            const mapping = db.mappings.find(
              (m) =>
                m.supplierItemCode.trim().toUpperCase() === line.supplierItemCode.trim().toUpperCase() &&
                (!newDoc.supplierId || m.supplierId === newDoc.supplierId)
            );
            return {
              documentLineId: `${documentId}-L${String(i + 1).padStart(2, '0')}`,
              documentId,
              lineNo: line.lineNo || i + 1,
              supplierItemCode: line.supplierItemCode,
              internalSku: mapping ? mapping.internalSku : '',
              description: line.description,
              brand: line.brand,
              model: line.model,
              documentQty: line.documentQuantity,
              unit: line.unit || 'PCS',
              conversionFactor: mapping ? mapping.conversionFactor : 1,
              unitPrice: line.unitPrice || 0,
              discount: line.discount || 0,
              netValue: line.netValue || 0,
              serialOrLotNo: line.serialOrLotNo || '',
              aiConfidence: line.confidence,
              reviewFlag: line.reviewFlag || !mapping,
              reviewReason: [
                line.reviewReason,
                !mapping ? 'Unmapped Supplier Code — select or approve Internal SKU' : '',
              ]
                .filter(Boolean)
                .join('; '),
              rawAiJson: JSON.stringify({
                supplierItemCode: line.supplierItemCode,
                description: line.description,
                documentQty: line.documentQuantity,
                unit: line.unit,
                serialOrLotNo: line.serialOrLotNo,
              }),
            };
          });

          const audit: AuditLogRecord = {
            logId: generateId('AUD'),
            entity: 'Document',
            entityId: documentId,
            action: 'UPLOAD_AND_EXTRACT',
            beforeJson: '',
            afterJson: JSON.stringify({
              documentNo: newDoc.documentNo,
              supplierName: newDoc.supplierName,
              lines: newLines.length,
              confidence: newDoc.aiOverallConfidence,
            }),
            reason: 'Document uploaded to Drive and extracted via Gemini AI (Draft)',
            userEmail,
            timestamp: uploadedAt,
          };

          await appendSheetRows(token, connection.spreadsheetId, 'Documents', [serializeDocument(newDoc)]);
          if (newLines.length > 0) {
            await appendSheetRows(
              token,
              connection.spreadsheetId,
              'Document_Lines',
              newLines.map(serializeDocumentLine)
            );
          }
          await appendSheetRows(token, connection.spreadsheetId, 'Audit_Logs', [serializeAuditLog(audit)]);

          setSelectedFile(null);
          await onRefresh();
          onNotify(`Document ${documentId} archived to Drive and queued for review.`, 'success');
          // Load newly created document immediately into review screen
          setActiveDocId(documentId);
          setHeaderDraft(newDoc);
          const defaultLoc = activeLocations[0]?.locationId || '';
          setLinesDraft(
            newLines.map((l) => {
              const baseQty = Number((l.documentQty * l.conversionFactor).toFixed(4));
              return {
                ...l,
                actualQtyBase: baseQty,
                acceptedQtyBase: baseQty,
                damagedQtyBase: 0,
                allocations: [{ locationId: defaultLoc, quantity: baseQty }],
                notes: '',
              };
            })
          );
          if (uploadedFile.id) {
            setIsLoadingPreview(true);
            try {
              const url = await fetchDriveFileBlobUrl(token, uploadedFile.id);
              setDrivePreviewUrl(url);
            } finally {
              setIsLoadingPreview(false);
            }
          }
        },
      });
    } catch (err) {
      setIsExtracting(false);
      setExtractError(err instanceof Error ? err.message : 'Failed to extract document.');
    }
  };

  const updateLine = (idx: number, patch: Partial<EditableReceivingLine>) => {
    setLinesDraft((prev) =>
      prev.map((item, i) => {
        if (i !== idx) return item;
        const next = { ...item, ...patch };
        // Keep single-bin allocation synced if user adjusts acceptedQtyBase and only 1 bin row exists
        if (patch.acceptedQtyBase !== undefined && next.allocations.length === 1) {
          next.allocations = [{ ...next.allocations[0], quantity: patch.acceptedQtyBase }];
        }
        return next;
      })
    );
  };

  const addManualLine = () => {
    if (!headerDraft) return;
    const maxNo = linesDraft.reduce((m, l) => Math.max(m, l.lineNo), 0);
    const nextNo = maxNo + 1;
    const defaultLoc = activeLocations[0]?.locationId || '';
    const uniqueSuffix = Math.random().toString(36).slice(2, 5).toUpperCase();
    setLinesDraft((prev) => [
      ...prev,
      {
        documentLineId: `${headerDraft.documentId}-L${String(nextNo).padStart(2, '0')}-${uniqueSuffix}`,
        documentId: headerDraft.documentId,
        lineNo: nextNo,
        supplierItemCode: '',
        internalSku: '',
        description: '',
        brand: '',
        model: '',
        documentQty: 1,
        unit: 'PCS',
        conversionFactor: 1,
        unitPrice: 0,
        discount: 0,
        netValue: 0,
        serialOrLotNo: '',
        aiConfidence: 1,
        reviewFlag: false,
        reviewReason: 'Added manually',
        rawAiJson: '',
        actualQtyBase: 1,
        acceptedQtyBase: 1,
        damagedQtyBase: 0,
        allocations: [{ locationId: defaultLoc, quantity: 1 }],
        notes: '',
      },
    ]);
  };

  const saveNewMappingFromLine = (line: EditableReceivingLine) => {
    if (!headerDraft || !line.supplierItemCode.trim() || !line.internalSku.trim()) {
      onNotify('Select both Supplier Item Code and Internal SKU before saving mapping.', 'error');
      return;
    }
    const supplierId = headerDraft.supplierId || headerDraft.supplierName || 'GENERIC';
    const existing = db.mappings.find(
      (m) =>
        m.supplierId === supplierId &&
        m.supplierItemCode.trim().toUpperCase() === line.supplierItemCode.trim().toUpperCase()
    );

    const newMapping: SupplierSkuMapping = {
      mappingId: existing?.mappingId || generateId('MAP'),
      supplierId,
      supplierItemCode: line.supplierItemCode.trim(),
      internalSku: line.internalSku.trim(),
      descriptionReference: line.description.trim(),
      supplierUnit: line.unit.trim().toUpperCase() || 'PCS',
      conversionFactor: Math.max(0.0001, Number(line.conversionFactor) || 1),
      effectiveDate: new Date().toISOString().slice(0, 10),
      approvedBy: userEmail,
    };

    onRequestConfirm({
      title: existing ? 'Update Supplier SKU Mapping?' : 'Approve & Save Supplier SKU Mapping?',
      description: `Link supplier code "${newMapping.supplierItemCode}" (${newMapping.supplierUnit} × ${newMapping.conversionFactor}) to Internal SKU "${newMapping.internalSku}" in Google Sheets.`,
      details: [
        `Tab: Supplier_SKU_Mapping`,
        `Supplier: ${supplierId} · Code: ${newMapping.supplierItemCode} -> ${newMapping.internalSku}`,
      ],
      confirmLabel: 'Save Mapping',
      onConfirm: async () => {
        const nextMappings = existing
          ? db.mappings.map((m) => (m.mappingId === existing.mappingId ? newMapping : m))
          : [...db.mappings, newMapping];
        await replaceTabRows(
          token,
          connection.spreadsheetId,
          'Supplier_SKU_Mapping',
          nextMappings.map(serializeMapping)
        );
        const audit: AuditLogRecord = {
          logId: generateId('AUD'),
          entity: 'Supplier_SKU_Mapping',
          entityId: newMapping.mappingId,
          action: existing ? 'UPDATE_MAPPING' : 'APPROVE_MAPPING',
          beforeJson: existing ? JSON.stringify(existing) : '',
          afterJson: JSON.stringify(newMapping),
          reason: `Approved from document ${headerDraft.documentId}`,
          userEmail,
          timestamp: new Date().toISOString(),
        };
        await appendSheetRows(token, connection.spreadsheetId, 'Audit_Logs', [serializeAuditLog(audit)]);
        await onRefresh();
        onNotify(`Saved mapping ${newMapping.supplierItemCode} -> ${newMapping.internalSku}.`, 'success');
      },
    });
  };

  const handleSaveDraft = () => {
    if (!headerDraft) return;
    onRequestConfirm({
      title: 'Save Review Draft to Google Sheets?',
      description: `Save current header and ${linesDraft.length} line item(s) for ${headerDraft.documentId} without posting to inventory yet.`,
      details: [
        `Documents Tab: update ${headerDraft.documentId}`,
        `Document_Lines Tab: update ${linesDraft.length} line(s)`,
      ],
      confirmLabel: 'Save Draft',
      onConfirm: async () => {
        const nextDocs = db.documents.map((d) =>
          d.documentId === headerDraft.documentId ? { ...headerDraft, status: 'Pending Review' as const } : d
        );
        const otherLines = db.documentLines.filter((l) => l.documentId !== headerDraft.documentId);
        const cleanedLines: DocumentLineRecord[] = linesDraft.map((l) => ({
          documentLineId: l.documentLineId,
          documentId: l.documentId,
          lineNo: l.lineNo,
          supplierItemCode: l.supplierItemCode,
          internalSku: l.internalSku,
          description: l.description,
          brand: l.brand,
          model: l.model,
          documentQty: l.documentQty,
          unit: l.unit,
          conversionFactor: l.conversionFactor,
          unitPrice: l.unitPrice,
          discount: l.discount,
          netValue: l.netValue,
          serialOrLotNo: l.serialOrLotNo,
          aiConfidence: l.aiConfidence,
          reviewFlag: l.reviewFlag,
          reviewReason: l.reviewReason,
          rawAiJson: l.rawAiJson,
        }));

        await replaceTabRows(token, connection.spreadsheetId, 'Documents', nextDocs.map(serializeDocument));
        await replaceTabRows(
          token,
          connection.spreadsheetId,
          'Document_Lines',
          [...otherLines, ...cleanedLines].map(serializeDocumentLine)
        );
        await onRefresh();
        onNotify(`Draft ${headerDraft.documentId} saved.`, 'success');
      },
    });
  };

  const handleRejectDocument = () => {
    if (!headerDraft) return;
    onRequestConfirm({
      title: `Reject Document ${headerDraft.documentId}?`,
      description:
        'Marking this document as Rejected prevents posting and adds zero units to inventory. The original file remains archived in Google Drive for audit.',
      details: [
        `Documents Tab: set status = Rejected for ${headerDraft.documentId}`,
        `Audit_Logs Tab: +1 REJECT_DOCUMENT entry`,
      ],
      tone: 'danger',
      confirmLabel: 'Reject Document',
      onConfirm: async () => {
        const nextDocs = db.documents.map((d) =>
          d.documentId === headerDraft.documentId ? { ...headerDraft, status: 'Rejected' as const } : d
        );
        const audit: AuditLogRecord = {
          logId: generateId('AUD'),
          entity: 'Document',
          entityId: headerDraft.documentId,
          action: 'REJECT_DOCUMENT',
          beforeJson: JSON.stringify({ status: headerDraft.status }),
          afterJson: JSON.stringify({ status: 'Rejected' }),
          reason: 'Rejected during human verification',
          userEmail,
          timestamp: new Date().toISOString(),
        };
        await replaceTabRows(token, connection.spreadsheetId, 'Documents', nextDocs.map(serializeDocument));
        await appendSheetRows(token, connection.spreadsheetId, 'Audit_Logs', [serializeAuditLog(audit)]);
        await onRefresh();
        setActiveDocId(null);
        setHeaderDraft(null);
        onNotify(`Document ${headerDraft.documentId} marked as Rejected.`, 'info');
      },
    });
  };

  const handleConfirmAndPost = () => {
    if (!headerDraft) return;
    if (headerDraft.status === 'Posted') {
      onNotify('This document is already Posted. Use Adjustment or Reversal for corrections.', 'error');
      return;
    }

    // Business rule validations (Blueprint §10)
    const validationErrors: string[] = [];
    if (!headerDraft.documentNo.trim()) {
      validationErrors.push('Document No. is required before posting.');
    }
    const dupCheck = findDuplicateDocument(db.documents, {
      supplierId: headerDraft.supplierId,
      supplierName: headerDraft.supplierName,
      documentType: headerDraft.documentType,
      documentNo: headerDraft.documentNo,
      excludeDocumentId: headerDraft.documentId,
    });
    if (dupCheck.isDuplicate) {
      validationErrors.push(dupCheck.reason);
    }
    if (linesDraft.length === 0) {
      validationErrors.push('At least one line item is required.');
    }

    const activeSkuMap = new Map(activeProducts.map((p) => [p.internalSku, p]));
    const activeLocSet = new Set(activeLocations.map((l) => l.locationId));

    linesDraft.forEach((line) => {
      const prod = activeSkuMap.get(line.internalSku);
      if (line.acceptedQtyBase > 0 && !prod) {
        validationErrors.push(`Line ${line.lineNo}: Must select an active Internal SKU.`);
      }
      if (line.actualQtyBase < 0 || line.acceptedQtyBase < 0 || line.damagedQtyBase < 0) {
        validationErrors.push(`Line ${line.lineNo}: Quantities cannot be negative.`);
      }
      if (line.acceptedQtyBase + line.damagedQtyBase > line.actualQtyBase + 1e-6) {
        validationErrors.push(
          `Line ${line.lineNo}: Accepted (${line.acceptedQtyBase}) + Damaged (${line.damagedQtyBase}) exceeds Actual Received (${line.actualQtyBase}).`
        );
      }
      if (prod?.serialLotControl && line.acceptedQtyBase > 0 && !line.serialOrLotNo.trim()) {
        validationErrors.push(
          `Line ${line.lineNo}: Serial / Lot No. is mandatory for controlled SKU ${prod.internalSku}.`
        );
      }
      if (line.acceptedQtyBase > 0) {
        const allocSum = line.allocations.reduce((acc, a) => acc + (Number(a.quantity) || 0), 0);
        if (Math.abs(allocSum - line.acceptedQtyBase) > 1e-4) {
          validationErrors.push(
            `Line ${line.lineNo}: Bin allocation total (${allocSum}) must equal Accepted Qty (${line.acceptedQtyBase}).`
          );
        }
        line.allocations.forEach((alloc, aIdx) => {
          if (alloc.quantity > 0 && !activeLocSet.has(alloc.locationId)) {
            validationErrors.push(`Line ${line.lineNo} Bin #${aIdx + 1}: Select an active Bin Location.`);
          }
        });
      }
    });

    if (validationErrors.length > 0) {
      onNotify(validationErrors[0], 'error');
      return;
    }

    const totalAcceptedUnits = linesDraft.reduce((s, l) => s + l.acceptedQtyBase, 0);
    const totalAllocations = linesDraft.reduce(
      (s, l) => s + l.allocations.filter((a) => a.quantity > 0).length,
      0
    );

    // Compute AI Field Accuracy comparison (raw AI output vs human-confirmed fields)
    let aiFieldsTotal = 0;
    let aiFieldsUnchanged = 0;
    linesDraft.forEach((l) => {
      if (!l.rawAiJson) return;
      try {
        const raw = JSON.parse(l.rawAiJson) as {
          supplierItemCode?: string;
          description?: string;
          documentQty?: number;
          unit?: string;
        };
        aiFieldsTotal += 4;
        if ((raw.supplierItemCode || '').trim() === l.supplierItemCode.trim()) aiFieldsUnchanged += 1;
        if ((raw.description || '').trim() === l.description.trim()) aiFieldsUnchanged += 1;
        if (Number(raw.documentQty) === Number(l.documentQty)) aiFieldsUnchanged += 1;
        if ((raw.unit || '').trim().toUpperCase() === l.unit.trim().toUpperCase()) aiFieldsUnchanged += 1;
      } catch {
        // ignore parse issues
      }
    });

    onRequestConfirm({
      title: `Confirm & Post Receiving (${headerDraft.documentNo})?`,
      description: `You are posting ${linesDraft.length} line item(s) totaling ${totalAcceptedUnits} accepted base unit(s) into ${totalAllocations} bin allocation(s). Transactions are immutable once posted.`,
      details: [
        `Documents Tab: set ${headerDraft.documentId} status -> Posted`,
        `Receiving Tab: +${linesDraft.length} verified receiving record(s)`,
        `Transactions Tab: +${totalAllocations} immutable IN transaction(s) with Idempotency Keys`,
        `Inventory Tab: update On-hand balances across assigned Bin(s)`,
        `Audit_Logs Tab: +1 POST_RECEIVING entry by ${userEmail}`,
      ],
      confirmLabel: 'Confirm & Post Stock',
      onConfirm: async () => {
        // Fetch freshest database state right before posting to prevent race/duplicate posting
        const freshDb = await loadDatabase(token, connection.spreadsheetId);
        const existingDoc = freshDb.documents.find((d) => d.documentId === headerDraft.documentId);
        if (existingDoc?.status === 'Posted') {
          throw new Error('This document was already posted by another session. Duplicate posting blocked.');
        }

        const existingIdempotencyKeys = new Set(freshDb.transactions.map((t) => t.idempotencyKey));
        const postedAt = new Date().toISOString();
        const newReceivings: ReceivingRecord[] = [];
        const newTransactions: TransactionRecord[] = [];

        for (const line of linesDraft) {
          const recId = generateId('RCV');
          const docQtyBase = Number((line.documentQty * (line.conversionFactor || 1)).toFixed(4));
          const varianceQtyBase = Number((line.actualQtyBase - docQtyBase).toFixed(4));
          const recIdempKey = `RCV:${headerDraft.documentId}:${line.documentLineId}`;

          newReceivings.push({
            receivingId: recId,
            documentId: headerDraft.documentId,
            documentLineId: line.documentLineId,
            internalSku: line.internalSku,
            documentQtyBase: docQtyBase,
            actualQtyBase: line.actualQtyBase,
            acceptedQtyBase: line.acceptedQtyBase,
            damagedQtyBase: line.damagedQtyBase,
            varianceQtyBase,
            serialOrLotNo: line.serialOrLotNo.trim(),
            allocationsJson: JSON.stringify(line.allocations.filter((a) => a.quantity > 0)),
            notes: line.notes.trim(),
            confirmedBy: userEmail,
            confirmedAt: postedAt,
            postedStatus: 'Posted',
            idempotencyKey: recIdempKey,
          });

          const prod = activeSkuMap.get(line.internalSku);
          const baseUnit = prod?.baseUnit || line.unit || 'PCS';

          line.allocations
            .filter((a) => a.quantity > 0)
            .forEach((alloc, allocIdx) => {
              const txKey = `TX-IN:${headerDraft.documentId}:${line.documentLineId}:${allocIdx}:${alloc.locationId}`;
              if (existingIdempotencyKeys.has(txKey)) {
                throw new Error(`Duplicate idempotency key detected (${txKey}). Aborted safely.`);
              }
              newTransactions.push({
                transactionId: generateId('TXN'),
                idempotencyKey: txKey,
                type: 'IN',
                internalSku: line.internalSku,
                qty: Number(alloc.quantity),
                unit: baseUnit,
                fromLocationId: '',
                toLocationId: alloc.locationId,
                serialOrLotNo: (alloc.serialOrLotNo || line.serialOrLotNo || '').trim(),
                referenceId: `${headerDraft.documentId} / ${headerDraft.documentNo}`,
                reason: line.notes.trim() || `Receiving ${headerDraft.documentType} ${headerDraft.documentNo}`,
                performedBy: headerDraft.uploadedBy || userEmail,
                confirmedBy: userEmail,
                timestamp: postedAt,
              });
            });
        }

        const updatedInventory = applyTransactionsToInventory(freshDb.inventory, newTransactions);

        const updatedDoc: DocumentRecord = {
          ...headerDraft,
          status: 'Posted',
          postedAt,
          aiFieldsTotal,
          aiFieldsUnchanged,
        };

        const nextDocs = freshDb.documents.map((d) =>
          d.documentId === updatedDoc.documentId ? updatedDoc : d
        );
        const otherLines = freshDb.documentLines.filter((l) => l.documentId !== updatedDoc.documentId);
        const savedLines: DocumentLineRecord[] = linesDraft.map((l) => ({
          documentLineId: l.documentLineId,
          documentId: l.documentId,
          lineNo: l.lineNo,
          supplierItemCode: l.supplierItemCode,
          internalSku: l.internalSku,
          description: l.description,
          brand: l.brand,
          model: l.model,
          documentQty: l.documentQty,
          unit: l.unit,
          conversionFactor: l.conversionFactor,
          unitPrice: l.unitPrice,
          discount: l.discount,
          netValue: l.netValue,
          serialOrLotNo: l.serialOrLotNo,
          aiConfidence: l.aiConfidence,
          reviewFlag: false,
          reviewReason: l.reviewReason,
          rawAiJson: l.rawAiJson,
        }));

        const audit: AuditLogRecord = {
          logId: generateId('AUD'),
          entity: 'Receiving',
          entityId: updatedDoc.documentId,
          action: 'POST_RECEIVING',
          beforeJson: JSON.stringify({ status: existingDoc?.status }),
          afterJson: JSON.stringify({
            status: 'Posted',
            acceptedUnits: totalAcceptedUnits,
            transactions: newTransactions.length,
          }),
          reason: `Verified and posted ${headerDraft.documentNo}`,
          userEmail,
          timestamp: postedAt,
        };

        // Write Transactions first (append-only ledger), then Inventory, Receiving, Documents, Lines, Audit
        await appendSheetRows(
          token,
          connection.spreadsheetId,
          'Transactions',
          newTransactions.map(serializeTransaction)
        );
        await replaceTabRows(
          token,
          connection.spreadsheetId,
          'Inventory',
          updatedInventory.map(serializeInventory)
        );
        await appendSheetRows(
          token,
          connection.spreadsheetId,
          'Receiving',
          newReceivings.map(serializeReceiving)
        );
        await replaceTabRows(token, connection.spreadsheetId, 'Documents', nextDocs.map(serializeDocument));
        await replaceTabRows(
          token,
          connection.spreadsheetId,
          'Document_Lines',
          [...otherLines, ...savedLines].map(serializeDocumentLine)
        );
        await appendSheetRows(token, connection.spreadsheetId, 'Audit_Logs', [serializeAuditLog(audit)]);

        await onRefresh();
        setHeaderDraft(updatedDoc);
        onNotify(
          `Posted ${totalAcceptedUnits} unit(s) from ${headerDraft.documentNo} into Google Sheets Inventory.`,
          'success'
        );
      },
    });
  };

  const handleBarcodeResult = (code: string) => {
    if (!scanTarget) return;
    if (scanTarget.type === 'bin') {
      const matchedLoc = activeLocations.find(
        (l) =>
          l.locationId.toUpperCase() === code.toUpperCase() ||
          l.barcode.toUpperCase() === code.toUpperCase()
      );
      if (!matchedLoc) {
        onNotify(`No active Bin matches barcode "${code}".`, 'error');
        return;
      }
      const line = linesDraft[scanTarget.lineIdx];
      if (!line) return;
      const nextAllocs = line.allocations.map((a, idx) =>
        idx === scanTarget.allocIdx ? { ...a, locationId: matchedLoc.locationId } : a
      );
      updateLine(scanTarget.lineIdx, { allocations: nextAllocs });
      onNotify(`Assigned Bin ${matchedLoc.locationId}`, 'success');
    } else if (scanTarget.type === 'sku') {
      const matchedProd = activeProducts.find(
        (p) =>
          p.internalSku.toUpperCase() === code.toUpperCase() ||
          p.barcode.toUpperCase() === code.toUpperCase()
      );
      if (!matchedProd) {
        onNotify(`No active Product matches barcode "${code}".`, 'error');
        return;
      }
      updateLine(scanTarget.lineIdx, { internalSku: matchedProd.internalSku });
      onNotify(`Matched Internal SKU ${matchedProd.internalSku}`, 'success');
    }
    setScanTarget(null);
  };

  // Split-screen Human Verification & Receiving Editor
  if (activeDocId && headerDraft) {
    const isPosted = headerDraft.status === 'Posted';
    const dupCheck = findDuplicateDocument(db.documents, {
      supplierId: headerDraft.supplierId,
      supplierName: headerDraft.supplierName,
      documentType: headerDraft.documentType,
      documentNo: headerDraft.documentNo,
      excludeDocumentId: headerDraft.documentId,
    });

    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
          <div>
            <button
              type="button"
              onClick={() => {
                setActiveDocId(null);
                setHeaderDraft(null);
              }}
              className="text-xs font-medium text-sky-700 hover:text-sky-900"
            >
              ← Back to Document Queue
            </button>
            <div className="mt-1 flex flex-wrap items-center gap-2 text-sm">
              <h2 className="font-display font-semibold text-slate-900">
                {headerDraft.documentId} · {headerDraft.documentNo || 'Untitled Document'}
              </h2>
              <span className="text-slate-300">/</span>
              <span
                className={`text-xs font-semibold ${
                  isPosted
                    ? 'text-emerald-700'
                    : headerDraft.status === 'Needs Correction'
                    ? 'text-amber-700'
                    : 'text-sky-700'
                }`}
              >
                {headerDraft.status}
              </span>
              <span className="text-slate-300">·</span>
              <span className="font-mono text-xs text-slate-500 tabular-nums">
                AI Confidence: {Math.round((headerDraft.aiOverallConfidence || 0) * 100)}%
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {headerDraft.driveUrl && (
              <a
                href={headerDraft.driveUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                Open in Drive
              </a>
            )}
            {!isPosted && (
              <>
                <button
                  type="button"
                  onClick={handleSaveDraft}
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
                >
                  <Save className="h-3.5 w-3.5" />
                  Save Draft
                </button>
                <button
                  type="button"
                  onClick={handleRejectDocument}
                  className="inline-flex items-center gap-1.5 rounded-md border border-red-200 bg-white px-3 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50 whitespace-nowrap shrink-0"
                >
                  <XCircle className="h-3.5 w-3.5" />
                  Reject
                </button>
                <button
                  type="button"
                  onClick={handleConfirmAndPost}
                  className="inline-flex items-center gap-1.5 rounded-md bg-sky-700 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-sky-800 whitespace-nowrap shrink-0"
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Confirm &amp; Post Stock
                </button>
              </>
            )}
          </div>
        </div>

        {dupCheck.isDuplicate && !isPosted && (
          <div className="flex items-start gap-2.5 rounded-md border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
            <div>
              <p className="font-semibold">Duplicate Document Detected</p>
              <p className="mt-0.5">{dupCheck.reason}</p>
            </div>
          </div>
        )}

        {headerDraft.aiQualityWarnings && (
          <div className="flex items-start gap-2.5 rounded-md border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
            <div>
              <p className="font-semibold">AI Legibility &amp; Review Alerts</p>
              <p className="mt-0.5">{headerDraft.aiQualityWarnings}</p>
            </div>
          </div>
        )}

        {activeProducts.length === 0 || activeLocations.length === 0 ? (
          <div className="rounded-md border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900">
            <strong>Master Data Required:</strong> Add at least one Product SKU and one Storage Bin
            Location in <strong>Master Data</strong> before posting accepted stock.
          </div>
        ) : null}

        <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
          {/* Left Pane: Original Document Viewer */}
          <div className="flex flex-col overflow-hidden rounded-lg border border-slate-200 bg-white xl:col-span-5">
            <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-4 py-2.5">
              <span className="truncate text-xs font-semibold text-slate-700">
                Original Document · {headerDraft.fileName || 'Archived File'}
              </span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))))}
                  className="rounded p-1.5 text-slate-600 hover:bg-slate-200"
                  title="Zoom out"
                >
                  <ZoomOut className="h-3.5 w-3.5" />
                </button>
                <span className="w-10 text-center font-mono text-[11px] text-slate-600 tabular-nums">
                  {Math.round(zoom * 100)}%
                </span>
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.min(3, Number((z + 0.25).toFixed(2))))}
                  className="rounded p-1.5 text-slate-600 hover:bg-slate-200"
                  title="Zoom in"
                >
                  <ZoomIn className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setRotation((r) => (r + 90) % 360)}
                  className="rounded p-1.5 text-slate-600 hover:bg-slate-200"
                  title="Rotate 90 degrees"
                >
                  <RotateCw className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            <div className="flex min-h-[480px] max-h-[760px] flex-1 items-center justify-center overflow-auto bg-slate-900 p-4">
              {isLoadingPreview ? (
                <div className="flex items-center gap-2 text-xs text-slate-300">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Loading original file from Google Drive...
                </div>
              ) : drivePreviewUrl ? (
                headerDraft.fileMimeType === 'application/pdf' ? (
                  <iframe
                    src={drivePreviewUrl}
                    title="Original PDF Document"
                    className="h-[680px] w-full rounded bg-white"
                  />
                ) : (
                  <img
                    src={drivePreviewUrl}
                    alt={headerDraft.fileName}
                    referrerPolicy="no-referrer"
                    style={{
                      transform: `scale(${zoom}) rotate(${rotation}deg)`,
                      transformOrigin: 'center center',
                    }}
                    className="max-h-[680px] max-w-full rounded transition-transform duration-150"
                  />
                )
              ) : (
                <div className="text-center text-xs text-slate-400">
                  <FileText className="mx-auto mb-2 h-8 w-8 text-slate-500" />
                  <p>Preview unavailable inline.</p>
                  {headerDraft.driveUrl && (
                    <a
                      href={headerDraft.driveUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="mt-2 inline-block text-sky-400 underline"
                    >
                      Open original file in Google Drive
                    </a>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Right Pane: Header + Line Items + Physical Count + Split-Bin Put-away */}
          <div className="space-y-4 xl:col-span-7">
            {/* Document Header Card */}
            <div className="rounded-lg border border-slate-200 bg-white p-4">
              <h3 className="mb-3 text-xs font-semibold text-slate-700">
                1. Standard Document Header (Human Verification)
              </h3>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <label className="block text-[11px] font-medium text-slate-500">Document Type</label>
                  <select
                    disabled={isPosted}
                    value={headerDraft.documentType}
                    onChange={(e) => setHeaderDraft({ ...headerDraft, documentType: e.target.value })}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 disabled:bg-slate-100"
                  >
                    <option value="Invoice">Invoice</option>
                    <option value="Tax Invoice">Tax Invoice</option>
                    <option value="Delivery Note">Delivery Note</option>
                    <option value="Receipt">Receipt</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-medium text-slate-500">Supplier Master</label>
                  <select
                    disabled={isPosted}
                    value={headerDraft.supplierId}
                    onChange={(e) => {
                      const sup = activeSuppliers.find((s) => s.supplierId === e.target.value);
                      setHeaderDraft({
                        ...headerDraft,
                        supplierId: e.target.value,
                        supplierName: sup ? sup.supplierName : headerDraft.supplierName,
                      });
                    }}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 disabled:bg-slate-100"
                  >
                    <option value="">-- Unlinked ({headerDraft.supplierName || 'Manual'}) --</option>
                    {activeSuppliers.map((s) => (
                      <option key={s.supplierId} value={s.supplierId}>
                        {s.supplierId} · {s.supplierName}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-medium text-slate-500">Document No. *</label>
                  <input
                    type="text"
                    disabled={isPosted}
                    value={headerDraft.documentNo}
                    onChange={(e) => setHeaderDraft({ ...headerDraft, documentNo: e.target.value })}
                    className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 font-mono text-xs text-slate-900 disabled:bg-slate-100"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-medium text-slate-500">Document Date</label>
                  <input
                    type="text"
                    disabled={isPosted}
                    value={headerDraft.documentDate}
                    onChange={(e) => setHeaderDraft({ ...headerDraft, documentDate: e.target.value })}
                    placeholder="YYYY-MM-DD"
                    className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 font-mono text-xs text-slate-900 disabled:bg-slate-100"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-medium text-slate-500">Delivery No.</label>
                  <input
                    type="text"
                    disabled={isPosted}
                    value={headerDraft.deliveryNo}
                    onChange={(e) => setHeaderDraft({ ...headerDraft, deliveryNo: e.target.value })}
                    className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 font-mono text-xs text-slate-900 disabled:bg-slate-100"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-medium text-slate-500">PO Number</label>
                  <input
                    type="text"
                    disabled={isPosted}
                    value={headerDraft.poNumber}
                    onChange={(e) => setHeaderDraft({ ...headerDraft, poNumber: e.target.value })}
                    className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 font-mono text-xs text-slate-900 disabled:bg-slate-100"
                  />
                </div>
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-4 border-t border-slate-100 pt-2.5 text-xs text-slate-500">
                <span>
                  Supplier Printed: <strong className="font-medium text-slate-700">{headerDraft.supplierName || '-'}</strong>
                </span>
                <span>·</span>
                <span className="font-mono tabular-nums">
                  Ref Total: {headerDraft.currency} {headerDraft.total.toLocaleString(undefined, { minimumFractionDigits: 2 })} (reference only)
                </span>
              </div>
            </div>

            {/* Line Items + Physical Count + Split Put-away */}
            <div className="rounded-lg border border-slate-200 bg-white">
              <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
                <div>
                  <h3 className="text-xs font-semibold text-slate-800">
                    2. Line Items, SKU Mapping, Physical Count &amp; Put-away ({linesDraft.length})
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    Document Qty is never posted automatically — inventory updates strictly from verified Accepted Qty and Bin Allocations.
                  </p>
                </div>
                {!isPosted && (
                  <button
                    type="button"
                    onClick={addManualLine}
                    className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Add Line
                  </button>
                )}
              </div>

              <div className="divide-y divide-slate-200">
                {linesDraft.map((line, idx) => {
                  const selectedProd = activeProducts.find((p) => p.internalSku === line.internalSku);
                  const docQtyBase = Number((line.documentQty * (line.conversionFactor || 1)).toFixed(4));
                  const variance = Number((line.actualQtyBase - docQtyBase).toFixed(4));
                  const allocSum = line.allocations.reduce((s, a) => s + (Number(a.quantity) || 0), 0);
                  const allocMismatch = line.acceptedQtyBase > 0 && Math.abs(allocSum - line.acceptedQtyBase) > 1e-4;

                  return (
                    <div key={line.documentLineId} className="space-y-3 p-4">
                      {/* Line Header Meta */}
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <span className="font-mono font-semibold text-slate-900">
                            Line #{line.lineNo}
                          </span>
                          <span className="text-slate-300">·</span>
                          <span className="font-mono text-slate-600 tabular-nums">
                            AI {Math.round(line.aiConfidence * 100)}%
                          </span>
                          {line.reviewFlag && (
                            <>
                              <span className="text-slate-300">·</span>
                              <span className="font-medium text-amber-700">
                                Review Needed{line.reviewReason ? `: ${line.reviewReason}` : ''}
                              </span>
                            </>
                          )}
                        </div>
                        {!isPosted && linesDraft.length > 1 && (
                          <button
                            type="button"
                            onClick={() => setLinesDraft((prev) => prev.filter((_, i) => i !== idx))}
                            className="text-xs text-slate-400 hover:text-red-600"
                            title="Remove line"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>

                      {/* Supplier Code + Internal SKU Mapping + Description */}
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
                        <div className="sm:col-span-3">
                          <label className="block text-[11px] font-medium text-slate-500">
                            Supplier Item Code
                          </label>
                          <input
                            type="text"
                            disabled={isPosted}
                            value={line.supplierItemCode}
                            onChange={(e) => updateLine(idx, { supplierItemCode: e.target.value })}
                            className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 font-mono text-xs text-slate-900 disabled:bg-slate-100"
                          />
                        </div>

                        <div className="sm:col-span-5">
                          <div className="flex items-center justify-between">
                            <label className="block text-[11px] font-medium text-slate-500">
                              Internal SKU (Master) *
                            </label>
                            {!isPosted && (
                              <div className="flex items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() => setScanTarget({ type: 'sku', lineIdx: idx })}
                                  className="inline-flex items-center gap-1 text-[11px] font-medium text-sky-700 hover:text-sky-900"
                                >
                                  <Camera className="h-3 w-3" />
                                  Scan
                                </button>
                                {line.supplierItemCode && line.internalSku && (
                                  <button
                                    type="button"
                                    onClick={() => saveNewMappingFromLine(line)}
                                    className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700 hover:text-emerald-900"
                                  >
                                    <Link2 className="h-3 w-3" />
                                    Save Mapping
                                  </button>
                                )}
                              </div>
                            )}
                          </div>
                          <select
                            disabled={isPosted}
                            value={line.internalSku}
                            onChange={(e) => updateLine(idx, { internalSku: e.target.value })}
                            className={`mt-1 w-full rounded-md border px-2.5 py-1.5 font-mono text-xs text-slate-900 disabled:bg-slate-100 ${
                              !line.internalSku ? 'border-amber-400 bg-amber-50/40' : 'border-slate-300 bg-white'
                            }`}
                          >
                            <option value="">-- Select Internal SKU --</option>
                            {activeProducts.map((p) => (
                              <option key={p.internalSku} value={p.internalSku}>
                                {p.internalSku} · {p.description.slice(0, 42)} ({p.baseUnit})
                              </option>
                            ))}
                          </select>
                        </div>

                        <div className="sm:col-span-4">
                          <label className="block text-[11px] font-medium text-slate-500">
                            Description
                          </label>
                          <input
                            type="text"
                            disabled={isPosted}
                            value={line.description}
                            onChange={(e) => updateLine(idx, { description: e.target.value })}
                            className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900 disabled:bg-slate-100"
                          />
                        </div>
                      </div>

                      {/* Unit Conversion + Document Qty vs Physical Count */}
                      <div className="grid grid-cols-2 gap-3 rounded-md border border-slate-200 bg-slate-50/70 p-3 sm:grid-cols-6">
                        <div>
                          <label className="block text-[11px] font-medium text-slate-500">
                            Doc Qty ({line.unit})
                          </label>
                          <input
                            type="number"
                            step="any"
                            disabled={isPosted}
                            value={line.documentQty}
                            onChange={(e) => {
                              const nextDocQty = Math.max(0, Number(e.target.value) || 0);
                              updateLine(idx, { documentQty: nextDocQty });
                            }}
                            className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 font-mono text-xs tabular-nums disabled:bg-slate-100"
                          />
                        </div>

                        <div>
                          <label className="block text-[11px] font-medium text-slate-500">
                            Unit × Conv.
                          </label>
                          <div className="mt-1 flex gap-1">
                            <input
                              type="text"
                              disabled={isPosted}
                              value={line.unit}
                              onChange={(e) => updateLine(idx, { unit: e.target.value.toUpperCase() })}
                              className="w-14 rounded-md border border-slate-300 bg-white px-1.5 py-1.5 font-mono text-xs uppercase disabled:bg-slate-100"
                            />
                            <input
                              type="number"
                              step="any"
                              min="0.0001"
                              disabled={isPosted}
                              value={line.conversionFactor}
                              onChange={(e) => {
                                const conv = Math.max(0.0001, Number(e.target.value) || 1);
                                const newBase = Number((line.documentQty * conv).toFixed(4));
                                updateLine(idx, {
                                  conversionFactor: conv,
                                  actualQtyBase: newBase,
                                  acceptedQtyBase: Math.max(0, newBase - line.damagedQtyBase),
                                });
                              }}
                              title="Conversion factor to base unit (e.g. 10 for 1 BOX = 10 PCS)"
                              className="w-full rounded-md border border-slate-300 bg-white px-1.5 py-1.5 font-mono text-xs tabular-nums disabled:bg-slate-100"
                            />
                          </div>
                          <span className="mt-0.5 block font-mono text-[10px] text-slate-500 tabular-nums">
                            = {docQtyBase} {selectedProd?.baseUnit || 'BASE'}
                          </span>
                        </div>

                        <div>
                          <label className="block text-[11px] font-medium text-slate-700">
                            Actual Count *
                          </label>
                          <input
                            type="number"
                            step="any"
                            min="0"
                            disabled={isPosted}
                            value={line.actualQtyBase}
                            onChange={(e) => {
                              const actual = Math.max(0, Number(e.target.value) || 0);
                              updateLine(idx, {
                                actualQtyBase: actual,
                                acceptedQtyBase: Math.max(0, actual - line.damagedQtyBase),
                              });
                            }}
                            className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 font-mono text-xs font-semibold text-slate-900 tabular-nums disabled:bg-slate-100"
                          />
                        </div>

                        <div>
                          <label className="block text-[11px] font-medium text-emerald-700">
                            Accepted Qty *
                          </label>
                          <input
                            type="number"
                            step="any"
                            min="0"
                            disabled={isPosted}
                            value={line.acceptedQtyBase}
                            onChange={(e) =>
                              updateLine(idx, { acceptedQtyBase: Math.max(0, Number(e.target.value) || 0) })
                            }
                            className="mt-1 w-full rounded-md border border-emerald-300 bg-white px-2 py-1.5 font-mono text-xs font-semibold text-emerald-800 tabular-nums disabled:bg-slate-100"
                          />
                        </div>

                        <div>
                          <label className="block text-[11px] font-medium text-red-700">
                            Damaged Qty
                          </label>
                          <input
                            type="number"
                            step="any"
                            min="0"
                            disabled={isPosted}
                            value={line.damagedQtyBase}
                            onChange={(e) => {
                              const dmg = Math.max(0, Number(e.target.value) || 0);
                              updateLine(idx, {
                                damagedQtyBase: dmg,
                                acceptedQtyBase: Math.max(0, line.actualQtyBase - dmg),
                              });
                            }}
                            className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 font-mono text-xs text-red-700 tabular-nums disabled:bg-slate-100"
                          />
                        </div>

                        <div>
                          <label className="block text-[11px] font-medium text-slate-500">
                            Variance
                          </label>
                          <div
                            className={`mt-1 rounded-md border px-2 py-1.5 font-mono text-xs font-semibold tabular-nums ${
                              variance === 0
                                ? 'border-slate-200 bg-white text-slate-600'
                                : variance < 0
                                ? 'border-amber-300 bg-amber-50 text-amber-800'
                                : 'border-sky-300 bg-sky-50 text-sky-800'
                            }`}
                          >
                            {variance > 0 ? `+${variance}` : variance}
                          </div>
                        </div>
                      </div>

                      {/* Serial/Lot + Notes */}
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <div>
                          <label className="block text-[11px] font-medium text-slate-500">
                            Serial / Lot No. {selectedProd?.serialLotControl ? '(Required)' : '(Optional)'}
                          </label>
                          <input
                            type="text"
                            disabled={isPosted}
                            value={line.serialOrLotNo}
                            onChange={(e) => updateLine(idx, { serialOrLotNo: e.target.value })}
                            placeholder={
                              selectedProd?.serialLotControl
                                ? 'Mandatory for this controlled part'
                                : 'Optional batch or serial number'
                            }
                            className={`mt-1 w-full rounded-md border px-2.5 py-1.5 font-mono text-xs text-slate-900 disabled:bg-slate-100 ${
                              selectedProd?.serialLotControl && !line.serialOrLotNo.trim()
                                ? 'border-amber-400 bg-amber-50/40'
                                : 'border-slate-300'
                            }`}
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-medium text-slate-500">
                            Receiving Notes / Damage Remarks
                          </label>
                          <input
                            type="text"
                            disabled={isPosted}
                            value={line.notes}
                            onChange={(e) => updateLine(idx, { notes: e.target.value })}
                            placeholder="Condition remarks or shortage note"
                            className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900 disabled:bg-slate-100"
                          />
                        </div>
                      </div>

                      {/* Split-Bin Put-away Allocations */}
                      <div className="space-y-2 pt-1">
                        <div className="flex items-center justify-between">
                          <span className="text-[11px] font-semibold text-slate-600">
                            Put-away Bin Allocation (Supports Multi-Bin Split)
                          </span>
                          <div className="flex items-center gap-3">
                            <span
                              className={`font-mono text-[11px] tabular-nums ${
                                allocMismatch ? 'font-semibold text-red-600' : 'text-slate-500'
                              }`}
                            >
                              Allocated: {allocSum} / {line.acceptedQtyBase}
                            </span>
                            {!isPosted && (
                              <button
                                type="button"
                                onClick={() =>
                                  updateLine(idx, {
                                    allocations: [
                                      ...line.allocations,
                                      {
                                        locationId: activeLocations[0]?.locationId || '',
                                        quantity: Math.max(0, line.acceptedQtyBase - allocSum),
                                      },
                                    ],
                                  })
                                }
                                className="inline-flex items-center gap-1 text-[11px] font-medium text-sky-700 hover:text-sky-900"
                              >
                                <Plus className="h-3 w-3" />
                                Split Bin
                              </button>
                            )}
                          </div>
                        </div>

                        <div className="space-y-1.5">
                          {line.allocations.map((alloc, aIdx) => (
                            <div key={aIdx} className="flex flex-wrap items-center gap-2">
                              <select
                                disabled={isPosted}
                                value={alloc.locationId}
                                onChange={(e) => {
                                  const next = line.allocations.map((a, i) =>
                                    i === aIdx ? { ...a, locationId: e.target.value } : a
                                  );
                                  updateLine(idx, { allocations: next });
                                }}
                                className="min-w-[200px] flex-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 disabled:bg-slate-100"
                              >
                                <option value="">-- Select Bin Location --</option>
                                {activeLocations.map((loc) => (
                                  <option key={loc.locationId} value={loc.locationId}>
                                    {loc.locationId} (Zone {loc.zone} / Rack {loc.rack} / Shelf {loc.shelf} / Bin {loc.bin})
                                  </option>
                                ))}
                              </select>
                              {!isPosted && (
                                <button
                                  type="button"
                                  onClick={() => setScanTarget({ type: 'bin', lineIdx: idx, allocIdx: aIdx })}
                                  className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                                  title="Scan Bin Barcode"
                                >
                                  <Camera className="h-3.5 w-3.5" />
                                </button>
                              )}
                              <input
                                type="number"
                                step="any"
                                min="0"
                                disabled={isPosted}
                                value={alloc.quantity}
                                onChange={(e) => {
                                  const q = Math.max(0, Number(e.target.value) || 0);
                                  const next = line.allocations.map((a, i) =>
                                    i === aIdx ? { ...a, quantity: q } : a
                                  );
                                  updateLine(idx, { allocations: next });
                                }}
                                className="w-24 rounded-md border border-slate-300 px-2.5 py-1.5 text-right font-mono text-xs tabular-nums disabled:bg-slate-100"
                              />
                              {!isPosted && line.allocations.length > 1 && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    updateLine(idx, {
                                      allocations: line.allocations.filter((_, i) => i !== aIdx),
                                    })
                                  }
                                  className="p-1 text-slate-400 hover:text-red-600"
                                  aria-label="Remove bin row"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              )}
                            </div>
                          ))}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>

        <BarcodeScannerModal
          open={Boolean(scanTarget)}
          title={scanTarget?.type === 'bin' ? 'Scan Storage Bin Barcode' : 'Scan Product SKU Barcode'}
          onScan={handleBarcodeResult}
          onClose={() => setScanTarget(null)}
        />
      </div>
    );
  }

  // Default View: Upload Panel + Document Queue
  return (
    <div className="space-y-6">
      {/* Upload & AI Extraction Panel */}
      <section className="rounded-lg border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900">
              Upload Receiving Document (AI Extraction + Drive Archive)
            </h2>
            <p className="mt-1 text-xs text-slate-500">
              Upload Thai or English Invoices, Tax Invoices, or Delivery Notes (PDF / JPG / PNG, max 15 MB).
              AI creates a Draft only — inventory never updates until verified and confirmed.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <label className="text-xs font-medium text-slate-600" htmlFor="doc-type-select">
              Document Type
            </label>
            <select
              id="doc-type-select"
              value={docTypeHint}
              onChange={(e) =>
                setDocTypeHint(e.target.value as 'Auto' | 'Invoice' | 'Tax Invoice' | 'Delivery Note')
              }
              className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800"
            >
              <option value="Auto">Auto-detect</option>
              <option value="Invoice">Invoice</option>
              <option value="Tax Invoice">Tax Invoice</option>
              <option value="Delivery Note">Delivery Note</option>
            </select>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-12">
          <label className="flex cursor-pointer flex-col items-center justify-center rounded-lg border border-dashed border-slate-300 bg-slate-50 px-6 py-8 text-center transition-colors hover:border-sky-500 hover:bg-sky-50/40 lg:col-span-8">
            <Upload className="h-6 w-6 text-slate-400" />
            <span className="mt-2 text-sm font-medium text-slate-800">
              {selectedFile ? selectedFile.name : 'Choose PDF, JPG, PNG, or capture from camera'}
            </span>
            <span className="mt-1 text-xs text-slate-500">
              {selectedFile
                ? `${(selectedFile.size / 1024).toFixed(1)} KB · ${selectedFile.type}`
                : 'SHA-256 duplicate check runs automatically before archiving'}
            </span>
            <input
              type="file"
              accept="application/pdf,image/jpeg,image/png,image/webp"
              onChange={handleFileChange}
              className="hidden"
            />
          </label>

          <div className="flex flex-col justify-between rounded-lg border border-slate-200 bg-slate-50/60 p-4 lg:col-span-4">
            <div className="space-y-1.5 text-xs text-slate-600">
              <p className="font-semibold text-slate-800">Extraction Checklist</p>
              <p>· Reads Supplier, Doc No., Date, PO &amp; Line Items</p>
              <p>· Exact-match lookup against Supplier SKU Mapping</p>
              <p>· Flags blur, skew, dot-matrix noise &amp; math mismatches</p>
              <p>· Archives original file to Google Drive folder</p>
            </div>

            <button
              type="button"
              onClick={handleUploadAndExtract}
              disabled={!selectedFile || isExtracting}
              className="mt-4 inline-flex w-full items-center justify-center gap-2 rounded-md bg-sky-700 px-4 py-2.5 text-xs font-semibold text-white transition-colors hover:bg-sky-800 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {isExtracting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Extracting with Gemini AI...
                </>
              ) : (
                <>
                  <FileText className="h-4 w-4" />
                  Extract &amp; Queue for Review
                </>
              )}
            </button>
          </div>
        </div>

        {extractError && (
          <div className="mt-3 rounded-md border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700">
            {extractError}
          </div>
        )}
      </section>

      {/* Document Review Queue */}
      <section className="rounded-lg border border-slate-200 bg-white">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3.5">
          <div>
            <h3 className="font-display text-sm font-semibold text-slate-900">
              Receiving Documents Queue
            </h3>
            <p className="text-xs text-slate-500">
              Select a document to open Split-Screen Review, Physical Count, and Bin Put-away.
            </p>
          </div>

          <div className="flex items-center gap-1 rounded-md bg-slate-100 p-1">
            {(['pending', 'posted', 'all'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setStatusFilter(tab)}
                className={`rounded px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  statusFilter === tab
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {tab === 'pending' ? 'Pending Review' : tab === 'posted' ? 'Posted' : 'All'}
              </button>
            ))}
          </div>
        </div>

        {filteredDocuments.length === 0 ? (
          <div className="px-6 py-12 text-center">
            <FileText className="mx-auto h-8 w-8 text-slate-300" />
            <p className="mt-2 text-sm font-medium text-slate-700">No documents in this queue</p>
            <p className="mt-1 text-xs text-slate-500">
              Upload an Invoice or Delivery Note above to run Gemini AI extraction and start verification.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-slate-500">
                <tr>
                  <th className="px-4 py-2.5 font-medium">Document ID</th>
                  <th className="px-4 py-2.5 font-medium">Type &amp; No.</th>
                  <th className="px-4 py-2.5 font-medium">Supplier</th>
                  <th className="px-4 py-2.5 font-medium">Date</th>
                  <th className="px-4 py-2.5 text-right font-medium">Lines</th>
                  <th className="px-4 py-2.5 text-right font-medium">AI Conf.</th>
                  <th className="px-4 py-2.5 font-medium">Status</th>
                  <th className="px-4 py-2.5 text-right font-medium">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredDocuments.map((doc) => {
                  const lineCount = db.documentLines.filter((l) => l.documentId === doc.documentId).length;
                  return (
                    <tr key={doc.documentId} className="hover:bg-slate-50">
                      <td className="px-4 py-3 font-mono font-medium text-slate-900 whitespace-nowrap">
                        {doc.documentId}
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-mono font-medium text-slate-900">
                          {doc.documentNo || '(No Number)'}
                        </div>
                        <div className="text-[11px] text-slate-500">{doc.documentType}</div>
                      </td>
                      <td className="px-4 py-3 text-slate-700">{doc.supplierName || '-'}</td>
                      <td className="px-4 py-3 font-mono text-slate-600 tabular-nums whitespace-nowrap">
                        {doc.documentDate || '-'}
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-slate-700 tabular-nums">
                        {lineCount}
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-slate-700 tabular-nums">
                        {Math.round((doc.aiOverallConfidence || 0) * 100)}%
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <span
                          className={`font-medium ${
                            doc.status === 'Posted'
                              ? 'text-emerald-700'
                              : doc.status === 'Rejected' || doc.status === 'Failed'
                              ? 'text-red-700'
                              : doc.status === 'Needs Correction'
                              ? 'text-amber-700'
                              : 'text-sky-700'
                          }`}
                        >
                          {doc.status}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => openDocumentForReview(doc)}
                          className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-100"
                        >
                          {doc.status === 'Posted' ? 'Inspect' : 'Review & Receive'}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
};
