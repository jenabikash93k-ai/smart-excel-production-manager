import fs from 'node:fs';
import path from 'node:path';
import ExcelJS from 'exceljs';
import * as XLSX from 'xlsx';
import { HyperFormula, DetailedCellError } from 'hyperformula';
import type {
  FormulaValidationIssue,
  MappingConfiguration,
  MappingMatchRecord,
  PlanActualTargetSet,
  ProcessingSummary,
  SheetMetadata,
  SheetPreviewCell,
  SheetPreviewRow,
  SourceCandidate,
} from '../types/production.ts';
import { generateId, OUTPUTS_DIR, resolveConfinedPath, UPLOADS_DIR } from './store.ts';

export function numberToColLetter(colNum: number): string {
  let temp = colNum;
  let letter = '';
  while (temp > 0) {
    const rem = (temp - 1) % 26;
    letter = String.fromCharCode(65 + rem) + letter;
    temp = Math.floor((temp - 1) / 26);
  }
  return letter || 'A';
}

export function colLetterToNumber(letter: string): number {
  const clean = letter.trim().toUpperCase().replace(/[^A-Z]/g, '');
  let num = 0;
  for (let i = 0; i < clean.length; i++) {
    num = num * 26 + (clean.charCodeAt(i) - 64);
  }
  return num || 1;
}

export function strictNormalizePart(value: unknown): string {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/[\u2010-\u2015\u2212]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase();
}

export function alnumNormalizePart(value: unknown): string {
  const strict = strictNormalizePart(value);
  return strict.replace(/[\s\-_./\\]+/g, '');
}

function normalizeLine(value: unknown): string {
  if (value === null || value === undefined) return '';
  return String(value).replace(/\s+/g, ' ').trim().toUpperCase();
}

function extractPrimitiveCellValue(val: ExcelJS.CellValue): {
  raw: string | number | boolean | null;
  display: string;
  hasFormula: boolean;
  formula?: string;
} {
  if (val === null || val === undefined) {
    return { raw: null, display: '', hasFormula: false };
  }
  if (typeof val === 'object') {
    if (val instanceof Date) {
      const iso = val.toISOString().slice(0, 10);
      return { raw: iso, display: iso, hasFormula: false };
    }
    if ('formula' in val) {
      const formula = val.formula;
      const res = val.result;
      if (res instanceof Date) {
        const iso = res.toISOString().slice(0, 10);
        return { raw: iso, display: iso, hasFormula: true, formula };
      }
      if (typeof res === 'object' && res !== null && 'error' in res) {
        return { raw: String(res.error), display: String(res.error), hasFormula: true, formula };
      }
      const primitive =
        typeof res === 'number' || typeof res === 'string' || typeof res === 'boolean' ? res : null;
      return {
        raw: primitive,
        display: primitive !== null ? String(primitive) : `=${formula}`,
        hasFormula: true,
        formula,
      };
    }
    if ('sharedFormula' in val) {
      const res = (val as { result?: unknown; sharedFormula: string }).result;
      const primitive =
        typeof res === 'number' || typeof res === 'string' || typeof res === 'boolean' ? res : null;
      return {
        raw: primitive,
        display: primitive !== null ? String(primitive) : '',
        hasFormula: true,
        formula: (val as { sharedFormula: string }).sharedFormula,
      };
    }
    if ('richText' in val && Array.isArray(val.richText)) {
      const txt = val.richText.map((r) => r.text).join('');
      return { raw: txt, display: txt, hasFormula: false };
    }
    if ('text' in val && typeof val.text === 'string') {
      return { raw: val.text, display: val.text, hasFormula: false };
    }
    if ('result' in val) {
      const res = (val as { result?: unknown }).result;
      const primitive =
        typeof res === 'number' || typeof res === 'string' || typeof res === 'boolean' ? res : null;
      return { raw: primitive, display: primitive !== null ? String(primitive) : '', hasFormula: false };
    }
    return { raw: String(val), display: String(val), hasFormula: false };
  }
  return { raw: val, display: String(val), hasFormula: false };
}

