import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type {
  AuditLogEntry,
  DailyProductionLog,
  MachineAsset,
  MappingJob,
  MappingProfile,
  MonthlyProductionPlanItem,
  PlantSettings,
  ProductionLine,
  ShiftDefinition,
  StoredUser,
  UploadedWorkbook,
} from '../types/production.ts';

export interface DatabaseState {
  users: StoredUser[];
  uploads: UploadedWorkbook[];
  jobs: MappingJob[];
  profiles: MappingProfile[];
  lines: ProductionLine[];
  machines: MachineAsset[];
  shifts: ShiftDefinition[];
  monthlyPlans: MonthlyProductionPlanItem[];
  dailyLogs: DailyProductionLog[];
  auditLogs: AuditLogEntry[];
  settings: PlantSettings;
}

const DATA_ROOT = path.resolve(process.cwd(), 'data');
export const UPLOADS_DIR = path.resolve(DATA_ROOT, 'uploads');
export const OUTPUTS_DIR = path.resolve(DATA_ROOT, 'outputs');
const DB_FILE = path.resolve(DATA_ROOT, 'db.json');
const DB_TMP_FILE = path.resolve(DATA_ROOT, 'db.json.tmp');

export function ensureDataDirs(): void {
  fs.mkdirSync(DATA_ROOT, { recursive: true });
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
  fs.mkdirSync(OUTPUTS_DIR, { recursive: true });
}

export function resolveConfinedPath(baseDir: string, fileName: string): string {
  const safeName = path.basename(fileName);
  const resolved = path.resolve(baseDir, safeName);
  if (!resolved.startsWith(baseDir + path.sep)) {
    throw new Error('Invalid file path outside allowed directory.');
  }
  return resolved;
}

function buildDefaultState(): DatabaseState {
  const currentMonth = new Date().toISOString().slice(0, 7);
  return {
    users: [],
    uploads: [],
    jobs: [],
    profiles: [],
    lines: [
      { id: 'LINE-01', code: 'LINE-01', name: 'Line 01 - Stamping Press', approved: true, supervisor: 'R. Deshmukh' },
      { id: 'LINE-02', code: 'LINE-02', name: 'Line 02 - CNC Machining', approved: true, supervisor: 'M. Patel' },
      { id: 'LINE-03', code: 'LINE-03', name: 'Line 03 - Assembly Cell A', approved: true, supervisor: 'S. Nair' },
      { id: 'LINE-04', code: 'LINE-04', name: 'Line 04 - Robotic Welding', approved: true, supervisor: 'K. Verma' },
    ],
    machines: [
      { id: 'M-101', code: 'M-101', name: '250T Servo Press A', lineId: 'LINE-01', cycleTimeSec: 18, efficiencyPct: 88, shiftsPerDay: 3, active: true },
      { id: 'M-102', code: 'M-102', name: '160T Hydraulic Press B', lineId: 'LINE-01', cycleTimeSec: 22, efficiencyPct: 85, shiftsPerDay: 2, active: true },
      { id: 'M-201', code: 'M-201', name: '5-Axis CNC Mill 01', lineId: 'LINE-02', cycleTimeSec: 45, efficiencyPct: 90, shiftsPerDay: 3, active: true },
      { id: 'M-202', code: 'M-202', name: 'CNC Turning Center 02', lineId: 'LINE-02', cycleTimeSec: 36, efficiencyPct: 86, shiftsPerDay: 3, active: true },
      { id: 'M-301', code: 'M-301', name: 'Torque Assembly Station 1', lineId: 'LINE-03', cycleTimeSec: 24, efficiencyPct: 92, shiftsPerDay: 2, active: true },
      { id: 'M-401', code: 'M-401', name: 'MIG Robotic Cell 01', lineId: 'LINE-04', cycleTimeSec: 30, efficiencyPct: 87, shiftsPerDay: 3, active: true },
    ],
    shifts: [
      { id: 'SH-A', code: 'Shift A', name: 'Morning Rotational (06:00 - 14:00)', startTime: '06:00', endTime: '14:00', hours: 8, supervisorName: 'R. Deshmukh', operatorCount: 14, active: true },
      { id: 'SH-B', code: 'Shift B', name: 'Afternoon Rotational (14:00 - 22:00)', startTime: '14:00', endTime: '22:00', hours: 8, supervisorName: 'M. Patel', operatorCount: 14, active: true },
      { id: 'SH-C', code: 'Shift C', name: 'Night Rotational (22:00 - 06:00)', startTime: '22:00', endTime: '06:00', hours: 8, supervisorName: 'S. Nair', operatorCount: 10, active: true },
    ],
    monthlyPlans: [],
    dailyLogs: [],
    auditLogs: [],
    settings: {
      plantName: `Precision Manufacturing Plant (${currentMonth})`,
      sundayOff: true,
      shiftHours: 8,
      defaultEfficiencyPct: 88,
      defaultCycleTimeSec: 30,
      holidays: [],
      strictLineApproval: true,
      highlightIssuesInTargetExcel: true,
    },
  };
}

let cachedState: DatabaseState | null = null;
let writeQueue: Promise<void> = Promise.resolve();

export function loadState(): DatabaseState {
  if (cachedState) {
    return cachedState;
  }
  ensureDataDirs();
  if (fs.existsSync(DB_FILE)) {
    try {
      const raw = fs.readFileSync(DB_FILE, 'utf-8');
      const parsed = JSON.parse(raw) as DatabaseState;
      cachedState = { ...buildDefaultState(), ...parsed };
      return cachedState;
    } catch (err) {
      console.error('Failed to read db.json, initializing fresh state:', err);
    }
  }
  cachedState = buildDefaultState();
  persistStateSync(cachedState);
  return cachedState;
}

function persistStateSync(state: DatabaseState): void {
  ensureDataDirs();
  fs.writeFileSync(DB_TMP_FILE, JSON.stringify(state, null, 2), 'utf-8');
  fs.renameSync(DB_TMP_FILE, DB_FILE);
}

/**
 * Transaction-based state mutation with snapshot rollback and serialized queue.
 */
export async function withTransaction<T>(mutator: (state: DatabaseState) => Promise<T> | T): Promise<T> {
  const execute = async (): Promise<T> => {
    const current = loadState();
    const snapshot = structuredClone(current);
    try {
      const result = await mutator(current);
      persistStateSync(current);
      cachedState = current;
      return result;
    } catch (error) {
      cachedState = snapshot;
      throw error;
    }
  };

  const nextPromise = writeQueue.then(execute, execute);
  writeQueue = nextPromise.then(
    () => undefined,
    () => undefined
  );
  return nextPromise;
}

export function generateJobId(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  const rand = crypto.randomBytes(2).toString('hex').toUpperCase();
  return `JOB-${y}${m}${d}-${rand}`;
}

export function generateId(prefix: string): string {
  return `${prefix}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
}
