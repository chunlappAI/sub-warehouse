import React, { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import { User } from 'firebase/auth';
import {
  ArrowRightLeft,
  BarChart3,
  Database,
  ExternalLink,
  FileScan,
  FolderPlus,
  LayoutDashboard,
  Link as LinkIcon,
  Loader2,
  LogOut,
  Menu,
  RefreshCw,
  Search,
  Settings,
  X,
} from 'lucide-react';
import {
  WorkspaceConnection,
  WorkspaceDatabase,
} from './types';
import {
  clearAccessToken,
  googleSignIn,
  initAuth,
  logout,
} from './services/authService';
import {
  connectExistingSpreadsheet,
  createWorkspaceResources,
  discoverWorkspaceInDrive,
  getSavedConnection,
  loadDatabase,
  saveConnection,
  TAB_NAMES,
  WorkspaceAuthError,
} from './services/workspaceService';
import {
  DEMO_ACCESS_TOKEN,
  DEMO_USER_PROFILE,
  getDemoConnection,
  isDemoToken,
  resetDemoDatabase,
} from './services/demoWorkspace';
import { SignedOutLanding } from './components/SignedOutLanding';
import { ConfirmDialogConfig, ConfirmModal } from './components/ConfirmModal';
import { DashboardView, NavTab } from './components/DashboardView';

const DocumentReceivingView = lazy(() =>
  import('./components/DocumentReceivingView').then((m) => ({ default: m.DocumentReceivingView }))
);
const InventorySearchView = lazy(() =>
  import('./components/InventorySearchView').then((m) => ({ default: m.InventorySearchView }))
);
const StockMovementView = lazy(() =>
  import('./components/StockMovementView').then((m) => ({ default: m.StockMovementView }))
);
const MasterDataView = lazy(() =>
  import('./components/MasterDataView').then((m) => ({ default: m.MasterDataView }))
);
const ReportsAuditView = lazy(() =>
  import('./components/ReportsAuditView').then((m) => ({ default: m.ReportsAuditView }))
);

const NAV_ITEMS: Array<{ id: NavTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'receiving', label: 'AI Receiving', icon: FileScan },
  { id: 'inventory', label: 'Inventory Search', icon: Search },
  { id: 'movements', label: 'Stock Movements', icon: ArrowRightLeft },
  { id: 'master', label: 'Master Data', icon: Settings },
  { id: 'reports', label: 'Reports & Audit', icon: BarChart3 },
];

