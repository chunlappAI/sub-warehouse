import React from 'react';
import { Database, FileScan, FolderArchive, ShieldCheck } from 'lucide-react';

interface SignedOutLandingProps {
  onSignIn: () => void;
  onEnterDemo: () => void;
  isSigningIn: boolean;
  notice: string | null;
}

export const SignedOutLanding: React.FC<SignedOutLandingProps> = ({
  onSignIn,
  onEnterDemo,
  isSigningIn,
  notice,
}) => {
  return (
    <div className="flex min-h-screen flex-col bg-slate-50 text-slate-900">
      <header className="border-b border-slate-200 bg-white px-6 py-4">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-8">
          <span className="font-display text-base font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0">
            Special Parts Inventory
          </span>
          <span className="text-xs text-slate-500 whitespace-nowrap shrink-0">
            Google Sheets &amp; Drive Sub-Warehouse Control
          </span>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-6xl flex-1 items-center px-6 py-12">
        <div className="grid w-full grid-cols-1 items-stretch gap-10 lg:grid-cols-12">
          <section className="flex flex-col justify-center lg:col-span-7">
            <p className="text-xs font-medium text-sky-700">
              Sub-Warehouse Operations · Human-in-the-Loop AI Receiving
            </p>
            <h1 className="mt-3 max-w-xl font-display text-3xl font-bold tracking-tight text-slate-900 sm:text-4xl [text-wrap:balance]">
              Special Parts Inventory Management System
            </h1>
            <p className="mt-4 max-w-xl text-sm leading-relaxed text-slate-600">
              ระบบบริหารคลังสินค้าย่อยสำหรับอะไหล่และชิ้นส่วนพิเศษ เชื่อมต่อฐานข้อมูลบน Google Sheets
              และจัดเก็บเอกสารต้นฉบับบน Google Drive พร้อม AI ช่วยอ่านเอกสาร Invoice / Delivery Note
              และให้พนักงานตรวจสอบ ยืนยันยอดจริง และระบุตำแหน่งจัดเก็บถึงระดับ Bin
            </p>

            <div className="mt-8 grid grid-cols-1 gap-5 border-t border-slate-200 pt-6 sm:grid-cols-2">
              <div className="space-y-1">
                <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                  <FileScan className="h-4 w-4 text-sky-700" />
                  AI Document Extraction
                </div>
                <p className="text-xs leading-relaxed text-slate-600">
                  อ่านเอกสาร Invoice และใบส่งของไทย/อังกฤษ แบบ Split-screen พร้อมตรวจเอกสารซ้ำและจับคู่ Supplier SKU
                </p>
              </div>
              <div className="space-y-1">
                <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                  <Database className="h-4 w-4 text-sky-700" />
                  12-Tab Google Sheets Ledger
                </div>
                <p className="text-xs leading-relaxed text-slate-600">
                  เก็บ Master Data, Inventory แยก Bin/Serial, Transactions แบบห้ามลบ และ Audit Log ตรวจสอบย้อนหลังได้
                </p>
              </div>
              <div className="space-y-1">
                <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                  <FolderArchive className="h-4 w-4 text-sky-700" />
                  Google Drive Original Archive
                </div>
                <p className="text-xs leading-relaxed text-slate-600">
                  จัดเก็บไฟล์ต้นฉบับ PDF/JPG/PNG ในโฟลเดอร์ Google Drive ของคุณผูกกับทุก Document ID
                </p>
              </div>
              <div className="space-y-1">
                <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                  <ShieldCheck className="h-4 w-4 text-sky-700" />
                  Controlled Posting &amp; Scanning
                </div>
                <p className="text-xs leading-relaxed text-slate-600">
                  รองรับ IN / OUT / MOVE / ADJUST / Reserve / Return, แปลงหน่วยนับ, แบ่งเก็บหลาย Bin และสแกน Barcode/QR
                </p>
              </div>
            </div>
          </section>

          <section className="flex items-center lg:col-span-5">
            <div className="w-full rounded-lg border border-slate-200 bg-white p-7">
              <h2 className="font-display text-lg font-semibold text-slate-900">
                Connect Google Workspace
              </h2>
              <p className="mt-2 text-xs leading-relaxed text-slate-600">
                Sign in with your Google account to create or connect your inventory spreadsheet in
                <strong className="font-semibold text-slate-800"> Google Sheets</strong> and archive
                receiving documents in <strong className="font-semibold text-slate-800">Google Drive</strong>.
              </p>

              <div className="mt-6 space-y-2 border-y border-slate-100 py-4 text-xs text-slate-600">
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">Google Drive</span>
                  <span className="font-medium text-slate-800">App files &amp; document archive</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">Google Sheets</span>
                  <span className="font-medium text-slate-800">Read &amp; update inventory tabs</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">Session Storage</span>
                  <span className="font-medium text-slate-800">In-memory access token only</span>
                </div>
              </div>

              {notice && (
                <div className="mt-4 rounded-md border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700">
                  {notice}
                </div>
              )}

              <div className="mt-6">
                <button
                  type="button"
                  onClick={onSignIn}
                  disabled={isSigningIn}
                  className="gsi-material-button w-full"
                >
                  <div className="gsi-material-button-content-wrapper">
                    <div className="gsi-material-button-icon">
                      <svg
                        version="1.1"
                        xmlns="http://www.w3.org/2000/svg"
                        viewBox="0 0 48 48"
                        style={{ display: 'block' }}
                      >
                        <path
                          fill="#EA4335"
                          d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
                        />
                        <path
                          fill="#4285F4"
                          d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
                        />
                        <path
                          fill="#FBBC05"
                          d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
                        />
                        <path
                          fill="#34A853"
                          d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
                        />
                        <path fill="none" d="M0 0h48v48H0z" />
                      </svg>
                    </div>
                    <span className="gsi-material-button-contents">
                      {isSigningIn ? 'Signing in...' : 'Sign in with Google'}
                    </span>
                  </div>
                </button>

                <div className="my-4 flex items-center gap-3 text-[11px] text-slate-400">
                  <div className="h-px flex-1 bg-slate-200" />
                  <span>or test locally</span>
                  <div className="h-px flex-1 bg-slate-200" />
                </div>

                <button
                  type="button"
                  onClick={onEnterDemo}
                  disabled={isSigningIn}
                  className="flex w-full items-center justify-center gap-2 rounded-md border border-amber-300 bg-amber-50 px-4 py-2.5 text-xs font-semibold text-amber-900 transition-colors hover:bg-amber-100 disabled:opacity-50"
                >
                  <Database className="h-3.5 w-3.5 text-amber-700" />
                  เข้าสู่ Local Demo Mode (ไม่ต้อง Sign-in)
                </button>
                <p className="mt-2 text-center text-[11px] text-slate-500">
                  จำลองฐานข้อมูล 12 ชีตในเบราว์เซอร์ (`localStorage`) พร้อมข้อมูลตัวอย่างสำหรับทดสอบทันที
                </p>
              </div>
            </div>
          </section>
        </div>
      </main>
    </div>
  );
};