function parseNumericValue(val: unknown): number | null {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val === 'string') {
    const cleaned = val.replace(/,/g, '').trim();
    if (!cleaned) return null;
    const parsed = Number(cleaned);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

const HEADER_KEYWORDS = [
  'part',
  'erp',
  'hf',
  'alt',
  'qty',
  'quantity',
  'plan',
  'planned',
  'actual',
  'produce',
  'line',
  'machine',
  'set',
  'description',
  'desc',
  'item',
  'model',
];

function detectHeaderRow(rows: SheetPreviewRow[]): {
  headerRow: number;
  dataStartRow: number;
  dataEndRow: number;
} {
  let bestRow = 1;
  let bestScore = -1;

  for (const row of rows.slice(0, 25)) {
    let score = 0;
    let nonEmptyText = 0;
    for (const cell of row.cells) {
      const txt = cell.displayValue.trim().toLowerCase();
      if (!txt) continue;
      if (typeof cell.value === 'string' && Number.isNaN(Number(txt))) {
        nonEmptyText += 1;
      }
      for (const kw of HEADER_KEYWORDS) {
        if (txt.includes(kw)) score += 3;
      }
    }
    score += nonEmptyText;
    // Slight penalty for single merged title banners
    if (nonEmptyText <= 1 && row.cells.some((c) => (c.colSpan || 1) > 2)) {
      score -= 5;
    }
    if (score > bestScore && nonEmptyText >= 2) {
      bestScore = score;
      bestRow = row.rowNumber;
    }
  }

  const dataStartRow = bestRow + 1;
  let dataEndRow = dataStartRow;
  for (const row of rows) {
    if (row.rowNumber < dataStartRow) continue;
    const rowText = row.cells.map((c) => c.displayValue.trim().toLowerCase()).join(' ');
    if (rowText.includes('total') && row.cells.some((c) => c.hasFormula)) {
      break;
    }
    if (row.cells.some((c) => c.displayValue.trim() !== '')) {
      dataEndRow = row.rowNumber;
    }
  }

  return {
    headerRow: bestRow,
    dataStartRow,
    dataEndRow: Math.max(dataStartRow, dataEndRow),
  };
}

/**
 * Loads any uploaded .xlsx or .xls file into an ExcelJS Workbook for unified reading/writing.
 * For .xlsx files, loads natively via ExcelJS preserving 100% of formatting, formulas, and merges.
 * For legacy .xls files, reads via SheetJS and constructs an ExcelJS representation.
 */
export async function loadAsExcelJSWorkbook(filePath: string, ext: '.xlsx' | '.xls'): Promise<ExcelJS.Workbook> {
  const wb = new ExcelJS.Workbook();
  if (ext === '.xlsx') {
    await wb.xlsx.readFile(filePath);
    return wb;
  }

  // Legacy .xls via SheetJS -> convert to ExcelJS preserving values, formulas, merges, widths
  const xlsWb = XLSX.readFile(filePath, { cellFormula: true, cellNF: true, cellDates: true });
  for (const sheetName of xlsWb.SheetNames) {
    const srcSheet = xlsWb.Sheets[sheetName];
    const ws = wb.addWorksheet(sheetName);
    const ref = srcSheet['!ref'];
    if (!ref) continue;
    const range = XLSX.utils.decode_range(ref);
    for (let r = range.s.r; r <= range.e.r; r++) {
      for (let c = range.s.c; c <= range.e.c; c++) {
        const addr = XLSX.utils.encode_cell({ r, c });
        const cell = srcSheet[addr];
        if (!cell) continue;
        const targetCell = ws.getCell(r + 1, c + 1);
        if (cell.f) {
          targetCell.value = { formula: cell.f, result: cell.v as string | number | boolean | Date | undefined };
        } else {
          targetCell.value = cell.v as ExcelJS.CellValue;
        }
        if (cell.z) {
          targetCell.numFmt = cell.z;
        }
      }
    }
    const merges = srcSheet['!merges'] || [];
    for (const m of merges) {
      ws.mergeCells(m.s.r + 1, m.s.c + 1, m.e.r + 1, m.e.c + 1);
    }
    const cols = srcSheet['!cols'] || [];
    cols.forEach((colInfo, idx) => {
      if (colInfo && colInfo.wch) {
        ws.getColumn(idx + 1).width = colInfo.wch;
      }
    });
  }
  return wb;
}

function buildMergeSpanMap(ws: ExcelJS.Worksheet): Map<string, { colSpan: number; rowSpan: number }> {
  const map = new Map<string, { colSpan: number; rowSpan: number }>();
  const merges: string[] = (ws.model as { merges?: string[] }).merges || [];
  for (const m of merges) {
    const [startStr, endStr] = m.split(':');
    if (!startStr || !endStr) continue;
    const startMatch = /^([A-Z]+)(\d+)$/.exec(startStr);
    const endMatch = /^([A-Z]+)(\d+)$/.exec(endStr);
    if (!startMatch || !endMatch) continue;
    const c1 = colLetterToNumber(startMatch[1]);
    const r1 = Number(startMatch[2]);
    const c2 = colLetterToNumber(endMatch[1]);
    const r2 = Number(endMatch[2]);
    map.set(startStr, { colSpan: c2 - c1 + 1, rowSpan: r2 - r1 + 1 });
  }
  return map;
}

export async function inspectUploadedWorkbook(
  fileName: string,
  ext: '.xlsx' | '.xls'
): Promise<{
  sheets: SheetMetadata[];
  validationStatus: 'VALID' | 'WARNING';
  validationMessages: string[];
}> {
  const fullPath = resolveConfinedPath(UPLOADS_DIR, fileName);
  const wb = await loadAsExcelJSWorkbook(fullPath, ext);
  const validationMessages: string[] = [];

  if (wb.worksheets.length === 0) {
    throw new Error('The uploaded workbook contains no worksheets.');
  }

  const sheets: SheetMetadata[] = [];

  for (const ws of wb.worksheets) {
    const rowCount = ws.rowCount || ws.actualRowCount || 0;
    const colCount = Math.max(ws.columnCount || ws.actualColumnCount || 0, 1);
    const mergeSpans = buildMergeSpanMap(ws);
    const merges: string[] = (ws.model as { merges?: string[] }).merges || [];

    let formulaCount = 0;
    const allRowsForDetection: SheetPreviewRow[] = [];
    const maxScanRows = Math.min(Math.max(rowCount, 1), 250);
    const maxScanCols = Math.min(colCount, 28);

    for (let r = 1; r <= maxScanRows; r++) {
      const rowObj = ws.getRow(r);
      const cells: SheetPreviewCell[] = [];
      for (let c = 1; c <= maxScanCols; c++) {
        const cell = rowObj.getCell(c);
        const extracted = extractPrimitiveCellValue(cell.value);
        if (extracted.hasFormula) formulaCount++;
        const colLetter = numberToColLetter(c);
        const addr = `${colLetter}${r}`;
        const span = mergeSpans.get(addr);
        cells.push({
          col: c,
          colLetter,
          address: addr,
          value: extracted.raw,
          displayValue: extracted.display,
          hasFormula: extracted.hasFormula,
          formula: extracted.formula,
          isMerged: cell.isMerged,
          colSpan: span?.colSpan,
          rowSpan: span?.rowSpan,
        });
      }
      allRowsForDetection.push({ rowNumber: r, cells });
    }

    // Count remaining formulas beyond 250 rows
    if (rowCount > maxScanRows) {
      for (let r = maxScanRows + 1; r <= rowCount; r++) {
        const rowObj = ws.getRow(r);
        for (let c = 1; c <= maxScanCols; c++) {
          const extracted = extractPrimitiveCellValue(rowObj.getCell(c).value);
          if (extracted.hasFormula) formulaCount++;
        }
      }
    }

    const detected = detectHeaderRow(allRowsForDetection);
    // Scan actual rowCount for true dataEndRow if sheet > 250 rows
    let trueDataEndRow = detected.dataEndRow;
    if (rowCount > maxScanRows) {
      for (let r = maxScanRows + 1; r <= rowCount; r++) {
        const rowObj = ws.getRow(r);
        let hasContent = false;
        let isTotal = false;
        for (let c = 1; c <= maxScanCols; c++) {
          const ex = extractPrimitiveCellValue(rowObj.getCell(c).value);
          if (ex.display.trim()) hasContent = true;
          if (ex.display.toLowerCase().includes('total') && ex.hasFormula) isTotal = true;
        }
        if (isTotal) break;
        if (hasContent) trueDataEndRow = r;
      }
    }

    const headerRowObj = ws.getRow(detected.headerRow);
    const headers: { colIndex: number; colLetter: string; label: string }[] = [];
    for (let c = 1; c <= maxScanCols; c++) {
      const colLetter = numberToColLetter(c);
      const ex = extractPrimitiveCellValue(headerRowObj.getCell(c).value);
      const label = ex.display.trim() || `Column ${colLetter}`;
      headers.push({ colIndex: c, colLetter, label });
    }

    sheets.push({
      name: ws.name,
      rowCount,
      columnCount: colCount,
      mergedCellCount: merges.length,
      formulaCount,
      detectedHeaderRow: detected.headerRow,
      detectedDataStartRow: detected.dataStartRow,
      detectedDataEndRow: trueDataEndRow,
      headers,
      previewRows: allRowsForDetection.slice(0, 35),
    });
  }

  if (ext === '.xls') {
    validationMessages.push(
      'Legacy .xls format detected. Output will be generated in modern .xlsx format with preserved values, formulas, and merges.'
    );
  }
  if (sheets.every((s) => s.rowCount < 2)) {
    validationMessages.push('Workbook appears nearly empty; verify the selected sheet and header row.');
  }

  return {
    sheets,
    validationStatus: validationMessages.length > 0 ? 'WARNING' : 'VALID',
    validationMessages,
  };
}

export async function extractSheetHeaders(
  fileName: string,
  ext: '.xlsx' | '.xls',
  sheetName: string,
  headerRow: number
): Promise<{ colIndex: number; colLetter: string; label: string }[]> {
  const fullPath = resolveConfinedPath(UPLOADS_DIR, fileName);
  const wb = await loadAsExcelJSWorkbook(fullPath, ext);
  const ws = wb.getWorksheet(sheetName) || wb.worksheets[0];
  const colCount = Math.min(Math.max(ws.columnCount || ws.actualColumnCount || 1, 1), 35);
  const rowObj = ws.getRow(headerRow);
  const headers: { colIndex: number; colLetter: string; label: string }[] = [];
  for (let c = 1; c <= colCount; c++) {
    const colLetter = numberToColLetter(c);
    const ex = extractPrimitiveCellValue(rowObj.getCell(c).value);
    headers.push({
      colIndex: c,
      colLetter,
      label: ex.display.trim() || `Column ${colLetter}`,
    });
  }
  return headers;
}

export function suggestMappingConfig(
  sourceMeta: SheetMetadata,
  targetMeta: SheetMetadata,
  approvedLines: string[]
): MappingConfiguration {
  const findCol = (
    headers: SheetMetadata['headers'],
    patterns: RegExp[],
    exclude?: RegExp
  ): string | undefined => {
    for (const pat of patterns) {
      const found = headers.find((h) => {
        const lbl = h.label.toLowerCase();
        if (exclude && exclude.test(lbl)) return false;
        return pat.test(lbl);
      });
      if (found) return found.colLetter;
    }
    return undefined;
  };

  const sourcePartCol =
    findCol(sourceMeta.headers, [/^part\s*(no|num|number)?$/, /primary\s*part/, /part\s*no/, /item\s*code/], /erp|hf|alt/) ||
    findCol(sourceMeta.headers, [/part/]) ||
    'A';

  const sourceErpCol = findCol(sourceMeta.headers, [/erp\s*part/, /erp\s*(no|code)/, /\berp\b/]);
  const sourceHfCol = findCol(sourceMeta.headers, [/hf\s*part/, /hf\s*(no|code)/, /\bhf\b/]);
  const sourceAltCol = findCol(sourceMeta.headers, [/alt(ernate)?\s*part/, /alt\s*(no|code)/]);
  const sourceQtyCol =
    findCol(sourceMeta.headers, [
      /quantity\s*to\s*be\s*produce/,
      /qty\s*to\s*(be\s*)?produce/,
      /production\s*planned\s*quantity/,
      /planned\s*qty/,
      /plan\s*qty/,
      /quantity/,
      /\bqty\b/,
    ]) || 'E';
  const sourceQtyHeader = sourceMeta.headers.find((h) => h.colLetter === sourceQtyCol)?.label || 'Quantity';
  const sourceLineCol = findCol(sourceMeta.headers, [/prod(uction)?\s*line/, /\bline\b/, /cell/]);

  const targetPartCol =
    findCol(targetMeta.headers, [/^part\s*(no|num|number)?$/, /part\s*no/, /part\s*number/, /item/], /alt/) ||
    'A';
  const targetAltCol = findCol(targetMeta.headers, [/alt(ernate)?\s*part/, /erp\s*part/, /hf\s*part/]);
  const targetLineCol = findCol(targetMeta.headers, [/prod(uction)?\s*line/, /\bline\b/, /cell/]);

  // Detect multiple PLAN / ACTUAL sets if present
  const targetSets: PlanActualTargetSet[] = [];
  const planHeaders = targetMeta.headers.filter(
    (h) =>
      /\bplan(ned)?\b/i.test(h.label) &&
      !/balance|variance|diff|\bvs\b|%|ach|pending|actual/i.test(h.label)
  );
  const actualHeaders = targetMeta.headers.filter(
    (h) =>
      /\bactual\b/i.test(h.label) &&
      !/balance|variance|diff|\bvs\b|%|ach|pending|plan/i.test(h.label)
  );

  if (planHeaders.length > 0) {
    planHeaders.forEach((ph, idx) => {
      // Find matching actual header closest after this plan header or by set/line prefix
      const prefix = ph.label.replace(/plan(ned)?(\s*qty)?/i, '').trim().toLowerCase();
      let matchedActual = actualHeaders.find(
        (ah) => prefix && ah.label.toLowerCase().includes(prefix)
      );
      if (!matchedActual && actualHeaders[idx] && actualHeaders[idx].colIndex > ph.colIndex) {
        matchedActual = actualHeaders[idx];
      }
      targetSets.push({
        id: `SET-${idx + 1}`,
        label: ph.label || `Set ${idx + 1}`,
        targetPlanColumn: ph.colLetter,
        targetActualColumn: matchedActual?.colLetter,
      });
    });
  } else {
    targetSets.push({
      id: 'SET-1',
      label: 'Primary Plan',
      targetPlanColumn: targetMeta.headers[Math.min(3, targetMeta.headers.length - 1)]?.colLetter || 'D',
      targetActualColumn: actualHeaders[0]?.colLetter,
    });
  }

  return {
    sourceSheet: sourceMeta.name,
    sourceHeaderRow: sourceMeta.detectedHeaderRow,
    sourceDataStartRow: sourceMeta.detectedDataStartRow,
    sourceDataEndRow: sourceMeta.detectedDataEndRow,
    sourcePartColumn: sourcePartCol,
    sourceErpPartColumn: sourceErpCol,
    sourceHfPartColumn: sourceHfCol,
    sourceAlternatePartColumns: [sourceErpCol, sourceHfCol, sourceAltCol].filter(
      (x): x is string => Boolean(x) && x !== sourcePartCol
    ),
    sourceQuantityColumn: sourceQtyCol,
    sourceQuantityLabel: sourceQtyHeader,
    sourceLineColumn: sourceLineCol,

    targetSheet: targetMeta.name,
    targetHeaderRow: targetMeta.detectedHeaderRow,
    targetDataStartRow: targetMeta.detectedDataStartRow,
    targetDataEndRow: targetMeta.detectedDataEndRow,
    targetPartColumn: targetPartCol,
    targetAlternatePartColumn: targetAltCol,
    targetLineColumn: targetLineCol,
    targetSets,

    approvedLines,
    strictLineMatch: true,
    highlightUnresolvedInExcel: true,
  };
}

export async function analyzeMappingJob(
  sourceFileName: string,
  sourceExt: '.xlsx' | '.xls',
  targetFileName: string,
  targetExt: '.xlsx' | '.xls',
  config: MappingConfiguration,
  previousMatches?: MappingMatchRecord[]
): Promise<{
  sourceRecords: SourceCandidate[];
  matches: MappingMatchRecord[];
  summary: ProcessingSummary;
}> {
  const sourcePath = resolveConfinedPath(UPLOADS_DIR, sourceFileName);
  const targetPath = resolveConfinedPath(UPLOADS_DIR, targetFileName);

  const sourceWb = await loadAsExcelJSWorkbook(sourcePath, sourceExt);
  const targetWb = await loadAsExcelJSWorkbook(targetPath, targetExt);

  const sourceWs = sourceWb.getWorksheet(config.sourceSheet) || sourceWb.worksheets[0];
  const targetWs = targetWb.getWorksheet(config.targetSheet) || targetWb.worksheets[0];

  const srcHeaderRow = sourceWs.getRow(config.sourceHeaderRow);
  const srcHeadersMap = new Map<number, string>();
  const srcMaxCol = Math.min(Math.max(sourceWs.columnCount || 15, 1), 40);
  for (let c = 1; c <= srcMaxCol; c++) {
    const lbl = extractPrimitiveCellValue(srcHeaderRow.getCell(c).value).display.trim();
    srcHeadersMap.set(c, lbl || numberToColLetter(c));
  }

  const srcPartIdx = colLetterToNumber(config.sourcePartColumn);
  const srcErpIdx = config.sourceErpPartColumn ? colLetterToNumber(config.sourceErpPartColumn) : null;
  const srcHfIdx = config.sourceHfPartColumn ? colLetterToNumber(config.sourceHfPartColumn) : null;
  const srcAltIdxs = (config.sourceAlternatePartColumns || []).map(colLetterToNumber);
  const srcQtyIdx = colLetterToNumber(config.sourceQuantityColumn);
  const srcLineIdx = config.sourceLineColumn ? colLetterToNumber(config.sourceLineColumn) : null;

  const sourceRecords: SourceCandidate[] = [];
  const startR = Math.max(config.sourceHeaderRow + 1, config.sourceDataStartRow);
  const endR = Math.max(startR, config.sourceDataEndRow);

  for (let r = startR; r <= endR; r++) {
    const row = sourceWs.getRow(r);
    const primaryVal = extractPrimitiveCellValue(row.getCell(srcPartIdx).value).display.trim();
    const erpVal = srcErpIdx ? extractPrimitiveCellValue(row.getCell(srcErpIdx).value).display.trim() : '';
    const hfVal = srcHfIdx ? extractPrimitiveCellValue(row.getCell(srcHfIdx).value).display.trim() : '';
    const qtyRaw = extractPrimitiveCellValue(row.getCell(srcQtyIdx).value).raw;
    const qty = parseNumericValue(qtyRaw);
    const lineVal = srcLineIdx ? extractPrimitiveCellValue(row.getCell(srcLineIdx).value).display.trim() : '';

    // Skip empty or total summary rows
    if (!primaryVal && !erpVal && !hfVal) continue;
    if (primaryVal.toLowerCase().startsWith('total')) continue;
    if (qty === null) continue;

    const altList: string[] = [];
    for (const aIdx of srcAltIdxs) {
      const rawAlt = extractPrimitiveCellValue(row.getCell(aIdx).value).display.trim();
      if (rawAlt) {
        rawAlt
          .split(/[,;/]+/)
          .map((s) => s.trim())
          .filter(Boolean)
          .forEach((s) => altList.push(s));
      }
    }

    const rawRowSummary: Record<string, string | number | null> = {};
    for (let c = 1; c <= Math.min(srcMaxCol, 14); c++) {
      const h = srcHeadersMap.get(c) || numberToColLetter(c);
      const ex = extractPrimitiveCellValue(row.getCell(c).value);
      if (ex.display !== '') {
        rawRowSummary[h] = typeof ex.raw === 'boolean' ? String(ex.raw) : ex.raw;
      }
    }

    sourceRecords.push({
      sourceRow: r,
      partNumber: primaryVal || erpVal || hfVal,
      erpPartNumber: erpVal || undefined,
      hfPartNumber: hfVal || undefined,
      alternatePartNumbers: Array.from(new Set(altList)),
      line: lineVal || undefined,
      quantity: qty,
      rawRowSummary,
    });
  }

  // Index source records
  const strictIndex = new Map<string, SourceCandidate[]>();
  const alnumIndex = new Map<string, SourceCandidate[]>();

  const pushIdx = (map: Map<string, SourceCandidate[]>, key: string, rec: SourceCandidate) => {
    if (!key) return;
    const arr = map.get(key) || [];
    if (!arr.some((x) => x.sourceRow === rec.sourceRow)) {
      arr.push(rec);
      map.set(key, arr);
    }
  };

  for (const rec of sourceRecords) {
    const keys = [
      rec.partNumber,
      rec.erpPartNumber,
      rec.hfPartNumber,
      ...rec.alternatePartNumbers,
    ].filter((x): x is string => Boolean(x));

    for (const k of keys) {
      pushIdx(strictIndex, strictNormalizePart(k), rec);
      pushIdx(alnumIndex, alnumNormalizePart(k), rec);
    }
  }

  const approvedLineSet = new Set(config.approvedLines.map((l) => normalizeLine(l)));
  const prevMap = new Map<string, MappingMatchRecord>();
  if (previousMatches) {
    for (const pm of previousMatches) {
      prevMap.set(`${pm.targetRow}:${pm.setId}`, pm);
    }
  }

  const tgtPartIdx = colLetterToNumber(config.targetPartColumn);
  const tgtAltIdx = config.targetAlternatePartColumn
    ? colLetterToNumber(config.targetAlternatePartColumn)
    : null;
  const tgtLineIdx = config.targetLineColumn ? colLetterToNumber(config.targetLineColumn) : null;

  const tStart = Math.max(config.targetHeaderRow + 1, config.targetDataStartRow);
  const tEnd = Math.max(tStart, config.targetDataEndRow);
  const matches: MappingMatchRecord[] = [];

  for (let r = tStart; r <= tEnd; r++) {
    const row = targetWs.getRow(r);
    const tgtPart = extractPrimitiveCellValue(row.getCell(tgtPartIdx).value).display.trim();
    const tgtAlt = tgtAltIdx ? extractPrimitiveCellValue(row.getCell(tgtAltIdx).value).display.trim() : '';
    const tgtLine = tgtLineIdx ? extractPrimitiveCellValue(row.getCell(tgtLineIdx).value).display.trim() : '';

    if (!tgtPart && !tgtAlt) continue;
    if (tgtPart.toLowerCase().startsWith('total') || tgtPart.toLowerCase().includes('grand total')) continue;

    for (const setCfg of config.targetSets) {
      const planColIdx = colLetterToNumber(setCfg.targetPlanColumn);
      const actualColIdx = setCfg.targetActualColumn
        ? colLetterToNumber(setCfg.targetActualColumn)
        : null;

      const planCellObj = row.getCell(planColIdx);
      const planExtracted = extractPrimitiveCellValue(planCellObj.value);
      const actualExtracted = actualColIdx
        ? extractPrimitiveCellValue(row.getCell(actualColIdx).value)
        : { raw: null, display: '', hasFormula: false };

      const prev = prevMap.get(`${r}:${setCfg.id}`);
      if (prev && (prev.status === 'APPROVED' || prev.status === 'SKIPPED') && prev.matchMethod === 'MANUAL') {
        matches.push({
          ...prev,
          existingPlanValue: typeof planExtracted.raw === 'boolean' ? String(planExtracted.raw) : planExtracted.raw,
          existingActualValue:
            typeof actualExtracted.raw === 'boolean' ? String(actualExtracted.raw) : actualExtracted.raw,
          targetCellHasFormula: planExtracted.hasFormula,
        });
        continue;
      }

      const effectiveTargetLine = setCfg.targetLineValue || tgtLine || '';
      const strictKey = strictNormalizePart(tgtPart);
      const strictAltKey = strictNormalizePart(tgtAlt);
      const alnumKey = alnumNormalizePart(tgtPart);
      const alnumAltKey = alnumNormalizePart(tgtAlt);

      let candidates = strictIndex.get(strictKey) || [];
      let method: MappingMatchRecord['matchMethod'] = 'EXACT';
      let baseConfidence = 100;

      if (candidates.length === 0 && strictAltKey) {
        candidates = strictIndex.get(strictAltKey) || [];
        if (candidates.length > 0) {
          method = 'ALTERNATE_PN';
          baseConfidence = 95;
        }
      }

      if (candidates.length === 0) {
        candidates = alnumIndex.get(alnumKey) || (alnumAltKey ? alnumIndex.get(alnumAltKey) || [] : []);
        if (candidates.length > 0) {
          method = 'ALNUM_FUZZY';
          baseConfidence = 88;
        }
      }

      // Narrow candidates by line if multiple sets/lines exist and line column is mapped
      let lineFiltered = candidates;
      if (candidates.length > 1 && effectiveTargetLine) {
        const sameLine = candidates.filter(
          (c) => c.line && normalizeLine(c.line) === normalizeLine(effectiveTargetLine)
        );
        if (sameLine.length > 0) {
          lineFiltered = sameLine;
        }
      }

      const planCellAddr = `${setCfg.targetPlanColumn}${r}`;
      const actualCellAddr = setCfg.targetActualColumn ? `${setCfg.targetActualColumn}${r}` : undefined;

      if (lineFiltered.length === 0) {
        matches.push({
          id: generateId('MAT'),
          targetRow: r,
          targetPartNumber: tgtPart,
          targetAlternatePartNumber: tgtAlt || undefined,
          targetLine: effectiveTargetLine || undefined,
          setId: setCfg.id,
          setLabel: setCfg.label,
          targetPlanCell: planCellAddr,
          targetActualCell: actualCellAddr,
          existingPlanValue: typeof planExtracted.raw === 'boolean' ? String(planExtracted.raw) : planExtracted.raw,
          existingActualValue:
            typeof actualExtracted.raw === 'boolean' ? String(actualExtracted.raw) : actualExtracted.raw,
          targetCellHasFormula: planExtracted.hasFormula,
          status: 'UNMATCHED',
          confidence: 0,
          matchMethod: 'NONE',
          reason: 'No matching Part Number found in Source workbook.',
          proposedQuantity: null,
          finalQuantity: null,
          candidates: [],
        });
        continue;
      }

      if (lineFiltered.length > 1) {
        matches.push({
          id: generateId('MAT'),
          targetRow: r,
          targetPartNumber: tgtPart,
          targetAlternatePartNumber: tgtAlt || undefined,
          targetLine: effectiveTargetLine || undefined,
          setId: setCfg.id,
          setLabel: setCfg.label,
          targetPlanCell: planCellAddr,
          targetActualCell: actualCellAddr,
          existingPlanValue: typeof planExtracted.raw === 'boolean' ? String(planExtracted.raw) : planExtracted.raw,
          existingActualValue:
            typeof actualExtracted.raw === 'boolean' ? String(actualExtracted.raw) : actualExtracted.raw,
          targetCellHasFormula: planExtracted.hasFormula,
          status: 'CONFLICT_DUPLICATE_SOURCE',
          confidence: 65,
          matchMethod: method,
          reason: `Duplicate Source records found (${lineFiltered.length} rows). Manual selection required; never auto-merged.`,
          proposedQuantity: null,
          finalQuantity: null,
          candidates: lineFiltered,
        });
        continue;
      }

      const chosen = lineFiltered[0];
      // Refine exact vs normalized/ERP/HF method
      if (method === 'EXACT') {
        if (chosen.partNumber.trim() === tgtPart) {
          method = 'EXACT';
          baseConfidence = 100;
        } else if (chosen.erpPartNumber && strictNormalizePart(chosen.erpPartNumber) === strictKey) {
          method = 'ERP_PART';
          baseConfidence = 98;
        } else if (chosen.hfPartNumber && strictNormalizePart(chosen.hfPartNumber) === strictKey) {
          method = 'HF_PART';
          baseConfidence = 98;
        } else if (chosen.alternatePartNumbers.some((a) => strictNormalizePart(a) === strictKey)) {
          method = 'ALTERNATE_PN';
          baseConfidence = 95;
        } else {
          method = 'NORMALIZED_EXACT';
          baseConfidence = 97;
        }
      }

      // Check production line approval and line matching
      const srcLineNorm = normalizeLine(chosen.line);
      const tgtLineNorm = normalizeLine(effectiveTargetLine);
      const lineIsUnapproved =
        config.strictLineMatch &&
        approvedLineSet.size > 0 &&
        ((srcLineNorm && !approvedLineSet.has(srcLineNorm)) ||
          (tgtLineNorm && !approvedLineSet.has(tgtLineNorm)));
      const lineMismatch = Boolean(srcLineNorm && tgtLineNorm && srcLineNorm !== tgtLineNorm);

      let status: MappingMatchRecord['status'] = 'MATCHED';
      let reason = `Matched via ${method.replace(/_/g, ' ')}`;

      if (lineIsUnapproved || lineMismatch) {
        status = 'UNAPPROVED_LINE';
        reason = lineMismatch
          ? `Production line mismatch (Source: ${chosen.line || 'None'} vs Target: ${effectiveTargetLine || 'None'}).`
          : `Unapproved production line (${chosen.line || effectiveTargetLine}). Explicit approval required.`;
      } else if (method === 'ALNUM_FUZZY') {
        status = 'AMBIGUOUS';
        reason = `Matched after stripping spaces/hyphens (${chosen.partNumber} vs ${tgtPart}). User approval required.`;
      } else if (planExtracted.hasFormula) {
        status = 'AMBIGUOUS';
        reason = `Target cell ${planCellAddr} contains a formula (=${planExtracted.formula}). Confirm before replacing.`;
      }

      matches.push({
        id: generateId('MAT'),
        targetRow: r,
        targetPartNumber: tgtPart,
        targetAlternatePartNumber: tgtAlt || undefined,
        targetLine: effectiveTargetLine || undefined,
        setId: setCfg.id,
        setLabel: setCfg.label,
        targetPlanCell: planCellAddr,
        targetActualCell: actualCellAddr,
        existingPlanValue: typeof planExtracted.raw === 'boolean' ? String(planExtracted.raw) : planExtracted.raw,
        existingActualValue:
          typeof actualExtracted.raw === 'boolean' ? String(actualExtracted.raw) : actualExtracted.raw,
        targetCellHasFormula: planExtracted.hasFormula,
        status,
        confidence: baseConfidence,
        matchMethod: method,
        reason,
        matchedSourceRow: chosen.sourceRow,
        matchedSourcePartNumber: chosen.partNumber,
        matchedSourceLine: chosen.line,
        proposedQuantity: chosen.quantity,
        finalQuantity: status === 'MATCHED' ? chosen.quantity : null,
        candidates: [chosen],
      });
    }
  }

  const summary = computeSummary(matches, []);
  return { sourceRecords, matches, summary };
}

export function computeSummary(
  matches: MappingMatchRecord[],
  formulaIssues: FormulaValidationIssue[]
): ProcessingSummary {
  let matchedCount = 0;
  let manuallyApprovedCount = 0;
  let ambiguousCount = 0;
  let conflictCount = 0;
  let unapprovedLineCount = 0;
  let unmatchedCount = 0;
  let skippedCount = 0;
  let updatedCellCount = 0;
  let preservedActualCount = 0;
  let preservedFormulaCount = 0;
  let totalPlannedQuantity = 0;
  let totalPreservedActualQuantity = 0;

  for (const m of matches) {
    if (m.status === 'MATCHED') matchedCount++;
    else if (m.status === 'APPROVED') manuallyApprovedCount++;
    else if (m.status === 'AMBIGUOUS') ambiguousCount++;
    else if (m.status === 'CONFLICT_DUPLICATE_SOURCE') conflictCount++;
    else if (m.status === 'UNAPPROVED_LINE') unapprovedLineCount++;
    else if (m.status === 'UNMATCHED') unmatchedCount++;
    else if (m.status === 'SKIPPED') skippedCount++;

    if ((m.status === 'MATCHED' || m.status === 'APPROVED') && m.finalQuantity !== null) {
      updatedCellCount++;
      totalPlannedQuantity += m.finalQuantity;
    }

    if (m.existingActualValue !== null && m.existingActualValue !== '') {
      preservedActualCount++;
      const num = parseNumericValue(m.existingActualValue);
      if (num !== null) totalPreservedActualQuantity += num;
    }

    if (m.targetCellHasFormula) preservedFormulaCount++;
  }

  return {
    totalTargetRows: matches.length,
    matchedCount,
    manuallyApprovedCount,
    ambiguousCount,
    conflictCount,
    unapprovedLineCount,
    unmatchedCount,
    skippedCount,
    updatedCellCount,
    preservedActualCount,
    preservedFormulaCount,
    totalPlannedQuantity,
    totalPreservedActualQuantity,
    formulaIssues,
  };
}

/**
 * Evaluates and validates all formulas across the Target workbook using HyperFormula
 * after applying the approved PLAN cell updates.
 */
function recalculateAndValidateWorkbook(wb: ExcelJS.Workbook): {
  formulaIssues: FormulaValidationIssue[];
  recalculatedCount: number;
} {
  const sheetsRecord: Record<string, (string | number | boolean | null)[][]> = {};

  for (const ws of wb.worksheets) {
    const maxR = Math.max(ws.rowCount || ws.actualRowCount || 1, 1);
    const maxC = Math.max(ws.columnCount || ws.actualColumnCount || 1, 1);
    const grid: (string | number | boolean | null)[][] = [];
    for (let r = 1; r <= maxR; r++) {
      const rowObj = ws.getRow(r);
      const arr: (string | number | boolean | null)[] = [];
      for (let c = 1; c <= maxC; c++) {
        const val = rowObj.getCell(c).value;
        const ex = extractPrimitiveCellValue(val);
        if (ex.hasFormula && ex.formula) {
          arr.push(ex.formula.startsWith('=') ? ex.formula : `=${ex.formula}`);
        } else {
          arr.push(ex.raw);
        }
      }
      grid.push(arr);
    }
    sheetsRecord[ws.name] = grid;
  }

  const formulaIssues: FormulaValidationIssue[] = [];
  let recalculatedCount = 0;

  try {
    const hf = HyperFormula.buildFromSheets(sheetsRecord, { licenseKey: 'gpl-v3' });
    for (const ws of wb.worksheets) {
      const sheetId = hf.getSheetId(ws.name);
      if (sheetId === undefined) continue;
      const maxR = Math.max(ws.rowCount || ws.actualRowCount || 1, 1);
      const maxC = Math.max(ws.columnCount || ws.actualColumnCount || 1, 1);
      for (let r = 1; r <= maxR; r++) {
        const rowObj = ws.getRow(r);
        for (let c = 1; c <= maxC; c++) {
          const cell = rowObj.getCell(c);
          const ex = extractPrimitiveCellValue(cell.value);
          if (!ex.hasFormula || !ex.formula) continue;
          const evaluated = hf.getCellValue({ sheet: sheetId, row: r - 1, col: c - 1 });
          if (evaluated instanceof DetailedCellError) {
            formulaIssues.push({
              sheet: ws.name,
              cell: `${numberToColLetter(c)}${r}`,
              formula: ex.formula,
              error: evaluated.value || evaluated.message || 'Formula Error',
            });
          } else if (
            typeof evaluated === 'number' ||
            typeof evaluated === 'string' ||
            typeof evaluated === 'boolean'
          ) {
            recalculatedCount++;
            cell.value = {
              formula: ex.formula.replace(/^=/, ''),
              result: evaluated,
            };
          }
        }
      }
    }
    hf.destroy();
  } catch (err) {
    console.warn('Formula recalculation warning:', err);
  }

  return { formulaIssues, recalculatedCount };
}

export async function generateUpdatedProductionSheet(
  targetUploadFileName: string,
  targetExt: '.xlsx' | '.xls',
  jobId: string,
  version: number,
  config: MappingConfiguration,
  matches: MappingMatchRecord[]
): Promise<{
  outputFileName: string;
  summary: ProcessingSummary;
}> {
  const sourceTargetPath = resolveConfinedPath(UPLOADS_DIR, targetUploadFileName);
  const wb = await loadAsExcelJSWorkbook(sourceTargetPath, targetExt);
  const ws = wb.getWorksheet(config.targetSheet) || wb.worksheets[0];

  let preservedFormulaCount = 0;
  ws.eachRow((row) => {
    row.eachCell((cell) => {
      if (extractPrimitiveCellValue(cell.value).hasFormula) {
        preservedFormulaCount++;
      }
    });
  });

  // Apply ONLY approved / matched PLAN cell updates, preserving styles, merged cells, widths, heights, ACTUALs, and formulas!
  for (const m of matches) {
    const cell = ws.getCell(m.targetPlanCell);

    if ((m.status === 'MATCHED' || m.status === 'APPROVED') && m.finalQuantity !== null) {
      // Preserve existing cell style, numFmt, border, font, fill, alignment; only update value
      cell.value = m.finalQuantity;
    } else if (
      config.highlightUnresolvedInExcel &&
      (m.status === 'UNMATCHED' ||
        m.status === 'AMBIGUOUS' ||
        m.status === 'CONFLICT_DUPLICATE_SOURCE' ||
        m.status === 'UNAPPROVED_LINE')
    ) {
      const partCell = ws.getCell(`${config.targetPartColumn}${m.targetRow}`);
      partCell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: {
          argb: m.status === 'UNMATCHED' || m.status === 'CONFLICT_DUPLICATE_SOURCE' ? 'FFFEE2E2' : 'FFFEF3C7',
        },
      };
      partCell.note = `[${m.status}] ${m.reason}`;
    }
  }

  const { formulaIssues } = recalculateAndValidateWorkbook(wb);

  const outputFileName = `${jobId}_v${version}_Production_Sheet.xlsx`;
  const outputPath = resolveConfinedPath(OUTPUTS_DIR, outputFileName);
  await wb.xlsx.writeFile(outputPath);

  const summary = computeSummary(matches, formulaIssues);
  summary.preservedFormulaCount = preservedFormulaCount;

  return { outputFileName, summary };
}

