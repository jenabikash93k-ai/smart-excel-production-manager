export type UserRole =
  | 'Admin'
  | 'Production Manager'
  | 'Supervisor'
  | 'Operator'
  | 'Viewer';

export interface UserAccount {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  active: boolean;
  createdAt: string;
  lastLoginAt?: string;
}

export interface StoredUser extends UserAccount {
  passwordHash: string;
  passwordSalt: string;
}

export interface SheetPreviewCell {
  col: number;
  colLetter: string;
  address: string;
  value: string | number | boolean | null;
  displayValue: string;
  hasFormula: boolean;
  formula?: string;
  isMerged?: boolean;
  colSpan?: number;
  rowSpan?: number;
}

export interface SheetPreviewRow {
  rowNumber: number;
  cells: SheetPreviewCell[];
}

export interface SheetMetadata {
  name: string;
  rowCount: number;
  columnCount: number;
  mergedCellCount: number;
  formulaCount: number;
  detectedHeaderRow: number;
  detectedDataStartRow: number;
  detectedDataEndRow: number;
  headers: {
    colIndex: number;
    colLetter: string;
    label: string;
  }[];
  previewRows: SheetPreviewRow[];
}

export interface UploadedWorkbook {
  id: string;
  kind: 'source' | 'target';
  originalName: string;
  storedFileName: string;
  fileSize: number;
  extension: '.xlsx' | '.xls';
  uploadedBy: string;
  uploadedAt: string;
  sheets: SheetMetadata[];
  validationStatus: 'VALID' | 'WARNING';
  validationMessages: string[];
}

export interface PlanActualTargetSet {
  id: string;
  label: string;
  targetLineValue?: string;
  targetPlanColumn: string;
  targetActualColumn?: string;
}

export interface MappingConfiguration {
  sourceSheet: string;
  sourceHeaderRow: number;
  sourceDataStartRow: number;
  sourceDataEndRow: number;
  sourcePartColumn: string;
  sourceErpPartColumn?: string;
  sourceHfPartColumn?: string;
  sourceAlternatePartColumns: string[];
  sourceQuantityColumn: string;
  sourceQuantityLabel: string;
  sourceLineColumn?: string;

  targetSheet: string;
  targetHeaderRow: number;
  targetDataStartRow: number;
  targetDataEndRow: number;
  targetPartColumn: string;
  targetAlternatePartColumn?: string;
  targetLineColumn?: string;
  targetSets: PlanActualTargetSet[];

  approvedLines: string[];
  strictLineMatch: boolean;
  highlightUnresolvedInExcel: boolean;
}

export type MatchMethod =
  | 'EXACT'
  | 'NORMALIZED_EXACT'
  | 'ERP_PART'
  | 'HF_PART'
  | 'ALTERNATE_PN'
  | 'ALNUM_FUZZY'
  | 'MANUAL'
  | 'NONE';

export type MatchStatus =
  | 'MATCHED'
  | 'AMBIGUOUS'
  | 'CONFLICT_DUPLICATE_SOURCE'
  | 'UNAPPROVED_LINE'
  | 'UNMATCHED'
  | 'APPROVED'
  | 'SKIPPED';

export interface SourceCandidate {
  sourceRow: number;
  partNumber: string;
  erpPartNumber?: string;
  hfPartNumber?: string;
  alternatePartNumbers: string[];
  line?: string;
  quantity: number;
  rawRowSummary: Record<string, string | number | null>;
}

export interface MappingMatchRecord {
  id: string;
  targetRow: number;
  targetPartNumber: string;
  targetAlternatePartNumber?: string;
  targetLine?: string;
  setId: string;
  setLabel: string;
  targetPlanCell: string;
  targetActualCell?: string;
  existingPlanValue: string | number | null;
  existingActualValue: string | number | null;
  targetCellHasFormula: boolean;

  status: MatchStatus;
  confidence: number;
  matchMethod: MatchMethod;
  reason: string;

  matchedSourceRow?: number;
  matchedSourcePartNumber?: string;
  matchedSourceLine?: string;
  proposedQuantity: number | null;
  finalQuantity: number | null;
  approvedBy?: string;
  approvedAt?: string;

