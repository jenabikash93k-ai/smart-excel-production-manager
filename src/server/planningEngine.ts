import type {
  DailyAllocation,
  DailyProductionLog,
  MachineAsset,
  MonthlyProductionPlanItem,
  PlantSettings,
  ProductionLine,
} from '../types/production.ts';
import type { DatabaseState } from './store.ts';
import { generateId } from './store.ts';

export function computeDailyCapacity(
  cycleTimeSec: number,
  efficiencyPct: number,
  shiftsPerDay: number,
  shiftHours = 8
): number {
  const safeCycle = Math.max(1, cycleTimeSec);
  const safeEff = Math.min(100, Math.max(1, efficiencyPct)) / 100;
  const safeShifts = Math.min(3, Math.max(1, shiftsPerDay));
  const unitsPerShift = ((shiftHours * 3600) / safeCycle) * safeEff;
  return Math.max(1, Math.floor(unitsPerShift * safeShifts));
}

export function getDaysInMonth(month: string): { date: string; isSunday: boolean }[] {
  const match = /^(\d{4})-(\d{2})$/.exec(month);
  if (!match) {
    throw new Error('Month must be in YYYY-MM format.');
  }
  const year = Number(match[1]);
  const monthIdx = Number(match[2]) - 1;
  const daysCount = new Date(Date.UTC(year, monthIdx + 1, 0)).getUTCDate();
  const result: { date: string; isSunday: boolean }[] = [];

  for (let day = 1; day <= daysCount; day++) {
    const dt = new Date(Date.UTC(year, monthIdx, day));
    const yyyy = dt.getUTCFullYear();
    const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
    const dd = String(dt.getUTCDate()).padStart(2, '0');
    result.push({
      date: `${yyyy}-${mm}-${dd}`,
      isSunday: dt.getUTCDay() === 0,
    });
  }
  return result;
}

export function allocateMonthlyPlanDaily(
  month: string,
  monthlyPlanQty: number,
  dailyCapacity: number,
  settings: PlantSettings
): DailyAllocation[] {
  const days = getDaysInMonth(month);
  const holidaySet = new Set(settings.holidays || []);

  const workingIndices: number[] = [];
  days.forEach((d, idx) => {
    const isHoliday = holidaySet.has(d.date);
    const off = (settings.sundayOff && d.isSunday) || isHoliday;
    if (!off) workingIndices.push(idx);
  });

  const allocations: DailyAllocation[] = days.map((d) => ({
    date: d.date,
    isSunday: d.isSunday,
    isHoliday: holidaySet.has(d.date),
    plannedQty: 0,
  }));

  if (workingIndices.length === 0 || monthlyPlanQty <= 0) {
    return allocations;
  }

  // Spread evenly across working days, capped by dailyCapacity if total fits;
  // if monthlyPlanQty > workingDays * dailyCapacity, distribute evenly so full monthly plan is visible and flagged as over-capacity.
  const maxMonthCapacity = workingIndices.length * dailyCapacity;
  const effectiveDaily =
    monthlyPlanQty <= maxMonthCapacity
      ? Math.ceil(monthlyPlanQty / workingIndices.length)
      : Math.ceil(monthlyPlanQty / workingIndices.length);

  let remaining = Math.round(monthlyPlanQty);
  for (const idx of workingIndices) {
    if (remaining <= 0) break;
    const alloc = Math.min(remaining, Math.max(1, effectiveDaily));
    allocations[idx].plannedQty = alloc;
    remaining -= alloc;
  }

  return allocations;
}

export interface DashboardFilter {
  month?: string;
  dateFrom?: string;
  dateTo?: string;
  lineId?: string;
  machineId?: string;
  shiftCode?: string;
}