export async function generateErrorReportExcel(
  jobId: string,
  matches: MappingMatchRecord[]
): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Mapping Error Report');

  ws.columns = [
    { header: 'Job ID', key: 'jobId', width: 18 },
    { header: 'Target Row', key: 'targetRow', width: 12 },
    { header: 'Target Part Number', key: 'targetPartNumber', width: 24 },
    { header: 'Target Line', key: 'targetLine', width: 16 },
    { header: 'Plan Set / Cell', key: 'targetPlanCell', width: 20 },
    { header: 'Status', key: 'status', width: 26 },
    { header: 'Confidence (%)', key: 'confidence', width: 15 },
    { header: 'Reason / Action Required', key: 'reason', width: 54 },
  ];

  ws.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
  ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };

  const issues = matches.filter((m) => m.status !== 'MATCHED' && m.status !== 'APPROVED');
  for (const m of issues) {
    ws.addRow({
      jobId,
      targetRow: m.targetRow,
      targetPartNumber: m.targetPartNumber,
      targetLine: m.targetLine || '-',
      targetPlanCell: `${m.setLabel} (${m.targetPlanCell})`,
      status: m.status,
      confidence: m.confidence,
      reason: m.reason,
    });
  }

  const buf = await wb.xlsx.writeBuffer();
  return Buffer.from(buf);
}