  candidates: SourceCandidate[];
}

export interface FormulaValidationIssue {
  sheet: string;
  cell: string;
  formula: string;
  error: string;
}

export interface ProcessingSummary {
  totalTargetRows: number;
  matchedCount: number;
  manuallyApprovedCount: number;
  ambiguousCount: number;
  conflictCount: number;
  unapprovedLineCount: number;
  unmatchedCount: number;
  skippedCount: number;
  updatedCellCount: number;
  preservedActualCount: number;
  preservedFormulaCount: number;
  totalPlannedQuantity: number;
  totalPreservedActualQuantity: number;
  formulaIssues: FormulaValidationIssue[];
}

export interface GeneratedOutputVersion {
  version: number;
  fileName: string;
  generatedAt: string;
  generatedBy: string;
  summary: ProcessingSummary;
}

export interface MappingJob {
  id: string; // JOB-YYYYMMDD-XXXX
  title: string;
  sourceUploadId: string;
  targetUploadId: string;
  sourceFileName: string;
  targetFileName: string;
  status: 'UPLOADED' | 'ANALYZED' | 'APPROVED' | 'GENERATED' | 'ERROR';
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  config: MappingConfiguration;
  sourceRecords: SourceCandidate[];
  matches: MappingMatchRecord[];
  summary: ProcessingSummary;
  outputs: GeneratedOutputVersion[];
  errorMessage?: string;
}

export interface MappingProfile {
  id: string;
  name: string;
  description: string;
  config: MappingConfiguration;
  createdBy: string;
  createdAt: string;
}

export interface ProductionLine {
  id: string;
  code: string;
  name: string;
  approved: boolean;
  supervisor: string;
}

export interface MachineAsset {
  id: string;
  code: string;
  name: string;
  lineId: string;
  cycleTimeSec: number;
  efficiencyPct: number; // e.g., 85
  shiftsPerDay: number; // 1..3 (8-hour shifts)
  active: boolean;
}

export interface ShiftDefinition {
  id: string;
  code: 'Shift A' | 'Shift B' | 'Shift C';
  name: string;
  startTime: string; // HH:mm
  endTime: string;   // HH:mm
  hours: number;
  supervisorName: string;
  operatorCount: number;
  active: boolean;
}

export interface DailyAllocation {
  date: string; // YYYY-MM-DD
  isSunday: boolean;
  isHoliday: boolean;
  plannedQty: number;
}

export interface MonthlyProductionPlanItem {
  id: string;
  month: string; // YYYY-MM
  partNumber: string;
  partDescription: string;
  lineId: string;
  machineId: string;
  monthlyPlanQty: number;
  sourceJobId?: string;
  cycleTimeSec: number;
  efficiencyPct: number;
  shiftsPerDay: number;
  dailyCapacity: number;
  dailyAllocations: DailyAllocation[];
  createdAt: string;
  updatedAt: string;
}

export interface DailyProductionLog {
  id: string;
  date: string; // YYYY-MM-DD
  month: string; // YYYY-MM
  lineId: string;
  machineId: string;
  shiftCode: 'Shift A' | 'Shift B' | 'Shift C';
  partNumber: string;
  plannedQty: number;
  actualQty: number;
  rejectQty: number;
  downtimeMinutes: number;
  operatorName: string;
  remarks: string;
  loggedBy: string;
  createdAt: string;
}

export interface AuditLogEntry {
  id: string;
  timestamp: string;
  userEmail: string;
  userRole: UserRole | 'System';
  action: string;
  entityType: 'AUTH' | 'UPLOAD' | 'MAPPING' | 'GENERATION' | 'PLANNING' | 'PRODUCTION' | 'REPORT' | 'USER' | 'SETTINGS';
  entityId: string;
  details: string;
}

export interface PlantSettings {
  plantName: string;
  sundayOff: boolean;
  shiftHours: number;
  defaultEfficiencyPct: number;
  defaultCycleTimeSec: number;
  holidays: string[]; // YYYY-MM-DD
  strictLineApproval: boolean;
  highlightIssuesInTargetExcel: boolean;
}