export interface DashboardAnalytics {
  month: string;
  totalMonthlyPlan: number;
  totalActualProduction: number;
  pendingProduction: number;
  achievementPct: number;
  totalRejectQty: number;
  totalDowntimeMinutes: number;
  linePerformance: {
    lineId: string;
    lineName: string;
    planQty: number;
    actualQty: number;
    pendingQty: number;
    achievementPct: number;
  }[];
  machinePerformance: {
    machineId: string;
    machineName: string;
    lineId: string;
    dailyCapacity: number;
    planQty: number;
    actualQty: number;
    achievementPct: number;
  }[];
  shiftPerformance: {
    shiftCode: string;
    actualQty: number;
    rejectQty: number;
    downtimeMinutes: number;
  }[];
  dailyTrend: {
    date: string;
    dayLabel: string;
    isSunday: boolean;
    planQty: number;
    actualQty: number;
  }[];
  monthlyTrend: {
    month: string;
    planQty: number;
    actualQty: number;
    achievementPct: number;
  }[];
  pendingItems: {
    id: string;
    month: string;
    partNumber: string;
    partDescription: string;
    lineId: string;
    lineName: string;
    machineId: string;
    machineName: string;
    monthlyPlanQty: number;
    actualQty: number;
    pendingQty: number;
    dailyCapacity: number;
    requiredDays: number;
    achievementPct: number;
  }[];
}