/**
 * Generates a realistic pair of Sample Excel workbooks (Source Production Plan & Target Production Sheet)
 * with merged headers, formulas, preserved ACTUALs, ERP/HF/Alternate Part Numbers, and edge cases
 * so users can immediately test the entire Excel-to-Excel workflow.
 */
export async function generateSampleWorkbookPair(): Promise<{
  sourceBuffer: Buffer;
  targetBuffer: Buffer;
}> {
  // 1. Source Production Plan Workbook
  const srcWb = new ExcelJS.Workbook();
  const srcWs = srcWb.addWorksheet('Monthly Production Plan');
  srcWs.mergeCells('A1:H1');
  srcWs.getCell('A1').value = 'MASTER MONTHLY PRODUCTION PLAN (SOURCE)';
  srcWs.getCell('A1').font = { bold: true, size: 14, color: { argb: 'FFFFFFFF' } };
  srcWs.getCell('A1').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F4C81' } };
  srcWs.getCell('A1').alignment = { horizontal: 'center', vertical: 'middle' };
  srcWs.getRow(1).height = 28;

  srcWs.getRow(2).values = ['Plant: Precision Manufacturing Facility', '', '', '', '', '', 'Revision: R4', ''];
  srcWs.getRow(3).values = [
    'ERP Part Number',
    'HF Part Number',
    'Alternate Part No',
    'Part Description',
    'Production Line',
    'Quantity To be Produce',
    'Production Planned Quantity',
    'Priority',
  ];

  const srcHeaderRow = srcWs.getRow(3);
  srcHeaderRow.height = 24;
  srcHeaderRow.eachCell((c) => {
    c.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 11 };
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E293B' } };
    c.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    c.border = {
      top: { style: 'thin' },
      bottom: { style: 'thin' },
      left: { style: 'thin' },
      right: { style: 'thin' },
    };
  });

  const srcRows = [
    ['ERP-1024', 'HF-1024-A', 'ALT-1024', 'Stator Housing Bracket', 'LINE-01', 4200, 4500, 'High'],
    ['ERP-2040', 'HF-2040-B', 'ALT-2040B', 'Precision Flange Hub', 'LINE-02', 3100, 3250, 'Normal'],
    ['ERP-3088', 'HF-3088-C', '3088-TORQ', 'Torque Drive Subassembly', 'LINE-03', 5600, 5800, 'High'],
    ['ERP-4110', 'HF-4110-W', 'ALT-4110', 'Chassis Crossmember Weldment', 'LINE-04', 2950, 3100, 'Normal'],
    ['ERP-5010', 'HF-5010-S', 'ALT-5010', 'Sensor Mount Plate (Batch A)', 'LINE-01', 1800, 1900, 'Normal'],
    ['ERP-5010', 'HF-5010-S', 'ALT-5010', 'Sensor Mount Plate (Batch B)', 'LINE-01', 900, 950, 'Low'],
    ['ERP-6022', 'HF-6022-D', 'ALT-6022', 'Hydraulic Valve Manifold', 'LINE-02', 2400, 2500, 'High'],
  ];

  srcRows.forEach((rData, idx) => {
    const r = srcWs.getRow(4 + idx);
    r.values = rData;
    r.height = 20;
    r.eachCell((c, colNum) => {
      c.border = {
        top: { style: 'thin', color: { argb: 'FFCBD5E1' } },
        bottom: { style: 'thin', color: { argb: 'FFCBD5E1' } },
        left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
        right: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      };
      if (colNum === 6 || colNum === 7) {
        c.numFmt = '#,##0';
        c.alignment = { horizontal: 'right', vertical: 'middle' };
      } else {
        c.alignment = { horizontal: 'left', vertical: 'middle' };
      }
    });
  });

  const srcTotalRow = srcWs.getRow(11);
  srcTotalRow.values = ['TOTAL', '', '', '', '', { formula: 'SUM(F4:F10)' }, { formula: 'SUM(G4:G10)' }, ''];
  srcTotalRow.font = { bold: true };
  srcTotalRow.getCell(6).numFmt = '#,##0';
  srcTotalRow.getCell(7).numFmt = '#,##0';

  [18, 18, 18, 28, 16, 22, 24, 12].forEach((w, i) => {
    srcWs.getColumn(i + 1).width = w;
  });

  // 2. Target Production Sheet Workbook (Preserved Template with Formulas, Merged Headers, Existing ACTUALs)
  const tgtWb = new ExcelJS.Workbook();
  const tgtWs = tgtWb.addWorksheet('Production Control Sheet');

  tgtWs.mergeCells('A1:G1');
  tgtWs.getCell('A1').value = 'DAILY & MONTHLY PRODUCTION CONTROL SHEET (TARGET)';
  tgtWs.getCell('A1').font = { bold: true, size: 14, color: { argb: 'FFFFFFFF' } };
  tgtWs.getCell('A1').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
  tgtWs.getCell('A1').alignment = { horizontal: 'center', vertical: 'middle' };
  tgtWs.getRow(1).height = 30;

  tgtWs.mergeCells('A2:D2');
  tgtWs.getCell('A2').value = 'Part & Line Identification';
  tgtWs.getCell('A2').font = { bold: true, color: { argb: 'FF1E293B' } };
  tgtWs.getCell('A2').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } };
  tgtWs.getCell('A2').alignment = { horizontal: 'center', vertical: 'middle' };

  tgtWs.mergeCells('E2:G2');
  tgtWs.getCell('E2').value = 'Production Targets & Variance';
  tgtWs.getCell('E2').font = { bold: true, color: { argb: 'FF1E293B' } };
  tgtWs.getCell('E2').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDBEAFE' } };
  tgtWs.getCell('E2').alignment = { horizontal: 'center', vertical: 'middle' };
  tgtWs.getRow(2).height = 22;

  tgtWs.getRow(3).values = [
    'Part Number',
    'Alt / ERP Code',
    'Description',
    'Production Line',
    'PLAN',
    'ACTUAL',
    'BALANCE (PLAN - ACTUAL)',
  ];
  const tgtHeader = tgtWs.getRow(3);
  tgtHeader.height = 24;
  tgtHeader.eachCell((c) => {
    c.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 11 };
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF334155' } };
    c.alignment = { horizontal: 'center', vertical: 'middle' };
    c.border = {
      top: { style: 'thin' },
      bottom: { style: 'thin' },
      left: { style: 'thin' },
      right: { style: 'thin' },
    };
  });

  const tgtRows = [
    ['HF-1024-A', 'ERP-1024', 'Stator Housing Bracket', 'LINE-01', 0, 1850],
    ['HF2040B', 'ALT-2040B', 'Precision Flange Hub (No Hyphens)', 'LINE-02', 0, 1120],
    ['3088-TORQ', 'ERP-3088', 'Torque Drive Subassembly (Alt PN)', 'LINE-03', 0, 2400],
    ['HF-4110-W', 'ERP-4110', 'Chassis Crossmember Weldment', 'LINE-04', 0, 980],
    ['HF-5010-S', 'ERP-5010', 'Sensor Mount Plate (Duplicate Conflict)', 'LINE-01', 0, 640],
    ['HF-6022-D', 'ERP-6022', 'Hydraulic Valve Manifold', 'LINE-05-UNAPPROVED', 0, 410],
    ['HF-9999-X', '', 'Legacy Cover Plate (Unmatched)', 'LINE-01', 0, 150],
  ];

  tgtRows.forEach((rData, idx) => {
    const rNum = 4 + idx;
    const r = tgtWs.getRow(rNum);
    r.values = [
      rData[0],
      rData[1],
      rData[2],
      rData[3],
      rData[4],
      rData[5],
      { formula: `E${rNum}-F${rNum}`, result: Number(rData[4]) - Number(rData[5]) },
    ];
    r.height = 22;
    r.eachCell((c, colNum) => {
      c.border = {
        top: { style: 'thin', color: { argb: 'FFCBD5E1' } },
        bottom: { style: 'thin', color: { argb: 'FFCBD5E1' } },
        left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
        right: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      };
      if (colNum >= 5) {
        c.numFmt = '#,##0';
        c.alignment = { horizontal: 'right', vertical: 'middle' };
      } else {
        c.alignment = { horizontal: 'left', vertical: 'middle' };
      }
      if (colNum === 5) {
        c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEFF6FF' } };
      }
      if (colNum === 6) {
        c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF0FDF4' } };
      }
    });
  });

  const tgtTotalRow = tgtWs.getRow(11);
  tgtTotalRow.height = 24;
  tgtTotalRow.values = [
    'GRAND TOTAL',
    '',
    '',
    '',
    { formula: 'SUM(E4:E10)', result: 0 },
    { formula: 'SUM(F4:F10)', result: 7550 },
    { formula: 'SUM(G4:G10)', result: -7550 },
  ];
  tgtTotalRow.eachCell((c, colNum) => {
    c.font = { bold: true };
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
    c.border = {
      top: { style: 'medium' },
      bottom: { style: 'double' },
      left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      right: { style: 'thin', color: { argb: 'FFCBD5E1' } },
    };
    if (colNum >= 5) {
      c.numFmt = '#,##0';
      c.alignment = { horizontal: 'right', vertical: 'middle' };
    }
  });

  [18, 16, 36, 22, 16, 16, 24].forEach((w, i) => {
    tgtWs.getColumn(i + 1).width = w;
  });

  const sourceBuffer = Buffer.from(await srcWb.xlsx.writeBuffer());
  const targetBuffer = Buffer.from(await tgtWb.xlsx.writeBuffer());
  return { sourceBuffer, targetBuffer };
}
