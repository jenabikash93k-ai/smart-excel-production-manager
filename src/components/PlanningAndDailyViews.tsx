import React, { useEffect, useState } from 'react';
import { Calendar, Plus, Trash2, Clock, CheckCircle2 } from 'lucide-react';
import { apiRequest } from '../lib/api.ts';
import type {
  DailyProductionLog,
  MachineAsset,
  MonthlyProductionPlanItem,
  PlantSettings,
  ProductionLine,
  ShiftDefinition,
  UserRole,
} from '../types/production.ts';

interface PlanningResponse {
  month: string;
  plans: MonthlyProductionPlanItem[];
  lines: ProductionLine[];
  machines: MachineAsset[];
  settings: PlantSettings;
  pendingItems: {
    id: string;
    partNumber: string;
    lineId: string;
    lineName: string;
    machineName: string;
    monthlyPlanQty: number;
    actualQty: number;
    pendingQty: number;
    dailyCapacity: number;
    requiredDays: number;
    achievementPct: number;
  }[];
}

export const PlanningView: React.FC<{ userRole: UserRole }> = ({ userRole }) => {
  const [month, setMonth] = useState(new Date().toISOString().slice(0, 7));
  const [data, setData] = useState<PlanningResponse | null>(null);
  const [expandedPlanId, setExpandedPlanId] = useState<string | null>(null);

  const [partNumber, setPartNumber] = useState('');
  const [partDescription, setPartDescription] = useState('');
  const [lineId, setLineId] = useState('LINE-01');
  const [machineId, setMachineId] = useState('M-101');
  const [monthlyPlanQty, setMonthlyPlanQty] = useState('5000');
  const [cycleTimeSec, setCycleTimeSec] = useState('24');
  const [efficiencyPct, setEfficiencyPct] = useState('88');
  const [shiftsPerDay, setShiftsPerDay] = useState('3');

  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const canManage = userRole === 'Admin' || userRole === 'Production Manager' || userRole === 'Supervisor';

  const loadPlanning = async () => {
    try {
      const res = await apiRequest<PlanningResponse>(`/api/planning?month=${month}`);
      setData(res);
      if (res.lines.length > 0 && !res.lines.some((l) => l.id === lineId)) {
        setLineId(res.lines[0].id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load planning data.');
    }
  };

  useEffect(() => {
    loadPlanning();
  }, [month]);

  const handleMachineChange = (mId: string) => {
    setMachineId(mId);
    const m = data?.machines.find((x) => x.id === mId);
    if (m) {
      setCycleTimeSec(String(m.cycleTimeSec));
      setEfficiencyPct(String(m.efficiencyPct));
      setShiftsPerDay(String(m.shiftsPerDay));
    }
  };

  const handleCreatePlan = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSaving(true);
    try {
      await apiRequest('/api/planning', {
        method: 'POST',
        body: JSON.stringify({
          month,
          partNumber,
          partDescription,
          lineId,
          machineId,
          monthlyPlanQty: Number(monthlyPlanQty),
          cycleTimeSec: Number(cycleTimeSec),
          efficiencyPct: Number(efficiencyPct),
          shiftsPerDay: Number(shiftsPerDay),
        }),
      });
      setPartNumber('');
      setPartDescription('');
      await loadPlanning();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create monthly plan.');
    } finally {
      setSaving(false);
    }
  };

  const handleDeletePlan = async (planId: string) => {
    try {
      await apiRequest(`/api/planning/${planId}`, { method: 'DELETE' });
      await loadPlanning();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Delete failed.');
    }
  };

  const lineMachines = (data?.machines || []).filter((m) => m.lineId === lineId);

  return (
    <div className="space-y-6">
      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold text-slate-900">
            Monthly & Daily Capacity Production Planning
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Automatic daily allocation across working days ·{' '}
            {data?.settings.sundayOff ? 'Sunday Weekly Off Enforced' : '7-Day Schedule'} ·{' '}
            {data?.settings.shiftHours || 8}-Hour Rotational Shifts
          </p>
        </div>
        <div className="flex items-center gap-3">
          <label className="text-xs font-medium text-slate-600">Planning Month</label>
          <input
            type="month"
            value={month}
            onChange={(e) => setMonth(e.target.value)}
            className="px-3 py-1.5 text-sm border border-slate-300 rounded-lg font-mono"
          />
        </div>
      </div>

      {error && (
        <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700">{error}</div>
      )}

      {canManage && (
        <form onSubmit={handleCreatePlan} className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="text-sm font-semibold text-slate-900">Add Part Production Plan</div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div>
              <label className="block text-xs text-slate-600 mb-1">Part Number</label>
              <input
                type="text"
                required
                value={partNumber}
                onChange={(e) => setPartNumber(e.target.value)}
                placeholder="e.g. HF-1024-A"
                className="w-full px-3 py-1.5 text-sm font-mono border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-600 mb-1">Description</label>
              <input
                type="text"
                value={partDescription}
                onChange={(e) => setPartDescription(e.target.value)}
                placeholder="Stator Housing Bracket"
                className="w-full px-3 py-1.5 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-600 mb-1">Production Line</label>
              <select
                value={lineId}
                onChange={(e) => {
                  setLineId(e.target.value);
                  const firstM = data?.machines.find((m) => m.lineId === e.target.value);
                  if (firstM) handleMachineChange(firstM.id);
                }}
                className="w-full px-3 py-1.5 text-sm border border-slate-300 rounded-lg bg-white"
              >
                {(data?.lines || []).map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs text-slate-600 mb-1">Machine</label>
              <select
                value={machineId}
                onChange={(e) => handleMachineChange(e.target.value)}
                className="w-full px-3 py-1.5 text-sm border border-slate-300 rounded-lg bg-white"
              >
                {lineMachines.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.code} · {m.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs text-slate-600 mb-1">Monthly Plan Qty</label>
              <input
                type="number"
                min={1}
                required
                value={monthlyPlanQty}
                onChange={(e) => setMonthlyPlanQty(e.target.value)}
                className="w-full px-3 py-1.5 text-sm font-mono border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-600 mb-1">Cycle Time (sec/unit)</label>
              <input
                type="number"
                min={1}
                required
                value={cycleTimeSec}
                onChange={(e) => setCycleTimeSec(e.target.value)}
                className="w-full px-3 py-1.5 text-sm font-mono border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-600 mb-1">Machine Efficiency (%)</label>
              <input
                type="number"
                min={1}
                max={100}
                required
                value={efficiencyPct}
                onChange={(e) => setEfficiencyPct(e.target.value)}
                className="w-full px-3 py-1.5 text-sm font-mono border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-600 mb-1">Rotational Shifts / Day</label>
              <select
                value={shiftsPerDay}
                onChange={(e) => setShiftsPerDay(e.target.value)}
                className="w-full px-3 py-1.5 text-sm border border-slate-300 rounded-lg bg-white"
              >
                <option value="1">1 Shift (8h)</option>
                <option value="2">2 Shifts (16h)</option>
                <option value="3">3 Shifts (24h)</option>
              </select>
            </div>
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 px-4 py-2 bg-blue-700 hover:bg-blue-800 text-white text-xs font-medium rounded-lg"
            >
              <Plus className="w-4 h-4" />
              <span>{saving ? 'Allocating...' : 'Allocate Monthly Plan'}</span>
            </button>
          </div>
        </form>
      )}

      {/* Plans Table with Expandable Daily Calendar */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-900">
            Allocated Monthly Plans ({data?.plans.length || 0})
          </h3>
          <span className="text-xs text-slate-500">Click any row to inspect daily allocation schedule</span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th className="py-2.5 px-4 font-semibold">Part Number</th>
                <th className="py-2.5 px-4 font-semibold">Line / Machine</th>
                <th className="py-2.5 px-4 font-semibold text-right">Cycle / Eff.</th>
                <th className="py-2.5 px-4 font-semibold text-right">Daily Cap</th>
                <th className="py-2.5 px-4 font-semibold text-right">Monthly Plan</th>
                <th className="py-2.5 px-4 font-semibold text-right">Actual</th>
                <th className="py-2.5 px-4 font-semibold text-right">Pending</th>
                <th className="py-2.5 px-4 font-semibold text-right">Req. Days</th>
                <th className="py-2.5 px-4 font-semibold text-right">Schedule</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {(data?.plans || []).map((plan) => {
                const pendingMeta = data?.pendingItems.find((i) => i.id === plan.id);
                const isExpanded = expandedPlanId === plan.id;
                return (
                  <React.Fragment key={plan.id}>
                    <tr className="hover:bg-slate-50">
                      <td className="py-2.5 px-4">
                        <div className="font-mono font-semibold text-slate-900">{plan.partNumber}</div>
                        <div className="text-[11px] text-slate-500">{plan.partDescription}</div>
                      </td>
                      <td className="py-2.5 px-4">
                        <div className="font-medium text-slate-800">{plan.lineId}</div>
                        <div className="text-[11px] text-slate-500">
                          {plan.machineId} · {plan.shiftsPerDay}x8h shifts
                        </div>
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-600">
                        {plan.cycleTimeSec}s · {plan.efficiencyPct}%
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-900">
                        {plan.dailyCapacity.toLocaleString()}/d
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums font-semibold text-slate-900">
                        {plan.monthlyPlanQty.toLocaleString()}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-emerald-700">
                        {(pendingMeta?.actualQty ?? 0).toLocaleString()}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-amber-700 font-medium">
                        {(pendingMeta?.pendingQty ?? plan.monthlyPlanQty).toLocaleString()}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                        {pendingMeta?.requiredDays ?? Math.ceil(plan.monthlyPlanQty / plan.dailyCapacity)}d
                      </td>
                      <td className="py-2.5 px-4 text-right whitespace-nowrap space-x-2">
                        <button
                          type="button"
                          onClick={() => setExpandedPlanId(isExpanded ? null : plan.id)}
                          className="text-blue-700 hover:text-blue-800 font-medium"
                        >
                          {isExpanded ? 'Hide Days' : 'Daily Grid'}
                        </button>
                        {canManage && (
                          <button
                            type="button"
                            onClick={() => handleDeletePlan(plan.id)}
                            className="text-slate-400 hover:text-red-600 inline-flex align-middle"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </td>
                    </tr>
                    {isExpanded && (
                      <tr className="bg-slate-50">
                        <td colSpan={9} className="p-4">
                          <div className="text-xs font-semibold text-slate-700 mb-2 flex items-center gap-1.5">
                            <Calendar className="w-3.5 h-3.5 text-blue-700" />
                            <span>Daily Target Allocation ({plan.month})</span>
                          </div>
                          <div className="grid grid-cols-7 gap-2">
                            {plan.dailyAllocations.map((a) => (
                              <div
                                key={a.date}
                                className={`p-2 rounded border text-center ${
                                  a.isSunday || a.isHoliday
                                    ? 'bg-slate-100 border-slate-200 text-slate-400'
                                    : 'bg-white border-slate-200 text-slate-900'
                                }`}
                              >
                                <div className="text-[10px] font-mono">
                                  {a.date.slice(5)} {a.isSunday ? '(SUN)' : ''}
                                </div>
                                <div className="text-xs font-mono font-semibold tabular-nums mt-0.5">
                                  {a.isSunday || a.isHoliday ? 'OFF' : a.plannedQty.toLocaleString()}
                                </div>
                              </div>
                            ))}
                          </div>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })}
              {(!data || data.plans.length === 0) && (
                <tr>
                  <td colSpan={9} className="py-8 text-center text-slate-500">
                    No monthly plans configured for {month}. Add a plan above or sync from Data Mapping.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};

export const DailyProductionView: React.FC<{ userRole: UserRole }> = ({ userRole }) => {
  const [month, setMonth] = useState(new Date().toISOString().slice(0, 7));
  const [logs, setLogs] = useState<DailyProductionLog[]>([]);
  const [lines, setLines] = useState<ProductionLine[]>([]);
  const [machines, setMachines] = useState<MachineAsset[]>([]);
  const [plans, setPlans] = useState<MonthlyProductionPlanItem[]>([]);

  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [lineId, setLineId] = useState('LINE-01');
  const [machineId, setMachineId] = useState('M-101');
  const [shiftCode, setShiftCode] = useState<'Shift A' | 'Shift B' | 'Shift C'>('Shift A');
  const [partNumber, setPartNumber] = useState('');
  const [plannedQty, setPlannedQty] = useState('250');
  const [actualQty, setActualQty] = useState('240');
  const [rejectQty, setRejectQty] = useState('2');
  const [downtimeMinutes, setDowntimeMinutes] = useState('10');
  const [operatorName, setOperatorName] = useState('');
  const [remarks, setRemarks] = useState('');

  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const canLog = userRole !== 'Viewer';

  const loadData = async () => {
    try {
      const res = await apiRequest<{
        logs: DailyProductionLog[];
        lines: ProductionLine[];
        machines: MachineAsset[];
        plans: MonthlyProductionPlanItem[];
      }>(`/api/daily-production?month=${month}`);
      setLogs(res.logs);
      setLines(res.lines);
      setMachines(res.machines);
      setPlans(res.plans);
      if (res.plans.length > 0 && !partNumber) {
        setPartNumber(res.plans[0].partNumber);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load daily production.');
    }
  };

  useEffect(() => {
    loadData();
  }, [month]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSaving(true);
    try {
      await apiRequest('/api/daily-production', {
        method: 'POST',
        body: JSON.stringify({
          date,
          lineId,
          machineId,
          shiftCode,
          partNumber,
          plannedQty: Number(plannedQty),
          actualQty: Number(actualQty),
          rejectQty: Number(rejectQty),
          downtimeMinutes: Number(downtimeMinutes),
          operatorName,
          remarks,
        }),
      });
      setRemarks('');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to log daily entry.');
    } finally {
      setSaving(false);
    }
  };

  const lineMachines = machines.filter((m) => m.lineId === lineId);

  return (
    <div className="space-y-6">
      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold text-slate-900">Daily Production Entry & Ledger</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Track shift-wise actual output, rejects, and machine downtime against daily planned targets.
          </p>
        </div>
        <input
          type="month"
          value={month}
          onChange={(e) => setMonth(e.target.value)}
          className="px-3 py-1.5 text-sm font-mono border border-slate-300 rounded-lg"
        />
      </div>

      {error && (
        <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700">{error}</div>
      )}

      {canLog && (
        <form onSubmit={handleSubmit} className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="text-sm font-semibold text-slate-900">Record Shift Output</div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
            <div>
              <label className="block text-xs text-slate-600 mb-1">Production Date</label>
              <input
                type="date"
                required
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="w-full px-3 py-1.5 text-sm font-mono border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-600 mb-1">Shift</label>
              <select
                value={shiftCode}
                onChange={(e) => setShiftCode(e.target.value as 'Shift A' | 'Shift B' | 'Shift C')}
                className="w-full px-3 py-1.5 text-sm border border-slate-300 rounded-lg bg-white"
              >
                <option value="Shift A">Shift A (06:00–14:00)</option>
                <option value="Shift B">Shift B (14:00–22:00)</option>
                <option value="Shift C">Shift C (22:00–06:00)</option>
              </select>
            </div>
            <div>
              <label className="block text-xs text-slate-600 mb-1">Line</label>
              <select
                value={lineId}
                onChange={(e) => {
                  setLineId(e.target.value);
                  const firstM = machines.find((m) => m.lineId === e.target.value);
                  if (firstM) setMachineId(firstM.id);
                }}
                className="w-full px-3 py-1.5 text-sm border border-slate-300 rounded-lg bg-white"
              >
                {lines.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs text-slate-600 mb-1">Machine</label>
              <select
                value={machineId}
                onChange={(e) => setMachineId(e.target.value)}
                className="w-full px-3 py-1.5 text-sm border border-slate-300 rounded-lg bg-white"
              >
                {lineMachines.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.code} · {m.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs text-slate-600 mb-1">Part Number</label>
              <input
                type="text"
                list="planned-parts-list"
                required
                value={partNumber}
                onChange={(e) => setPartNumber(e.target.value)}
                placeholder="HF-1024-A"
                className="w-full px-3 py-1.5 text-sm font-mono border border-slate-300 rounded-lg"
              />
              <datalist id="planned-parts-list">
                {plans.map((p) => (
                  <option key={p.id} value={p.partNumber} />
                ))}
              </datalist>
            </div>

            <div>
              <label className="block text-xs text-slate-600 mb-1">Shift Plan Qty</label>
              <input
                type="number"
                min={0}
                value={plannedQty}
                onChange={(e) => setPlannedQty(e.target.value)}
                className="w-full px-3 py-1.5 text-sm font-mono border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-600 mb-1">Actual Good Qty</label>
              <input
                type="number"
                min={0}
                required
                value={actualQty}
                onChange={(e) => setActualQty(e.target.value)}
                className="w-full px-3 py-1.5 text-sm font-mono border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-600 mb-1">Reject Qty</label>
              <input
                type="number"
                min={0}
                value={rejectQty}
                onChange={(e) => setRejectQty(e.target.value)}
                className="w-full px-3 py-1.5 text-sm font-mono border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-600 mb-1">Downtime (min)</label>
              <input
                type="number"
                min={0}
                value={downtimeMinutes}
                onChange={(e) => setDowntimeMinutes(e.target.value)}
                className="w-full px-3 py-1.5 text-sm font-mono border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-600 mb-1">Operator Name</label>
              <input
                type="text"
                value={operatorName}
                onChange={(e) => setOperatorName(e.target.value)}
                placeholder="Operator name"
                className="w-full px-3 py-1.5 text-sm border border-slate-300 rounded-lg"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <input
              type="text"
              value={remarks}
              onChange={(e) => setRemarks(e.target.value)}
              placeholder="Shift remarks / tooling notes..."
              className="flex-1 min-w-[240px] px-3 py-1.5 text-sm border border-slate-300 rounded-lg"
            />
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 px-4 py-2 bg-blue-700 hover:bg-blue-800 text-white text-xs font-medium rounded-lg whitespace-nowrap"
            >
              <CheckCircle2 className="w-4 h-4" />
              <span>{saving ? 'Logging...' : 'Log Shift Output'}</span>
            </button>
          </div>
        </form>
      )}

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 text-sm font-semibold text-slate-900">
          Logged Shift Production ({logs.length})
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th className="py-2.5 px-4">Date</th>
                <th className="py-2.5 px-4">Shift</th>
                <th className="py-2.5 px-4">Line / Machine</th>
                <th className="py-2.5 px-4">Part Number</th>
                <th className="py-2.5 px-4 text-right">Plan</th>
                <th className="py-2.5 px-4 text-right">Actual</th>
                <th className="py-2.5 px-4 text-right">Reject</th>
                <th className="py-2.5 px-4 text-right">Downtime</th>
                <th className="py-2.5 px-4">Operator & Remarks</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {logs.map((l) => (
                <tr key={l.id} className="hover:bg-slate-50">
                  <td className="py-2.5 px-4 font-mono tabular-nums">{l.date}</td>
                  <td className="py-2.5 px-4 font-medium">{l.shiftCode}</td>
                  <td className="py-2.5 px-4 text-slate-600">
                    {l.lineId} · {l.machineId}
                  </td>
                  <td className="py-2.5 px-4 font-mono font-medium text-slate-900">{l.partNumber}</td>
                  <td className="py-2.5 px-4 text-right font-mono tabular-nums">{l.plannedQty.toLocaleString()}</td>
                  <td className="py-2.5 px-4 text-right font-mono tabular-nums font-semibold text-emerald-700">
                    {l.actualQty.toLocaleString()}
                  </td>
                  <td className="py-2.5 px-4 text-right font-mono tabular-nums text-red-700">{l.rejectQty}</td>
                  <td className="py-2.5 px-4 text-right font-mono tabular-nums">{l.downtimeMinutes}m</td>
                  <td className="py-2.5 px-4 text-slate-600">
                    <span className="font-medium text-slate-800">{l.operatorName}</span>
                    {l.remarks ? ` — ${l.remarks}` : ''}
                  </td>
                </tr>
              ))}
              {logs.length === 0 && (
                <tr>
                  <td colSpan={9} className="py-8 text-center text-slate-500">
                    No daily production entries logged for {month}.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};

export const ShiftManagementView: React.FC<{ userRole: UserRole }> = ({ userRole }) => {
  const [shifts, setShifts] = useState<ShiftDefinition[]>([]);
  const [shiftPerf, setShiftPerf] = useState<
    { shiftCode: string; actualQty: number; rejectQty: number; downtimeMinutes: number }[]
  >([]);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const canEdit = userRole === 'Admin' || userRole === 'Production Manager' || userRole === 'Supervisor';

  const loadShifts = async () => {
    const month = new Date().toISOString().slice(0, 7);
    const res = await apiRequest<{
      shifts: ShiftDefinition[];
      shiftPerformance: { shiftCode: string; actualQty: number; rejectQty: number; downtimeMinutes: number }[];
    }>(`/api/shifts?month=${month}`);
    setShifts(res.shifts);
    setShiftPerf(res.shiftPerformance);
  };

  useEffect(() => {
    loadShifts();
  }, []);

  const handleSaveShift = async (sh: ShiftDefinition) => {
    setSavingId(sh.id);
    setNotice(null);
    try {
      await apiRequest(`/api/shifts/${sh.id}`, {
        method: 'PUT',
        body: JSON.stringify(sh),
      });
      setNotice(`Updated ${sh.code} configuration.`);
      await loadShifts();
    } finally {
      setSavingId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="bg-white border border-slate-200 rounded-xl p-5">
        <h2 className="text-base font-semibold text-slate-900">8-Hour Rotational Shift Management</h2>
        <p className="text-xs text-slate-500 mt-0.5">
          Configure shift windows, supervisors, operator headcount, and monitor shift output for the current month.
        </p>
      </div>

      {notice && (
        <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-800">
          {notice}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {shifts.map((sh, idx) => {
          const perf = shiftPerf.find((p) => p.shiftCode === sh.code);
          return (
            <div key={sh.id} className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Clock className="w-4 h-4 text-blue-700" />
                  <h3 className="text-sm font-semibold text-slate-900">{sh.code}</h3>
                </div>
                <span className="text-xs font-mono text-slate-500">
                  {sh.hours}h · {sh.active ? 'Active' : 'Inactive'}
                </span>
              </div>

              <div className="grid grid-cols-3 gap-2 p-3 rounded-lg bg-slate-50 border border-slate-100 text-center">
                <div>
                  <div className="text-[11px] text-slate-500">Actual</div>
                  <div className="text-sm font-bold font-mono tabular-nums text-slate-900">
                    {(perf?.actualQty ?? 0).toLocaleString()}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-500">Rejects</div>
                  <div className="text-sm font-bold font-mono tabular-nums text-red-700">
                    {(perf?.rejectQty ?? 0).toLocaleString()}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-500">Downtime</div>
                  <div className="text-sm font-bold font-mono tabular-nums text-amber-700">
                    {perf?.downtimeMinutes ?? 0}m
                  </div>
                </div>
              </div>

              <div className="space-y-2.5 text-xs">
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-slate-500 mb-1">Start Time</label>
                    <input
                      type="time"
                      disabled={!canEdit}
                      value={sh.startTime}
                      onChange={(e) => {
                        const next = [...shifts];
                        next[idx] = { ...sh, startTime: e.target.value };
                        setShifts(next);
                      }}
                      className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-500 mb-1">End Time</label>
                    <input
                      type="time"
                      disabled={!canEdit}
                      value={sh.endTime}
                      onChange={(e) => {
                        const next = [...shifts];
                        next[idx] = { ...sh, endTime: e.target.value };
                        setShifts(next);
                      }}
                      className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg font-mono"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-slate-500 mb-1">Shift Supervisor</label>
                  <input
                    type="text"
                    disabled={!canEdit}
                    value={sh.supervisorName}
                    onChange={(e) => {
                      const next = [...shifts];
                      next[idx] = { ...sh, supervisorName: e.target.value };
                      setShifts(next);
                    }}
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg"
                  />
                </div>

                <div>
                  <label className="block text-slate-500 mb-1">Assigned Operators</label>
                  <input
                    type="number"
                    min={0}
                    disabled={!canEdit}
                    value={sh.operatorCount}
                    onChange={(e) => {
                      const next = [...shifts];
                      next[idx] = { ...sh, operatorCount: Number(e.target.value) || 0 };
                      setShifts(next);
                    }}
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg font-mono"
                  />
                </div>
              </div>

              {canEdit && (
                <button
                  type="button"
                  disabled={savingId === sh.id}
                  onClick={() => handleSaveShift(sh)}
                  className="w-full py-2 px-3 bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium rounded-lg"
                >
                  {savingId === sh.id ? 'Saving...' : 'Save Shift Schedule'}
                </button>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};