export function buildDashboardAnalytics(
  state: DatabaseState,
  filter: DashboardFilter = {}
): DashboardAnalytics {
  const activeMonth = filter.month || new Date().toISOString().slice(0, 7);

  const plans = state.monthlyPlans.filter((p) => {
    if (p.month !== activeMonth) return false;
    if (filter.lineId && filter.lineId !== 'ALL' && p.lineId !== filter.lineId) return false;
    if (filter.machineId && filter.machineId !== 'ALL' && p.machineId !== filter.machineId) return false;
    return true;
  });

  const logs = state.dailyLogs.filter((l) => {
    if (l.month !== activeMonth) return false;
    if (filter.dateFrom && l.date < filter.dateFrom) return false;
    if (filter.dateTo && l.date > filter.dateTo) return false;
    if (filter.lineId && filter.lineId !== 'ALL' && l.lineId !== filter.lineId) return false;
    if (filter.machineId && filter.machineId !== 'ALL' && l.machineId !== filter.machineId) return false;
    if (filter.shiftCode && filter.shiftCode !== 'ALL' && l.shiftCode !== filter.shiftCode) return false;
    return true;
  });

  const shiftFactor = filter.shiftCode && filter.shiftCode !== 'ALL' ? 1 / 3 : 1;

  const totalMonthlyPlan = Math.round(
    plans.reduce((acc, p) => {
      if (filter.dateFrom || filter.dateTo) {
        const rangePlan = p.dailyAllocations
          .filter((a) => (!filter.dateFrom || a.date >= filter.dateFrom) && (!filter.dateTo || a.date <= filter.dateTo))
          .reduce((s, a) => s + a.plannedQty, 0);
        return acc + rangePlan * shiftFactor;
      }
      return acc + p.monthlyPlanQty * shiftFactor;
    }, 0)
  );

  const totalActualProduction = logs.reduce((acc, l) => acc + l.actualQty, 0);
  const pendingProduction = Math.max(0, totalMonthlyPlan - totalActualProduction);
  const achievementPct =
    totalMonthlyPlan > 0 ? Number(((totalActualProduction / totalMonthlyPlan) * 100).toFixed(1)) : 0;
  const totalRejectQty = logs.reduce((acc, l) => acc + l.rejectQty, 0);
  const totalDowntimeMinutes = logs.reduce((acc, l) => acc + l.downtimeMinutes, 0);

  // Line-wise performance
  const lineMap = new Map<string, ProductionLine>();
  state.lines.forEach((l) => lineMap.set(l.id, l));
  const linePerformance = state.lines
    .filter((line) => !filter.lineId || filter.lineId === 'ALL' || line.id === filter.lineId)
    .map((line) => {
      const linePlan = Math.round(
        plans
          .filter((p) => p.lineId === line.id)
          .reduce((s, p) => s + p.monthlyPlanQty * shiftFactor, 0)
      );
      const lineActual = logs
        .filter((l) => l.lineId === line.id)
        .reduce((s, l) => s + l.actualQty, 0);
      const pending = Math.max(0, linePlan - lineActual);
      const ach = linePlan > 0 ? Number(((lineActual / linePlan) * 100).toFixed(1)) : 0;
      return {
        lineId: line.id,
        lineName: line.name,
        planQty: linePlan,
        actualQty: lineActual,
        pendingQty: pending,
        achievementPct: ach,
      };
    });

  // Machine-wise performance
  const machineMap = new Map<string, MachineAsset>();
  state.machines.forEach((m) => machineMap.set(m.id, m));
  const machinePerformance = state.machines
    .filter((m) => (!filter.lineId || filter.lineId === 'ALL' || m.lineId === filter.lineId))
    .filter((m) => (!filter.machineId || filter.machineId === 'ALL' || m.id === filter.machineId))
    .map((m) => {
      const mPlan = Math.round(
        plans
          .filter((p) => p.machineId === m.id)
          .reduce((s, p) => s + p.monthlyPlanQty * shiftFactor, 0)
      );
      const mActual = logs
        .filter((l) => l.machineId === m.id)
        .reduce((s, l) => s + l.actualQty, 0);
      const cap = computeDailyCapacity(m.cycleTimeSec, m.efficiencyPct, m.shiftsPerDay, state.settings.shiftHours);
      const ach = mPlan > 0 ? Number(((mActual / mPlan) * 100).toFixed(1)) : 0;
      return {
        machineId: m.id,
        machineName: m.name,
        lineId: m.lineId,
        dailyCapacity: cap,
        planQty: mPlan,
        actualQty: mActual,
        achievementPct: ach,
      };
    });

  // Shift-wise production
  const shiftCodes: ('Shift A' | 'Shift B' | 'Shift C')[] = ['Shift A', 'Shift B', 'Shift C'];
  const shiftPerformance = shiftCodes.map((sc) => {
    const shiftLogs = logs.filter((l) => l.shiftCode === sc);
    return {
      shiftCode: sc,
      actualQty: shiftLogs.reduce((s, l) => s + l.actualQty, 0),
      rejectQty: shiftLogs.reduce((s, l) => s + l.rejectQty, 0),
      downtimeMinutes: shiftLogs.reduce((s, l) => s + l.downtimeMinutes, 0),
    };
  });

  // Daily trend across the month
  const monthDays = getDaysInMonth(activeMonth);
  const dailyTrend = monthDays
    .filter((d) => (!filter.dateFrom || d.date >= filter.dateFrom) && (!filter.dateTo || d.date <= filter.dateTo))
    .map((d) => {
      const dayPlan = Math.round(
        plans.reduce((s, p) => {
          const alloc = p.dailyAllocations.find((a) => a.date === d.date);
          return s + (alloc ? alloc.plannedQty * shiftFactor : 0);
        }, 0)
      );
      const dayActual = logs
        .filter((l) => l.date === d.date)
        .reduce((s, l) => s + l.actualQty, 0);
      return {
        date: d.date,
        dayLabel: d.date.slice(8, 10),
        isSunday: d.isSunday,
        planQty: dayPlan,
        actualQty: dayActual,
      };
    });

  // Monthly trend (last 6 months + active month)
  const monthSet = new Set<string>([activeMonth]);
  state.monthlyPlans.forEach((p) => monthSet.add(p.month));
  state.dailyLogs.forEach((l) => monthSet.add(l.month));
  const sortedMonths = Array.from(monthSet).sort();
  const monthlyTrend = sortedMonths.map((m) => {
    const mPlan = state.monthlyPlans
      .filter((p) => p.month === m && (!filter.lineId || filter.lineId === 'ALL' || p.lineId === filter.lineId))
      .reduce((s, p) => s + p.monthlyPlanQty, 0);
    const mActual = state.dailyLogs
      .filter((l) => l.month === m && (!filter.lineId || filter.lineId === 'ALL' || l.lineId === filter.lineId))
      .reduce((s, l) => s + l.actualQty, 0);
    return {
      month: m,
      planQty: mPlan,
      actualQty: mActual,
      achievementPct: mPlan > 0 ? Number(((mActual / mPlan) * 100).toFixed(1)) : 0,
    };
  });

  // Pending items
  const pendingItems = plans.map((p) => {
    const actualQty = logs
      .filter((l) => l.partNumber === p.partNumber && l.lineId === p.lineId)
      .reduce((s, l) => s + l.actualQty, 0);
    const pendingQty = Math.max(0, p.monthlyPlanQty - actualQty);
    const requiredDays = p.dailyCapacity > 0 ? Math.ceil(pendingQty / p.dailyCapacity) : 0;
    const lineName = lineMap.get(p.lineId)?.name || p.lineId;
    const machineName = machineMap.get(p.machineId)?.name || p.machineId;
    return {
      id: p.id,
      month: p.month,
      partNumber: p.partNumber,
      partDescription: p.partDescription,
      lineId: p.lineId,
      lineName,
      machineId: p.machineId,
      machineName,
      monthlyPlanQty: p.monthlyPlanQty,
      actualQty,
      pendingQty,
      dailyCapacity: p.dailyCapacity,
      requiredDays,
      achievementPct: p.monthlyPlanQty > 0 ? Number(((actualQty / p.monthlyPlanQty) * 100).toFixed(1)) : 0,
    };
  });

  return {
    month: activeMonth,
    totalMonthlyPlan,
    totalActualProduction,
    pendingProduction,
    achievementPct,
    totalRejectQty,
    totalDowntimeMinutes,
    linePerformance,
    machinePerformance,
    shiftPerformance,
    dailyTrend,
    monthlyTrend,
    pendingItems,
  };
}