export default function App() {
  const [isCheckingAuth, setIsCheckingAuth] = useState(true);
  const [needsAuth, setNeedsAuth] = useState(true);
  const [user, setUser] = useState<User | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [isLoggingIn, setIsLoggingIn] = useState(false);
  const [authNotice, setAuthNotice] = useState<string | null>(null);

  const [connection, setConnection] = useState<WorkspaceConnection | null>(null);
  const [isDiscovering, setIsDiscovering] = useState(false);
  const [existingSheetInput, setExistingSheetInput] = useState('');
  const [setupError, setSetupError] = useState<string | null>(null);

  const [db, setDb] = useState<WorkspaceDatabase | null>(null);
  const [isSyncing, setIsSyncing] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<NavTab>('dashboard');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [movementPrefill, setMovementPrefill] = useState<{ sku: string; locationId: string } | null>(null);

  const [confirmConfig, setConfirmConfig] = useState<ConfirmDialogConfig | null>(null);
  const [isConfirmProcessing, setIsConfirmProcessing] = useState(false);

  const [toast, setToast] = useState<{ message: string; tone: 'success' | 'error' | 'info' } | null>(null);

  const notify = useCallback((message: string, tone: 'success' | 'error' | 'info' = 'info') => {
    setToast({ message, tone });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 5000);
    return () => clearTimeout(timer);
  }, [toast]);

  const handleSessionExpired = useCallback((msg?: string) => {
    clearAccessToken();
    setToken(null);
    setNeedsAuth(true);
    setAuthNotice(msg || 'Your Google Workspace session expired. Please sign in again to continue.');
  }, []);

  const syncDatabase = useCallback(
    async (activeToken: string, activeConn: WorkspaceConnection) => {
      setIsSyncing(true);
      setSyncError(null);
      try {
        const loaded = await loadDatabase(activeToken, activeConn.spreadsheetId);
        setDb(loaded);
      } catch (err) {
        if (err instanceof WorkspaceAuthError) {
          handleSessionExpired(err.message);
          return;
        }
        const msg = err instanceof Error ? err.message : 'Failed to load Google Sheets data.';
        setSyncError(msg);
      } finally {
        setIsSyncing(false);
      }
    },
    [handleSessionExpired]
  );

  const bootstrapWorkspace = useCallback(
    async (signedInUser: User, accessToken: string) => {
      setIsDiscovering(true);
      setSetupError(null);
      try {
        const email = signedInUser.email || 'user@local';
        const saved = getSavedConnection(email);
        if (saved) {
          setConnection(saved);
          await syncDatabase(accessToken, saved);
          return;
        }
        const discovered = await discoverWorkspaceInDrive(accessToken);
        if (discovered) {
          saveConnection(email, discovered);
          setConnection(discovered);
          await syncDatabase(accessToken, discovered);
        } else {
          setConnection(null);
          setDb(null);
        }
      } catch (err) {
        if (err instanceof WorkspaceAuthError) {
          handleSessionExpired(err.message);
          return;
        }
        setSetupError(err instanceof Error ? err.message : 'Unable to check Google Drive.');
      } finally {
        setIsDiscovering(false);
      }
    },
    [syncDatabase, handleSessionExpired]
  );

  useEffect(() => {
    const unsubscribe = initAuth(
      (signedInUser, accessToken) => {
        setUser(signedInUser);
        setToken(accessToken);
        setNeedsAuth(false);
        setIsCheckingAuth(false);
        bootstrapWorkspace(signedInUser, accessToken);
      },
      () => {
        setUser(null);
        setToken(null);
        setNeedsAuth(true);
        setIsCheckingAuth(false);
      }
    );
    return unsubscribe;
  }, [bootstrapWorkspace]);

  const handleLogin = async () => {
    if (isLoggingIn) return;
    setIsLoggingIn(true);
    setAuthNotice(null);
    try {
      const result = await googleSignIn();
      if (result.status === 'success') {
        setUser(result.user);
        setToken(result.accessToken);
        setNeedsAuth(false);
        await bootstrapWorkspace(result.user, result.accessToken);
      } else if (result.status === 'cancelled') {
        setAuthNotice(
          'Sign-in pop-up was closed before completing. Click "Sign in with Google" to try again, and make sure pop-ups are allowed.'
        );
      } else {
        setAuthNotice(result.message);
      }
    } finally {
      setIsLoggingIn(false);
    }
  };

  const handleEnterDemoMode = async () => {
    setAuthNotice(null);
    const demoUser = DEMO_USER_PROFILE as unknown as User;
    const demoConn = getDemoConnection();
    setUser(demoUser);
    setToken(DEMO_ACCESS_TOKEN);
    setConnection(demoConn);
    setNeedsAuth(false);
    setIsDiscovering(false);
    setSetupError(null);
    await syncDatabase(DEMO_ACCESS_TOKEN, demoConn);
    notify('Entered Local Demo Mode — data is stored in your browser (localStorage).', 'info');
  };

  const handleResetDemoData = () => {
    if (!token || !connection || !isDemoToken(token)) return;
    requestConfirm({
      title: 'Reset Local Demo Data?',
      description:
        'This restores all 12 simulated tabs in browser storage back to the initial sample spare parts dataset.',
      confirmLabel: 'Reset Demo Data',
      onConfirm: async () => {
        resetDemoDatabase();
        await syncDatabase(token, connection);
        notify('Local Demo data has been reset to sample seed.', 'success');
      },
    });
  };

  const handleSignOut = async () => {
    if (!isDemoToken(token)) {
      await logout();
    }
    setUser(null);
    setToken(null);
    setConnection(null);
    setDb(null);
    setNeedsAuth(true);
  };

  const requestConfirm = useCallback((config: ConfirmDialogConfig) => {
    setConfirmConfig(config);
  }, []);

  const confirmLockRef = useRef(false);

  const executeConfirmedAction = async () => {
    if (!confirmConfig || confirmLockRef.current) return;
    confirmLockRef.current = true;
    setIsConfirmProcessing(true);
    try {
      await confirmConfig.onConfirm();
      setConfirmConfig(null);
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        setConfirmConfig(null);
        handleSessionExpired(err.message);
        return;
      }
      const msg = err instanceof Error ? err.message : 'Operation failed.';
      notify(msg, 'error');
      setConfirmConfig(null);
    } finally {
      confirmLockRef.current = false;
      setIsConfirmProcessing(false);
    }
  };

  const handleInitializeNewWorkspace = () => {
    if (!token || !user) return;
    requestConfirm({
      title: 'Create New Inventory Database in Google Sheets & Drive?',
      description:
        'This creates a new Google Drive folder for original invoices and a 12-tab Google Spreadsheet in your Google account.',
      details: [
        'Drive Folder: Special Parts Documents',
        'Google Sheet: Special Parts Inventory Database',
        `12 Schema Tabs: ${TAB_NAMES.join(', ')}`,
      ],
      confirmLabel: 'Create Workspace',
      onConfirm: async () => {
        const email = user.email || 'admin@local';
        const conn = await createWorkspaceResources(token, email, user.displayName || '');
        saveConnection(email, conn);
        setConnection(conn);
        await syncDatabase(token, conn);
        notify('Google Sheets database and Drive archive created.', 'success');
      },
    });
  };

  const handleConnectExistingSheet = (e: React.FormEvent) => {
    e.preventDefault();
    if (!token || !user || !existingSheetInput.trim()) return;
    requestConfirm({
      title: 'Connect Existing Google Spreadsheet?',
      description:
        'The app will inspect your spreadsheet and create only any missing schema tabs required by the inventory system without overwriting existing rows.',
      details: [
        `Target Spreadsheet: ${existingSheetInput.trim().slice(0, 80)}`,
        'Creates Special Parts Documents folder in Google Drive if not present',
      ],
      confirmLabel: 'Connect Spreadsheet',
      onConfirm: async () => {
        const email = user.email || 'admin@local';
        const conn = await connectExistingSpreadsheet(
          token,
          existingSheetInput.trim(),
          email,
          user.displayName || ''
        );
        saveConnection(email, conn);
        setConnection(conn);
        await syncDatabase(token, conn);
        notify(`Connected to "${conn.spreadsheetName}".`, 'success');
      },
    });
  };

  if (isCheckingAuth) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 text-slate-600">
        <div className="flex items-center gap-2.5 text-sm">
          <Loader2 className="h-4 w-4 animate-spin text-sky-700" />
          Checking Google Workspace session...
        </div>
      </div>
    );
  }

  if (needsAuth || !token || !user) {
    return (
      <SignedOutLanding
        onSignIn={handleLogin}
        onEnterDemo={handleEnterDemoMode}
        isSigningIn={isLoggingIn}
        notice={authNotice}
      />
    );
  }

  // Signed in, discovering or setting up Google Sheets + Drive workspace
  if (isDiscovering || !connection) {
    return (
      <div className="min-h-screen bg-slate-50">
        <header className="border-b border-slate-200 bg-white px-6 py-4">
          <div className="mx-auto flex max-w-4xl items-center justify-between gap-4">
            <span className="font-display text-base font-bold text-slate-900">
              Special Parts Inventory
            </span>
            <div className="flex items-center gap-4 text-xs">
              <span className="text-slate-600">{user.email}</span>
              <button
                type="button"
                onClick={handleSignOut}
                className="inline-flex items-center gap-1 font-medium text-slate-600 hover:text-slate-900"
              >
                <LogOut className="h-3.5 w-3.5" />
                Sign out
              </button>
            </div>
          </div>
        </header>

        <main className="mx-auto max-w-4xl px-6 py-12">
          {isDiscovering ? (
            <div className="flex flex-col items-center justify-center rounded-lg border border-slate-200 bg-white p-12 text-center">
              <Loader2 className="h-6 w-6 animate-spin text-sky-700" />
              <p className="mt-3 text-sm font-medium text-slate-800">
                Checking Google Drive for existing inventory spreadsheet...
              </p>
            </div>
          ) : (
            <div className="space-y-6">
              <div>
                <h1 className="font-display text-2xl font-bold text-slate-900">
                  Initialize Google Sheets &amp; Drive Storage
                </h1>
                <p className="mt-1 text-sm text-slate-600">
                  No existing Special Parts Inventory Database was found in your Drive. Create a fresh
                  12-tab spreadsheet or link an existing Google Sheet below.
                </p>
              </div>

              {setupError && (
                <div className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700">
                  {setupError}
                </div>
              )}

              <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
                <div className="flex flex-col justify-between rounded-lg border border-slate-200 bg-white p-6">
                  <div>
                    <FolderPlus className="h-6 w-6 text-sky-700" />
                    <h2 className="mt-3 font-display text-base font-semibold text-slate-900">
                      Create New Database &amp; Folder
                    </h2>
                    <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
                      Automatically provisions the <strong>Special Parts Inventory Database</strong>{' '}
                      Google Sheet with all 12 Blueprint tabs (Products, Suppliers, SKU Mapping,
                      Documents, Document_Lines, Receiving, Locations, Inventory, Transactions,
                      Users_Roles, Audit_Logs, System_Config) and a Drive archive folder.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleInitializeNewWorkspace}
                    className="mt-6 w-full rounded-md bg-sky-700 px-4 py-2.5 text-xs font-semibold text-white hover:bg-sky-800"
                  >
                    Create in Google Drive &amp; Sheets
                  </button>
                </div>

                <form
                  onSubmit={handleConnectExistingSheet}
                  className="flex flex-col justify-between rounded-lg border border-slate-200 bg-white p-6"
                >
                  <div>
                    <LinkIcon className="h-6 w-6 text-slate-700" />
                    <h2 className="mt-3 font-display text-base font-semibold text-slate-900">
                      Connect Existing Google Sheet
                    </h2>
                    <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
                      Paste the URL or Spreadsheet ID of an existing Google Sheet shared with{' '}
                      <strong className="font-medium text-slate-800">{user.email}</strong>. Missing
                      schema tabs will be added safely.
                    </p>
                    <input
                      type="text"
                      value={existingSheetInput}
                      onChange={(e) => setExistingSheetInput(e.target.value)}
                      placeholder="https://docs.google.com/spreadsheets/d/..."
                      className="mt-4 w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-xs text-slate-900"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={!existingSheetInput.trim()}
                    className="mt-6 w-full rounded-md border border-slate-300 bg-slate-900 px-4 py-2.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                  >
                    Connect Existing Spreadsheet
                  </button>
                </form>
              </div>
            </div>
          )}
        </main>

        <ConfirmModal
          config={confirmConfig}
          isProcessing={isConfirmProcessing}
          onConfirm={executeConfirmedAction}
          onClose={() => setConfirmConfig(null)}
        />
      </div>
    );
  }

  const currentNavItem = NAV_ITEMS.find((n) => n.id === activeTab);

  return (
    <div className="flex min-h-screen bg-slate-50 text-slate-900">
      {/* Desktop Sidebar */}
      <aside className="hidden w-60 shrink-0 flex-col border-r border-slate-200 bg-white lg:flex">
        <div className="flex h-14 items-center border-b border-slate-200 px-5">
          <span className="font-display text-sm font-bold tracking-tight text-slate-900 whitespace-nowrap">
            Special Parts Inventory
          </span>
        </div>

        <nav className="flex-1 space-y-1 p-3">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`flex w-full items-center gap-2.5 rounded-md px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                {item.label}
              </button>
            );
          })}
        </nav>

        <div className="border-t border-slate-200 p-4 text-xs">
          <div className="truncate font-medium text-slate-900">{user.displayName || user.email}</div>
          <div className="truncate text-[11px] text-slate-500">{user.email}</div>
          <div className="mt-3 flex items-center justify-between gap-2">
            {isDemoToken(token) ? (
              <button
                type="button"
                onClick={handleResetDemoData}
                className="text-[11px] font-medium text-amber-700 hover:text-amber-900"
              >
                Reset Demo Data
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  saveConnection(user.email || 'user@local', null);
                  setConnection(null);
                  setDb(null);
                }}
                className="text-[11px] font-medium text-slate-500 hover:text-slate-800"
              >
                Switch Sheet
              </button>
            )}
            <button
              type="button"
              onClick={handleSignOut}
              className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-600 hover:text-red-700"
            >
              <LogOut className="h-3 w-3" />
              Sign out
            </button>
          </div>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-40 flex lg:hidden">
          <div
            className="fixed inset-0 bg-slate-900/40"
            onClick={() => setMobileNavOpen(false)}
          />
          <aside className="relative z-50 flex w-64 flex-col bg-white shadow-xl">
            <div className="flex h-14 items-center justify-between border-b border-slate-200 px-4">
              <span className="font-display text-sm font-bold text-slate-900">
                Special Parts Inventory
              </span>
              <button
                type="button"
                onClick={() => setMobileNavOpen(false)}
                className="p-1 text-slate-500"
                aria-label="Close navigation"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <nav className="flex-1 space-y-1 p-3">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setActiveTab(item.id);
                      setMobileNavOpen(false);
                    }}
                    className={`flex w-full items-center gap-2.5 rounded-md px-3 py-2.5 text-xs font-medium ${
                      active ? 'bg-slate-900 text-white' : 'text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    <Icon className="h-4 w-4 shrink-0" />
                    {item.label}
                  </button>
                );
              })}
            </nav>
            <div className="border-t border-slate-200 p-4 text-xs">
              <p className="truncate font-medium text-slate-900">{user.email}</p>
              <button
                type="button"
                onClick={handleSignOut}
                className="mt-2 inline-flex items-center gap-1 text-slate-600"
              >
                <LogOut className="h-3.5 w-3.5" />
                Sign out
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-20 flex h-14 items-center justify-between gap-4 border-b border-slate-200 bg-white px-4 sm:px-6">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              className="rounded-md p-1.5 text-slate-600 hover:bg-slate-100 lg:hidden"
              aria-label="Open menu"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="flex items-center gap-2 truncate text-xs">
              <span className="hidden text-slate-400 sm:inline">Sub-Warehouse</span>
              <span className="hidden text-slate-300 sm:inline">/</span>
              <h1 className="truncate font-display text-sm font-semibold text-slate-900">
                {currentNavItem?.label}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            {isDemoToken(token) ? (
              <>
                <span className="inline-flex items-center gap-1.5 rounded-md border border-amber-300 bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-900 whitespace-nowrap shrink-0">
                  <Database className="h-3.5 w-3.5 text-amber-700" />
                  Local Demo Mode
                </span>
                <button
                  type="button"
                  onClick={handleResetDemoData}
                  className="hidden items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 sm:inline-flex whitespace-nowrap shrink-0"
                >
                  Reset Data
                </button>
              </>
            ) : (
              <a
                href={connection.spreadsheetUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="hidden items-center gap-1.5 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 sm:inline-flex whitespace-nowrap shrink-0"
              >
                <Database className="h-3.5 w-3.5 text-emerald-700" />
                Open Sheet
                <ExternalLink className="h-3 w-3 text-slate-400" />
              </a>
            )}
            <button
              type="button"
              onClick={() => syncDatabase(token, connection)}
              disabled={isSyncing}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
              {isSyncing ? 'Syncing' : 'Sync'}
            </button>
          </div>
        </header>

        <main className="mx-auto w-full max-w-[1440px] flex-1 p-4 sm:p-6">
          {toast && (
            <div
              className={`mb-4 flex items-center justify-between rounded-md border px-4 py-2.5 text-xs font-medium ${
                toast.tone === 'error'
                  ? 'border-red-200 bg-red-50 text-red-800'
                  : toast.tone === 'success'
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                  : 'border-sky-200 bg-sky-50 text-sky-800'
              }`}
            >
              <span>{toast.message}</span>
              <button
                type="button"
                onClick={() => setToast(null)}
                className="ml-4 opacity-70 hover:opacity-100"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {syncError && (
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-md border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800">
              <span>Google Sheets Sync Error: {syncError}</span>
              <button
                type="button"
                onClick={() => syncDatabase(token, connection)}
                className="rounded border border-red-300 bg-white px-2.5 py-1 font-medium text-red-700 hover:bg-red-50"
              >
                Retry Sync
              </button>
            </div>
          )}

          {!db ? (
            <div className="space-y-4">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                {[1, 2, 3, 4].map((n) => (
                  <div
                    key={n}
                    className="h-24 animate-pulse rounded-lg border border-slate-200 bg-white p-4"
                  />
                ))}
              </div>
              <div className="h-64 animate-pulse rounded-lg border border-slate-200 bg-white" />
            </div>
          ) : (
            <Suspense
              fallback={
                <div className="flex min-h-[240px] items-center justify-center rounded-lg border border-slate-200 bg-white text-xs text-slate-500">
                  <Loader2 className="mr-2 h-4 w-4 animate-spin text-sky-700" />
                  Loading module...
                </div>
              }
            >
              {activeTab === 'dashboard' && (
                <DashboardView
                  db={db}
                  connection={connection}
                  onNavigate={(tab) => setActiveTab(tab)}
                />
              )}
              {activeTab === 'receiving' && (
                <DocumentReceivingView
                  db={db}
                  token={token}
                  connection={connection}
                  userEmail={user.email || 'staff@local'}
                  onRefresh={() => syncDatabase(token, connection)}
                  onRequestConfirm={requestConfirm}
                  onNotify={notify}
                />
              )}
              {activeTab === 'inventory' && (
                <InventorySearchView
                  db={db}
                  onQuickMove={(sku, locationId) => {
                    setMovementPrefill({ sku, locationId });
                    setActiveTab('movements');
                  }}
                />
              )}
              {activeTab === 'movements' && (
                <StockMovementView
                  db={db}
                  token={token}
                  connection={connection}
                  userEmail={user.email || 'staff@local'}
                  prefill={movementPrefill}
                  onRefresh={() => syncDatabase(token, connection)}
                  onRequestConfirm={requestConfirm}
                  onNotify={notify}
                />
              )}
              {activeTab === 'master' && (
                <MasterDataView
                  db={db}
                  token={token}
                  connection={connection}
                  userEmail={user.email || 'staff@local'}
                  onRefresh={() => syncDatabase(token, connection)}
                  onRequestConfirm={requestConfirm}
                  onNotify={notify}
                />
              )}
              {activeTab === 'reports' && (
                <ReportsAuditView
                  db={db}
                  token={token}
                  connection={connection}
                  userEmail={user.email || 'staff@local'}
                  onRefresh={() => syncDatabase(token, connection)}
                  onRequestConfirm={requestConfirm}
                  onNotify={notify}
                />
              )}
            </Suspense>
          )}
        </main>
      </div>

      <ConfirmModal
        config={confirmConfig}
        isProcessing={isConfirmProcessing}
        onConfirm={executeConfirmedAction}
        onClose={() => setConfirmConfig(null)}
      />
    </div>
  );
}
