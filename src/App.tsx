import React, { useEffect, useState } from 'react';
import {
  LayoutDashboard,
  Upload,
  GitCompareArrows,
  CalendarRange,
  ClipboardCheck,
  Clock,
  FileBarChart2,
  History,
  Users,
  Settings,
  FileSpreadsheet,
  LogOut,
  Menu,
  X,
} from 'lucide-react';
import { apiRequest, setAuthToken } from './lib/api.ts';
import type { UserAccount } from './types/production.ts';
import { AuthGate } from './components/AuthGate.tsx';
import { DashboardView } from './components/DashboardView.tsx';
import { UploadExcelView } from './components/UploadExcelView.tsx';
import { DataMappingView } from './components/DataMappingView.tsx';
import {
  DailyProductionView,
  PlanningView,
  ShiftManagementView,
} from './components/PlanningAndDailyViews.tsx';
import {
  ReportsView,
  SettingsView,
  UploadHistoryView,
  UserManagementView,
} from './components/ReportsHistoryAdminViews.tsx';

type NavKey =
  | 'dashboard'
  | 'upload'
  | 'mapping'
  | 'planning'
  | 'daily'
  | 'shifts'
  | 'reports'
  | 'history'
  | 'users'
  | 'settings';

const NAV_ITEMS: { key: NavKey; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { key: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { key: 'upload', label: 'Upload Excel', icon: Upload },
  { key: 'mapping', label: 'Data Mapping', icon: GitCompareArrows },
  { key: 'planning', label: 'Production Planning', icon: CalendarRange },
  { key: 'daily', label: 'Daily Production', icon: ClipboardCheck },
  { key: 'shifts', label: 'Shift Management', icon: Clock },
  { key: 'reports', label: 'Reports', icon: FileBarChart2 },
  { key: 'history', label: 'Upload History', icon: History },
  { key: 'users', label: 'User Management', icon: Users },
  { key: 'settings', label: 'Settings', icon: Settings },
];

export default function App() {
  const [bootStatus, setBootStatus] = useState<{
    loading: boolean;
    needsInitialAdminClaim: boolean;
    passcodeModeEnabled: boolean;
  }>({
    loading: true,
    needsInitialAdminClaim: false,
    passcodeModeEnabled: false,
  });

  const [user, setUser] = useState<UserAccount | null>(null);
  const [activeTab, setActiveTab] = useState<NavKey>('dashboard');
  const [activeJobId, setActiveJobId] = useState<string | null>(null);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const refreshBootStatus = async () => {
    try {
      const res = await apiRequest<{
        needsInitialAdminClaim: boolean;
        passcodeModeEnabled: boolean;
      }>('/api/auth/bootstrap-status');
      setBootStatus({
        loading: false,
        needsInitialAdminClaim: res.needsInitialAdminClaim,
        passcodeModeEnabled: res.passcodeModeEnabled,
      });
    } catch {
      setBootStatus({
        loading: false,
        needsInitialAdminClaim: false,
        passcodeModeEnabled: false,
      });
    }
  };

  useEffect(() => {
    refreshBootStatus();
  }, []);

  const handleSignOut = () => {
    setAuthToken(null);
    setUser(null);
    refreshBootStatus();
  };

  if (bootStatus.loading) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center text-sm text-slate-600">
        Loading workspace...
      </div>
    );
  }

  if (!user) {
    return (
      <AuthGate
        needsInitialAdminClaim={bootStatus.needsInitialAdminClaim}
        passcodeModeEnabled={bootStatus.passcodeModeEnabled}
        onAuthenticated={(authenticatedUser) => {
          setUser(authenticatedUser);
        }}
      />
    );
  }

  const activeNavLabel = NAV_ITEMS.find((n) => n.key === activeTab)?.label || 'Dashboard';

  return (
    <div className="min-h-screen bg-slate-50 flex">
      {/* Mobile Sidebar Backdrop */}
      {mobileNavOpen && (
        <div
          className="fixed inset-0 z-30 bg-slate-900/40 lg:hidden"
          onClick={() => setMobileNavOpen(false)}
        />
      )}

      {/* Left Sidebar (256px) */}
      <aside
        className={`fixed inset-y-0 left-0 z-40 w-64 bg-white border-r border-slate-200 flex flex-col transition-transform duration-200 lg:static lg:translate-x-0 ${
          mobileNavOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="h-14 px-5 border-b border-slate-200 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-7 h-7 rounded bg-blue-700 text-white flex items-center justify-center shrink-0">
              <FileSpreadsheet className="w-4 h-4" />
            </div>
            <span className="font-display font-bold text-sm text-slate-900 truncate">
              Production Manager
            </span>
          </div>
          <button
            type="button"
            onClick={() => setMobileNavOpen(false)}
            className="lg:hidden text-slate-500 hover:text-slate-900"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <nav className="flex-1 p-3 space-y-1 overflow-y-auto">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => {
                  setActiveTab(item.key);
                  setMobileNavOpen(false);
                }}
                className={`w-full flex items-center gap-3 px-3 py-2 rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-blue-50 text-blue-700'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-blue-700' : 'text-slate-400'}`} />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-200 text-xs text-slate-600 space-y-2">
          <div className="truncate font-medium text-slate-900">{user.name}</div>
          <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500">
            <span className="truncate">{user.role}</span>
            <button
              type="button"
              onClick={handleSignOut}
              className="inline-flex items-center gap-1 text-slate-600 hover:text-slate-900 font-medium whitespace-nowrap"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Sign Out</span>
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content Shell */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Bar Contract: Breadcrumb Left — Primary Action Right */}
        <header className="h-14 bg-white border-b border-slate-200 px-4 lg:px-8 flex items-center justify-between gap-6 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              className="lg:hidden p-1.5 text-slate-600 hover:text-slate-900"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="text-slate-400 whitespace-nowrap hidden sm:inline">
                Smart Excel Production Manager
              </span>
              <span className="text-slate-300 hidden sm:inline">/</span>
              <h1 className="font-display font-semibold text-slate-900 truncate">
                {activeNavLabel}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-4 shrink-0">
            <span className="hidden md:inline text-xs text-slate-500 whitespace-nowrap">
              {user.email} · {user.role}
            </span>
            {activeTab !== 'upload' && (
              <button
                type="button"
                onClick={() => setActiveTab('upload')}
                className="px-3.5 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                Upload Excel
              </button>
            )}
          </div>
        </header>

        <main className="flex-1 p-4 lg:p-8 max-w-[1440px] w-full mx-auto">
          {activeTab === 'dashboard' && (
            <DashboardView
              userRole={user.role}
              onNavigate={(tab) => setActiveTab(tab as NavKey)}
            />
          )}
          {activeTab === 'upload' && (
            <UploadExcelView
              userRole={user.role}
              onJobCreated={(jobId) => {
                setActiveJobId(jobId);
                setActiveTab('mapping');
              }}
            />
          )}
          {activeTab === 'mapping' && (
            <DataMappingView
              userRole={user.role}
              activeJobId={activeJobId}
              onSelectJob={(id) => setActiveJobId(id)}
              onNavigate={(tab) => setActiveTab(tab as NavKey)}
            />
          )}
          {activeTab === 'planning' && <PlanningView userRole={user.role} />}
          {activeTab === 'daily' && <DailyProductionView userRole={user.role} />}
          {activeTab === 'shifts' && <ShiftManagementView userRole={user.role} />}
          {activeTab === 'reports' && <ReportsView />}
          {activeTab === 'history' && (
            <UploadHistoryView
              onOpenJob={(jobId) => {
                setActiveJobId(jobId);
                setActiveTab('mapping');
              }}
            />
          )}
          {activeTab === 'users' && <UserManagementView userRole={user.role} />}
          {activeTab === 'settings' && <SettingsView userRole={user.role} />}
        </main>
      </div>
    </div>
  );
}