export function seedSampleProductionOperations(state: DatabaseState, userEmail: string): void {
  const month = new Date().toISOString().slice(0, 7);
  const sampleParts = [
    { partNumber: 'HF-1024-A', desc: 'Stator Housing Bracket', lineId: 'LINE-01', machineId: 'M-101', qty: 14400 },
    { partNumber: 'HF-2040-B', desc: 'Precision Flange Hub', lineId: 'LINE-02', machineId: 'M-201', qty: 6800 },
    { partNumber: 'ERP-3088', desc: 'Torque Drive Subassembly', lineId: 'LINE-03', machineId: 'M-301', qty: 9200 },
    { partNumber: 'HF-4110-W', desc: 'Chassis Crossmember Weldment', lineId: 'LINE-04', machineId: 'M-401', qty: 7500 },
  ];

  const days = getDaysInMonth(month);
  const workingDays = days.filter((d) => !d.isSunday).slice(0, 12);

  for (const sp of sampleParts) {
    if (state.monthlyPlans.some((p) => p.month === month && p.partNumber === sp.partNumber)) continue;
    const machine = state.machines.find((m) => m.id === sp.machineId) || state.machines[0];
    const cap = computeDailyCapacity(
      machine.cycleTimeSec,
      machine.efficiencyPct,
      machine.shiftsPerDay,
      state.settings.shiftHours
    );
    const allocs = allocateMonthlyPlanDaily(month, sp.qty, cap, state.settings);
    const planItem: MonthlyProductionPlanItem = {
      id: generateId('PLN'),
      month,
      partNumber: sp.partNumber,
      partDescription: sp.desc,
      lineId: sp.lineId,
      machineId: sp.machineId,
      monthlyPlanQty: sp.qty,
      cycleTimeSec: machine.cycleTimeSec,
      efficiencyPct: machine.efficiencyPct,
      shiftsPerDay: machine.shiftsPerDay,
      dailyCapacity: cap,
      dailyAllocations: allocs,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    state.monthlyPlans.push(planItem);

    // Seed actual production logs for first 8 working days across shifts
    const shifts: ('Shift A' | 'Shift B' | 'Shift C')[] = ['Shift A', 'Shift B', 'Shift C'];
    for (const wd of workingDays.slice(0, 8)) {
      const alloc = allocs.find((a) => a.date === wd.date);
      const dayTarget = alloc?.plannedQty || 200;
      for (const sh of shifts.slice(0, machine.shiftsPerDay)) {
        const splitTarget = Math.round(dayTarget / machine.shiftsPerDay);
        const actual = Math.max(0, Math.round(splitTarget * 0.94));
        const log: DailyProductionLog = {
          id: generateId('LOG'),
          date: wd.date,
          month,
          lineId: sp.lineId,
          machineId: sp.machineId,
          shiftCode: sh,
          partNumber: sp.partNumber,
          plannedQty: splitTarget,
          actualQty: actual,
          rejectQty: Math.max(0, Math.round(actual * 0.015)),
          downtimeMinutes: sh === 'Shift B' ? 12 : 5,
          operatorName: sh === 'Shift A' ? 'A. Kulkarni' : sh === 'Shift B' ? 'V. Sharma' : 'N. Rao',
          remarks: 'Standard rotational run',
          loggedBy: userEmail,
          createdAt: new Date().toISOString(),
        };
        state.dailyLogs.push(log);
      }
    }
  }
}
