import React, { useEffect, useState } from 'react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  AreaChart,
  Area,
  LineChart,
  Line,
} from 'recharts';
import { Calendar, Filter, Upload, PlusCircle } from 'lucide-react';
import { apiRequest } from '../lib/api.ts';
import type { MachineAsset, ProductionLine, ShiftDefinition, UserRole } from '../types/production.ts';
import type { DashboardAnalytics } from '../server/planningEngine.ts';

interface DashboardResponse {
  analytics: DashboardAnalytics;
  lines: ProductionLine[];
  machines: MachineAsset[];
  shifts: ShiftDefinition[];
  recentJobs: {
    id: string;
    title: string;
    status: string;
    createdAt: string;
  }[];
}

interface DashboardViewProps {
  userRole: UserRole;
  onNavigate: (tab: string) => void;
}

export const DashboardView: React.FC<DashboardViewProps> = ({ userRole, onNavigate }) => {
  const defaultMonth = new Date().toISOString().slice(0, 7);
  const [month, setMonth] = useState(defaultMonth);
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [lineId, setLineId] = useState('ALL');
  const [machineId, setMachineId] = useState('ALL');
  const [shiftCode, setShiftCode] = useState('ALL');

  const [data, setData] = useState<DashboardResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [seeding, setSeeding] = useState(false);

  const loadDashboard = async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ month, lineId, machineId, shiftCode });
      if (dateFrom) params.set('dateFrom', dateFrom);
      if (dateTo) params.set('dateTo', dateTo);
      const res = await apiRequest<DashboardResponse>(`/api/dashboard?${params.toString()}`);
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load dashboard analytics.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadDashboard();
  }, [month, dateFrom, dateTo, lineId, machineId, shiftCode]);

  const handleSeedSample = async () => {
    setSeeding(true);
    try {
      await apiRequest('/api/dashboard/seed-sample', { method: 'POST' });
      await loadDashboard();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to initialize sample data.');
    } finally {
      setSeeding(false);
    }
  };

  const analytics = data?.analytics;
  const filteredMachines = (data?.machines || []).filter(
    (m) => lineId === 'ALL' || m.lineId === lineId
  );

  const canManage = userRole === 'Admin' || userRole === 'Production Manager';

  return (
    <div className="space-y-6">
      {/* Filter Bar */}
      <div className="bg-white border border-slate-200 rounded-xl p-4">
        <div className="flex flex-wrap items-end gap-3">
          <div className="flex items-center gap-2 text-xs font-medium text-slate-600 mr-2 pb-2">
            <Filter className="w-4 h-4 text-slate-500" />
            <span>Production Filters</span>
          </div>

          <div>
            <label className="block text-xs text-slate-500 mb-1">Month</label>
            <div className="relative">
              <input
                type="month"
                value={month}
                onChange={(e) => setMonth(e.target.value)}
                className="px-3 py-1.5 text-sm border border-slate-300 rounded-lg bg-white text-slate-900 tabular-nums"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs text-slate-500 mb-1">From Date</label>
            <input
              type="date"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
              className="px-3 py-1.5 text-sm border border-slate-300 rounded-lg bg-white text-slate-900 tabular-nums"
            />
          </div>

          <div>
            <label className="block text-xs text-slate-500 mb-1">To Date</label>
            <input
              type="date"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
              className="px-3 py-1.5 text-sm border border-slate-300 rounded-lg bg-white text-slate-900 tabular-nums"
            />
          </div>

          <div>
            <label className="block text-xs text-slate-500 mb-1">Production Line</label>
            <select
              value={lineId}
              onChange={(e) => {
                setLineId(e.target.value);
                setMachineId('ALL');
              }}
              className="px-3 py-1.5 text-sm border border-slate-300 rounded-lg bg-white text-slate-900"
            >
              <option value="ALL">All Lines</option>
              {(data?.lines || []).map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs text-slate-500 mb-1">Machine</label>
            <select
              value={machineId}
              onChange={(e) => setMachineId(e.target.value)}
              className="px-3 py-1.5 text-sm border border-slate-300 rounded-lg bg-white text-slate-900"
            >
              <option value="ALL">All Machines</option>
              {filteredMachines.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.code} · {m.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs text-slate-500 mb-1">Shift</label>
            <select
              value={shiftCode}
              onChange={(e) => setShiftCode(e.target.value)}
              className="px-3 py-1.5 text-sm border border-slate-300 rounded-lg bg-white text-slate-900"
            >
              <option value="ALL">All Shifts (24h)</option>
              <option value="Shift A">Shift A (06:00–14:00)</option>
              <option value="Shift B">Shift B (14:00–22:00)</option>
              <option value="Shift C">Shift C (22:00–06:00)</option>
            </select>
          </div>

          {(dateFrom || dateTo || lineId !== 'ALL' || machineId !== 'ALL' || shiftCode !== 'ALL') && (
            <button
              type="button"
              onClick={() => {
                setDateFrom('');
                setDateTo('');
                setLineId('ALL');
                setMachineId('ALL');
                setShiftCode('ALL');
              }}
              className="px-3 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 border border-slate-300 rounded-lg bg-slate-50 whitespace-nowrap"
            >
              Reset Filters
            </button>
          )}
        </div>
      </div>

      {error && (
        <div className="p-4 rounded-xl bg-red-50 border border-red-200 text-sm text-red-700">
          {error}
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs font-medium text-slate-500">Total Monthly Plan</div>
          <div className="mt-2 text-2xl font-bold text-slate-900 font-mono tabular-nums">
            {loading ? '—' : (analytics?.totalMonthlyPlan ?? 0).toLocaleString()}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            Target units · {month}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs font-medium text-slate-500">Total Actual Production</div>
          <div className="mt-2 text-2xl font-bold text-slate-900 font-mono tabular-nums">
            {loading ? '—' : (analytics?.totalActualProduction ?? 0).toLocaleString()}
          </div>
          <div className="mt-1 text-xs text-slate-500 tabular-nums">
            Rejects: {(analytics?.totalRejectQty ?? 0).toLocaleString()} · Downtime: {analytics?.totalDowntimeMinutes ?? 0}m
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs font-medium text-slate-500">Pending Production</div>
          <div className="mt-2 text-2xl font-bold text-slate-900 font-mono tabular-nums">
            {loading ? '—' : (analytics?.pendingProduction ?? 0).toLocaleString()}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            Remaining balance to target
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs font-medium text-slate-500">Achievement Percentage</div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-bold text-blue-700 font-mono tabular-nums">
              {loading ? '—' : `${analytics?.achievementPct ?? 0}%`}
            </span>
          </div>
          <div className="mt-2 w-full bg-slate-100 rounded-full h-1.5 overflow-hidden">
            <div
              className="bg-blue-700 h-1.5 transition-all"
              style={{ width: `${Math.min(100, analytics?.achievementPct ?? 0)}%` }}
            />
          </div>
        </div>
      </div>

      {/* Empty State CTA if no monthly plan data yet */}
      {!loading && analytics && analytics.totalMonthlyPlan === 0 && analytics.totalActualProduction === 0 && (
        <div className="bg-white border border-slate-200 rounded-xl p-8 text-center">
          <Calendar className="w-10 h-10 text-slate-400 mx-auto mb-3" />
          <h3 className="text-base font-semibold text-slate-900">
            No Production Plan Data for {month}
          </h3>
          <p className="text-sm text-slate-600 max-w-lg mx-auto mt-1.5">
            Upload your Source Production Plan and Target Production Sheet Excel files to automate target mapping, or create a monthly plan directly.
          </p>
          <div className="mt-5 flex flex-wrap justify-center gap-3">
            <button
              type="button"
              onClick={() => onNavigate('upload')}
              className="inline-flex items-center gap-2 px-4 py-2 bg-blue-700 hover:bg-blue-800 text-white text-sm font-medium rounded-lg transition-colors whitespace-nowrap"
            >
              <Upload className="w-4 h-4" />
              <span>Upload Excel Workbooks</span>
            </button>
            {canManage && (
              <button
                type="button"
                disabled={seeding}
                onClick={handleSeedSample}
                className="inline-flex items-center gap-2 px-4 py-2 bg-white hover:bg-slate-50 text-slate-700 border border-slate-300 text-sm font-medium rounded-lg transition-colors whitespace-nowrap"
              >
                <PlusCircle className="w-4 h-4" />
                <span>{seeding ? 'Initializing...' : 'Load Starter Monthly Plan'}</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Charts Grid */}
      {analytics && (analytics.totalMonthlyPlan > 0 || analytics.totalActualProduction > 0) && (
        <>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Line-wise Plan vs Actual */}
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <div className="flex items-center justify-between mb-4">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">Line-wise Performance</h3>
                  <p className="text-xs text-slate-500">Monthly Plan vs Actual Output by Production Line</p>
                </div>
              </div>
              <div className="h-72">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={analytics.linePerformance} margin={{ top: 8, right: 12, left: 0, bottom: 8 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                    <XAxis dataKey="lineId" tick={{ fontSize: 12, fill: '#475569' }} />
                    <YAxis tick={{ fontSize: 12, fill: '#475569' }} />
                    <Tooltip />
                    <Legend wrapperStyle={{ fontSize: '12px' }} />
                    <Bar dataKey="planQty" name="Planned Qty" fill="#94A3B8" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="actualQty" name="Actual Qty" fill="#1D4ED8" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            {/* Machine-wise Performance */}
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <div className="flex items-center justify-between mb-4">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">Machine-wise Performance</h3>
                  <p className="text-xs text-slate-500">Plan vs Actual across active equipment assets</p>
                </div>
              </div>
              <div className="h-72">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={analytics.machinePerformance} margin={{ top: 8, right: 12, left: 0, bottom: 8 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                    <XAxis dataKey="machineId" tick={{ fontSize: 12, fill: '#475569' }} />
                    <YAxis tick={{ fontSize: 12, fill: '#475569' }} />
                    <Tooltip />
                    <Legend wrapperStyle={{ fontSize: '12px' }} />
                    <Bar dataKey="planQty" name="Planned Qty" fill="#CBD5E1" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="actualQty" name="Actual Qty" fill="#0F4C81" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            {/* Daily Production Trend (2 cols) */}
            <div className="lg:col-span-2 bg-white border border-slate-200 rounded-xl p-5">
              <div className="flex items-center justify-between mb-4">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">Daily Production Trend</h3>
                  <p className="text-xs text-slate-500">
                    Daily Plan vs Actual output ({month} · Sundays scheduled off)
                  </p>
                </div>
              </div>
              <div className="h-72">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={analytics.dailyTrend} margin={{ top: 8, right: 12, left: 0, bottom: 8 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                    <XAxis dataKey="dayLabel" tick={{ fontSize: 11, fill: '#475569' }} />
                    <YAxis tick={{ fontSize: 12, fill: '#475569' }} />
                    <Tooltip />
                    <Legend wrapperStyle={{ fontSize: '12px' }} />
                    <Area
                      type="monotone"
                      dataKey="planQty"
                      name="Daily Plan"
                      stroke="#64748B"
                      fill="#E2E8F0"
                      strokeWidth={2}
                    />
                    <Area
                      type="monotone"
                      dataKey="actualQty"
                      name="Daily Actual"
                      stroke="#1D4ED8"
                      fill="#BFDBFE"
                      strokeWidth={2}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </div>

            {/* Shift-wise Production */}
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <div className="mb-4">
                <h3 className="text-sm font-semibold text-slate-900">Shift-wise Production</h3>
                <p className="text-xs text-slate-500">8-hour rotational shifts (Shift A / B / C)</p>
              </div>
              <div className="h-72">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={analytics.shiftPerformance} margin={{ top: 8, right: 12, left: 0, bottom: 8 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                    <XAxis dataKey="shiftCode" tick={{ fontSize: 12, fill: '#475569' }} />
                    <YAxis tick={{ fontSize: 12, fill: '#475569' }} />
                    <Tooltip />
                    <Legend wrapperStyle={{ fontSize: '12px' }} />
                    <Bar dataKey="actualQty" name="Good Output" fill="#16A34A" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="rejectQty" name="Rejects" fill="#DC2626" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>

          {/* Monthly Trend + Pending Summary Table */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <div className="mb-4">
                <h3 className="text-sm font-semibold text-slate-900">Monthly Production Trend</h3>
                <p className="text-xs text-slate-500">Plan vs Actual across recorded months</p>
              </div>
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={analytics.monthlyTrend} margin={{ top: 8, right: 12, left: 0, bottom: 8 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                    <XAxis dataKey="month" tick={{ fontSize: 11, fill: '#475569' }} />
                    <YAxis tick={{ fontSize: 12, fill: '#475569' }} />
                    <Tooltip />
                    <Legend wrapperStyle={{ fontSize: '12px' }} />
                    <Line type="monotone" dataKey="planQty" name="Monthly Plan" stroke="#64748B" strokeWidth={2} />
                    <Line type="monotone" dataKey="actualQty" name="Monthly Actual" stroke="#1D4ED8" strokeWidth={2} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="lg:col-span-2 bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">Part-Wise Plan vs Actual Summary</h3>
                  <p className="text-xs text-slate-500">Pending quantity and required production days</p>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigate('planning')}
                  className="text-xs font-medium text-blue-700 hover:text-blue-800 whitespace-nowrap"
                >
                  Open Planning
                </button>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <tr>
                      <th className="py-2.5 px-4 font-semibold">Part Number</th>
                      <th className="py-2.5 px-4 font-semibold">Line</th>
                      <th className="py-2.5 px-4 font-semibold text-right">Plan</th>
                      <th className="py-2.5 px-4 font-semibold text-right">Actual</th>
                      <th className="py-2.5 px-4 font-semibold text-right">Pending</th>
                      <th className="py-2.5 px-4 font-semibold text-right">Req. Days</th>
                      <th className="py-2.5 px-4 font-semibold text-right">Ach.</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {analytics.pendingItems.map((item) => (
                      <tr key={item.id} className="hover:bg-slate-50">
                        <td className="py-2.5 px-4 font-mono font-medium text-slate-900">
                          {item.partNumber}
                        </td>
                        <td className="py-2.5 px-4 text-slate-600">{item.lineId}</td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                          {item.monthlyPlanQty.toLocaleString()}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums text-emerald-700">
                          {item.actualQty.toLocaleString()}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums text-amber-700 font-medium">
                          {item.pendingQty.toLocaleString()}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-700">
                          {item.requiredDays}d
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums font-semibold text-slate-900">
                          {item.achievementPct}%
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
};
