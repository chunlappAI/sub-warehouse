import React, { useEffect, useId, useRef, useState } from 'react';
import { Camera, ImageUp, Keyboard, X } from 'lucide-react';
import { Html5Qrcode } from 'html5-qrcode';

interface BarcodeScannerModalProps {
  open: boolean;
  title?: string;
  subtitle?: string;
  onScan: (decodedText: string) => void;
  onClose: () => void;
}

export const BarcodeScannerModal: React.FC<BarcodeScannerModalProps> = ({
  open,
  title = 'Scan Barcode / QR Code',
  subtitle = 'Point your device camera at a SKU, Part Number, or Bin barcode.',
  onScan,
  onClose,
}) => {
  const rawId = useId().replace(/:/g, '');
  const containerId = `qr-reader-${rawId}`;
  const scannerRef = useRef<Html5Qrcode | null>(null);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [isStarting, setIsStarting] = useState(false);
  const [manualValue, setManualValue] = useState('');

  useEffect(() => {
    if (!open) return;

    let cancelled = false;
    setCameraError(null);
    setIsStarting(true);
    setManualValue('');

    const startScanner = async () => {
      try {
        const html5Qr = new Html5Qrcode(containerId);
        scannerRef.current = html5Qr;
        await html5Qr.start(
          { facingMode: 'environment' },
          {
            fps: 10,
            qrbox: { width: 260, height: 160 },
          },
          (decodedText) => {
            if (cancelled) return;
            const cleaned = decodedText.trim();
            if (cleaned) {
              stopScanner().finally(() => {
                onScan(cleaned);
                onClose();
              });
            }
          },
          () => {
            // frame-by-frame miss is normal
          }
        );
        if (!cancelled) setIsStarting(false);
      } catch (err) {
        if (!cancelled) {
          setIsStarting(false);
          const msg =
            err instanceof Error
              ? err.message
              : 'Camera access unavailable. You can upload a barcode photo or enter the code manually below.';
          setCameraError(msg);
        }
      }
    };

    const stopScanner = async () => {
      const instance = scannerRef.current;
      scannerRef.current = null;
      if (instance) {
        try {
          if (instance.isScanning) {
            await instance.stop();
          }
          instance.clear();
        } catch {
          // ignore teardown errors
        }
      }
    };

    startScanner();

    return () => {
      cancelled = true;
      stopScanner();
    };
  }, [open, containerId, onScan, onClose]);

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setCameraError(null);
    try {
      const tempId = `${containerId}-file`;
      const tempEl = document.getElementById(tempId);
      if (!tempEl) return;
      const reader = new Html5Qrcode(tempId);
      const decoded = await reader.scanFile(file, false);
      reader.clear();
      if (decoded.trim()) {
        onScan(decoded.trim());
        onClose();
      }
    } catch {
      setCameraError('Could not detect a readable Barcode or QR code in that image.');
    } finally {
      e.target.value = '';
    }
  };

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualValue.trim()) return;
    onScan(manualValue.trim());
    onClose();
  };

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div className="w-full max-w-md overflow-hidden rounded-lg border border-slate-200 bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
          <div className="flex items-center gap-2">
            <Camera className="h-4 w-4 text-sky-700" />
            <h2 className="text-sm font-semibold text-slate-900">{title}</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            aria-label="Close scanner"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 p-5">
          <p className="text-xs text-slate-600">{subtitle}</p>

          <div className="relative min-h-[240px] overflow-hidden rounded-md border border-slate-200 bg-slate-950">
            <div id={containerId} className="w-full" />
            <div id={`${containerId}-file`} className="hidden" />
            {isStarting && !cameraError && (
              <div className="absolute inset-0 flex items-center justify-center text-xs text-slate-300">
                Initializing camera...
              </div>
            )}
            {cameraError && (
              <div className="flex min-h-[220px] flex-col items-center justify-center p-5 text-center text-xs text-slate-300">
                <p className="font-medium text-amber-300">Camera unavailable</p>
                <p className="mt-1.5 text-slate-400">{cameraError}</p>
              </div>
            )}
          </div>

          <div className="flex items-center justify-between gap-3 border-t border-slate-200 pt-3">
            <label className="inline-flex cursor-pointer items-center gap-2 rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0">
              <ImageUp className="h-3.5 w-3.5 text-slate-500" />
              Scan from Photo
              <input
                type="file"
                accept="image/*"
                onChange={handleImageUpload}
                className="hidden"
              />
            </label>
            <span className="text-xs text-slate-400">or type / USB scanner</span>
          </div>

          <form onSubmit={handleManualSubmit} className="flex gap-2">
            <div className="relative flex-1">
              <Keyboard className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" />
              <input
                type="text"
                value={manualValue}
                onChange={(e) => setManualValue(e.target.value)}
                placeholder="Enter barcode, SKU, or Bin ID"
                className="w-full rounded-md border border-slate-300 py-2 pl-8 pr-3 font-mono text-xs text-slate-900 focus:border-sky-600 focus:outline-none focus:ring-1 focus:ring-sky-600"
              />
            </div>
            <button
              type="submit"
              className="rounded-md bg-slate-900 px-3.5 py-2 text-xs font-medium text-white hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              Use Code
            </button>
          </form>
        </div>
      </div>
    </div>
  );
};
