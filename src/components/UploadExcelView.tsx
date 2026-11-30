import React, { useEffect, useState } from 'react';
import {
  Upload,
  FileSpreadsheet,
  CheckCircle2,
  AlertTriangle,
  Download,
  ArrowRight,
} from 'lucide-react';
import { apiRequest, downloadAuthenticatedFile } from '../lib/api.ts';
import type { MappingJob, MappingProfile, SheetMetadata, UploadedWorkbook, UserRole } from '../types/production.ts';

interface UploadExcelViewProps {
  userRole: UserRole;
  onJobCreated: (jobId: string) => void;
}

export const UploadExcelView: React.FC<UploadExcelViewProps> = ({ userRole, onJobCreated }) => {
  const [uploads, setUploads] = useState<UploadedWorkbook[]>([]);
  const [profiles, setProfiles] = useState<MappingProfile[]>([]);
  const [sourceUpload, setSourceUpload] = useState<UploadedWorkbook | null>(null);
  const [targetUpload, setTargetUpload] = useState<UploadedWorkbook | null>(null);
  const [sourceSheet, setSourceSheet] = useState('');
  const [targetSheet, setTargetSheet] = useState('');
  const [previewTarget, setPreviewTarget] = useState<'source' | 'target'>('source');
  const [jobTitle, setJobTitle] = useState('');
  const [selectedProfileId, setSelectedProfileId] = useState('');

  const [uploadingKind, setUploadingKind] = useState<'source' | 'target' | null>(null);
  const [creatingJob, setCreatingJob] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const canUpload = userRole === 'Admin' || userRole === 'Production Manager' || userRole === 'Supervisor';

  const loadExisting = async () => {
    try {
      const [uRes, jRes] = await Promise.all([
        apiRequest<{ uploads: UploadedWorkbook[] }>('/api/uploads'),
        apiRequest<{ profiles: MappingProfile[] }>('/api/jobs'),
      ]);
      setUploads(uRes.uploads);
      setProfiles(jRes.profiles || []);

      const latestSrc = uRes.uploads.find((u) => u.kind === 'source');
      const latestTgt = uRes.uploads.find((u) => u.kind === 'target');
      if (latestSrc && !sourceUpload) {
        setSourceUpload(latestSrc);
        setSourceSheet(latestSrc.sheets[0]?.name || '');
      }
      if (latestTgt && !targetUpload) {
        setTargetUpload(latestTgt);
        setTargetSheet(latestTgt.sheets[0]?.name || '');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load uploads.');
    }
  };

  useEffect(() => {
    loadExisting();
  }, []);

  const handleFileUpload = async (kind: 'source' | 'target', file: File) => {
    setError(null);
    setStatusMsg(null);
    setUploadingKind(kind);
    try {
      const formData = new FormData();
      formData.append('file', file);
      formData.append('kind', kind);

      const res = await apiRequest<{ upload: UploadedWorkbook }>('/api/uploads', {
        method: 'POST',
        body: formData,
      });

      if (kind === 'source') {
        setSourceUpload(res.upload);
        setSourceSheet(res.upload.sheets[0]?.name || '');
        setPreviewTarget('source');
      } else {
        setTargetUpload(res.upload);
        setTargetSheet(res.upload.sheets[0]?.name || '');
        setPreviewTarget('target');
      }
      setUploads((prev) => [res.upload, ...prev]);
      setStatusMsg(`Uploaded and validated ${res.upload.originalName} (${res.upload.sheets.length} sheet(s)).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed.');
    } finally {
      setUploadingKind(null);
    }
  };

  const handleCreateJob = async () => {
    if (!sourceUpload || !targetUpload) return;
    setError(null);
    setCreatingJob(true);
    try {
      const res = await apiRequest<{ job: MappingJob }>('/api/jobs', {
        method: 'POST',
        body: JSON.stringify({
          sourceUploadId: sourceUpload.id,
          targetUploadId: targetUpload.id,
          sourceSheet,
          targetSheet,
          title: jobTitle.trim() || undefined,
          profileId: selectedProfileId || undefined,
        }),
      });
      onJobCreated(res.job.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to analyze workbooks.');
    } finally {
      setCreatingJob(false);
    }
  };

  const activePreviewUpload = previewTarget === 'source' ? sourceUpload : targetUpload;
  const activePreviewSheetName = previewTarget === 'source' ? sourceSheet : targetSheet;
  const activeSheetMeta: SheetMetadata | undefined =
    activePreviewUpload?.sheets.find((s) => s.name === activePreviewSheetName) ||
    activePreviewUpload?.sheets[0];

  const sourceUploadsList = uploads.filter((u) => u.kind === 'source');
  const targetUploadsList = uploads.filter((u) => u.kind === 'target');

  return (
    <div className="space-y-6">
      {/* Top Action / Sample Pair Banner */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold text-slate-900">
            Upload Source Plan & Target Production Sheet
          </h2>
          <p className="text-xs text-slate-500 mt-1">
            Supports .xlsx and .xls workbooks. Originals are stored immutably and never overwritten.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() =>
              downloadAuthenticatedFile('/api/samples/source', 'Sample_Production_Plan_Source.xlsx')
            }
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-300 rounded-lg whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Sample Source (.xlsx)</span>
          </button>
          <button
            type="button"
            onClick={() =>
              downloadAuthenticatedFile('/api/samples/target', 'Sample_Production_Sheet_Target.xlsx')
            }
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-300 rounded-lg whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Sample Target (.xlsx)</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700">
          {error}
        </div>
      )}
      {statusMsg && (
        <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-800">
          {statusMsg}
        </div>
      )}

      {/* Dual Independent Upload Cards */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Source Upload */}
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">1. Production Plan Excel (Source)</h3>
              <p className="text-xs text-slate-500">Contains ERP / HF / Alternate Part Numbers & planned quantities</p>
            </div>
            {sourceUpload && (
              <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700">
                <CheckCircle2 className="w-4 h-4" />
                <span>Ready</span>
              </span>
            )}
          </div>

          {canUpload && (
            <label className="block border-2 border-dashed border-slate-300 hover:border-blue-600 rounded-lg p-5 text-center cursor-pointer transition-colors bg-slate-50/50">
              <input
                type="file"
                accept=".xlsx,.xls"
                className="hidden"
                disabled={uploadingKind === 'source'}
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) handleFileUpload('source', f);
                  e.target.value = '';
                }}
              />
              <Upload className="w-6 h-6 text-blue-700 mx-auto mb-2" />
              <div className="text-sm font-medium text-slate-900">
                {uploadingKind === 'source' ? 'Validating & Inspecting...' : 'Select Source Workbook (.xlsx / .xls)'}
              </div>
              <div className="text-xs text-slate-500 mt-0.5">Max 25 MB · Preserves immutable copy</div>
            </label>
          )}

          {sourceUploadsList.length > 0 && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Active Source File</label>
                <select
                  value={sourceUpload?.id || ''}
                  onChange={(e) => {
                    const found = sourceUploadsList.find((u) => u.id === e.target.value) || null;
                    setSourceUpload(found);
                    setSourceSheet(found?.sheets[0]?.name || '');
                    setPreviewTarget('source');
                  }}
                  className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white text-slate-900"
                >
                  {sourceUploadsList.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.originalName} ({u.id})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Source Sheet</label>
                <select
                  value={sourceSheet}
                  onChange={(e) => {
                    setSourceSheet(e.target.value);
                    setPreviewTarget('source');
                  }}
                  className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white text-slate-900"
                >
                  {(sourceUpload?.sheets || []).map((s) => (
                    <option key={s.name} value={s.name}>
                      {s.name} ({s.rowCount} rows)
                    </option>
                  ))}
                </select>
              </div>
            </div>
          )}

          {sourceUpload && (
            <div className="text-xs text-slate-600 flex flex-wrap items-center gap-2 pt-1 border-t border-slate-100">
              <span className="font-mono">{sourceUpload.id}</span>
              <span aria-hidden="true">·</span>
              <span>{(sourceUpload.fileSize / 1024).toFixed(1)} KB</span>
              <span aria-hidden="true">·</span>
              <span>
                Header Row {sourceUpload.sheets.find((s) => s.name === sourceSheet)?.detectedHeaderRow || 1}
              </span>
              <span aria-hidden="true">·</span>
              <span>
                Range R{sourceUpload.sheets.find((s) => s.name === sourceSheet)?.detectedDataStartRow || 2}–R
                {sourceUpload.sheets.find((s) => s.name === sourceSheet)?.detectedDataEndRow || 2}
              </span>
            </div>
          )}
        </div>

        {/* Target Upload */}
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">2. Production Sheet Excel (Target)</h3>
              <p className="text-xs text-slate-500">
                Layout, formulas, merged cells, and ACTUAL values are preserved
              </p>
            </div>
            {targetUpload && (
              <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700">
                <CheckCircle2 className="w-4 h-4" />
                <span>Ready</span>
              </span>
            )}
          </div>

          {canUpload && (
            <label className="block border-2 border-dashed border-slate-300 hover:border-blue-600 rounded-lg p-5 text-center cursor-pointer transition-colors bg-slate-50/50">
              <input
                type="file"
                accept=".xlsx,.xls"
                className="hidden"
                disabled={uploadingKind === 'target'}
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) handleFileUpload('target', f);
                  e.target.value = '';
                }}
              />
              <FileSpreadsheet className="w-6 h-6 text-blue-700 mx-auto mb-2" />
              <div className="text-sm font-medium text-slate-900">
                {uploadingKind === 'target' ? 'Validating & Inspecting...' : 'Select Target Workbook (.xlsx / .xls)'}
              </div>
              <div className="text-xs text-slate-500 mt-0.5">Max 25 MB · Preserves styles & formulas</div>
            </label>
          )}

          {targetUploadsList.length > 0 && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Active Target File</label>
                <select
                  value={targetUpload?.id || ''}
                  onChange={(e) => {
                    const found = targetUploadsList.find((u) => u.id === e.target.value) || null;
                    setTargetUpload(found);
                    setTargetSheet(found?.sheets[0]?.name || '');
                    setPreviewTarget('target');
                  }}
                  className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white text-slate-900"
                >
                  {targetUploadsList.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.originalName} ({u.id})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Target Sheet</label>
                <select
                  value={targetSheet}
                  onChange={(e) => {
                    setTargetSheet(e.target.value);
                    setPreviewTarget('target');
                  }}
                  className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white text-slate-900"
                >
                  {(targetUpload?.sheets || []).map((s) => (
                    <option key={s.name} value={s.name}>
                      {s.name} ({s.rowCount} rows)
                    </option>
                  ))}
                </select>
              </div>
            </div>
          )}

          {targetUpload && (
            <div className="text-xs text-slate-600 flex flex-wrap items-center gap-2 pt-1 border-t border-slate-100">
              <span className="font-mono">{targetUpload.id}</span>
              <span aria-hidden="true">·</span>
              <span>
                {targetUpload.sheets.find((s) => s.name === targetSheet)?.mergedCellCount || 0} merged regions
              </span>
              <span aria-hidden="true">·</span>
              <span>
                {targetUpload.sheets.find((s) => s.name === targetSheet)?.formulaCount || 0} formulas detected
              </span>
            </div>
          )}
        </div>
      </div>

      {/* Create Mapping Job Bar */}
      {sourceUpload && targetUpload && (
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-end">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Processing Job Title (Optional)
              </label>
              <input
                type="text"
                value={jobTitle}
                onChange={(e) => setJobTitle(e.target.value)}
                placeholder={`${targetUpload.originalName.replace(/\.(xlsx|xls)$/i, '')} Automation`}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Mapping Profile Template
              </label>
              <select
                value={selectedProfileId}
                onChange={(e) => setSelectedProfileId(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                <option value="">Auto-Detect Columns & Part Numbers</option>
                {profiles.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex justify-end">
              <button
                type="button"
                disabled={creatingJob || !canUpload}
                onClick={handleCreateJob}
                className="w-full md:w-auto inline-flex items-center justify-center gap-2 px-5 py-2.5 bg-blue-700 hover:bg-blue-800 disabled:opacity-50 text-white text-sm font-medium rounded-lg transition-colors whitespace-nowrap"
              >
                <span>{creatingJob ? 'Analyzing Workbooks...' : 'Analyze & Open Data Mapping'}</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Excel Workbook Preview Grid */}
      {activePreviewUpload && activeSheetMeta && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                <button
                  type="button"
                  disabled={!sourceUpload}
                  onClick={() => setPreviewTarget('source')}
                  className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    previewTarget === 'source'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Source Preview
                </button>
                <button
                  type="button"
                  disabled={!targetUpload}
                  onClick={() => setPreviewTarget('target')}
                  className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    previewTarget === 'target'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Target Preview
                </button>
              </div>
              <div className="text-xs text-slate-600">
                <span className="font-medium text-slate-900">{activePreviewUpload.originalName}</span>
                <span className="mx-1.5">·</span>
                <span>Sheet: {activeSheetMeta.name}</span>
                <span className="mx-1.5">·</span>
                <span>Detected Header: Row {activeSheetMeta.detectedHeaderRow}</span>
              </div>
            </div>

            {activePreviewUpload.validationMessages.length > 0 && (
              <div className="inline-flex items-center gap-1.5 text-xs text-amber-700 font-medium">
                <AlertTriangle className="w-4 h-4" />
                <span>{activePreviewUpload.validationMessages[0]}</span>
              </div>
            )}
          </div>

          <div className="overflow-x-auto max-h-[420px]">
            <table className="w-full text-xs border-collapse">
              <thead className="bg-slate-100 sticky top-0 z-10 border-b border-slate-200">
                <tr>
                  <th className="py-1.5 px-2.5 text-center font-mono text-slate-500 border-r border-slate-200 w-12">
                    Row
                  </th>
                  {activeSheetMeta.headers.map((h) => (
                    <th
                      key={h.colIndex}
                      className="py-1.5 px-3 text-center font-mono font-semibold text-slate-600 border-r border-slate-200 min-w-[110px]"
                    >
                      {h.colLetter}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {activeSheetMeta.previewRows.map((row) => {
                  const isHeader = row.rowNumber === activeSheetMeta.detectedHeaderRow;
                  return (
                    <tr
                      key={row.rowNumber}
                      className={isHeader ? 'bg-blue-50/70 font-semibold' : 'hover:bg-slate-50'}
                    >
                      <td className="py-1.5 px-2.5 text-center font-mono text-slate-500 bg-slate-50 border-r border-slate-200 tabular-nums">
                        {row.rowNumber}
                      </td>
                      {row.cells.map((cell) => (
                        <td
                          key={cell.address}
                          title={cell.hasFormula ? `Formula: =${cell.formula}` : cell.address}
                          className={`py-1.5 px-3 border-r border-slate-100 whitespace-nowrap max-w-[220px] truncate ${
                            cell.hasFormula
                              ? 'bg-emerald-50/50 text-emerald-900 font-mono'
                              : typeof cell.value === 'number'
                                ? 'text-right font-mono tabular-nums text-slate-900'
                                : 'text-left text-slate-800'
                          }`}
                        >
                          {cell.displayValue}
                          {cell.hasFormula && (
                            <span className="ml-1.5 text-[10px] text-emerald-700 font-mono">
                              fx
                            </span>
                          )}
                        </td>
                      ))}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
