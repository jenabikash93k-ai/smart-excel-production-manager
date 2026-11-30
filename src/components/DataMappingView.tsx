import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  AlertTriangle,
  XCircle,
  RefreshCw,
  Save,
  Download,
  FileCheck2,
  SlidersHorizontal,
  Plus,
  Trash2,
  Eye,
  CalendarPlus,
} from 'lucide-react';
import { apiRequest, downloadAuthenticatedFile } from '../lib/api.ts';
import type {
  MappingConfiguration,
  MappingJob,
  MappingMatchRecord,
  MappingProfile,
  UploadedWorkbook,
  UserRole,
} from '../types/production.ts';

interface DataMappingViewProps {
  userRole: UserRole;
  activeJobId: string | null;
  onSelectJob: (jobId: string) => void;
  onNavigate: (tab: string) => void;
}

export const DataMappingView: React.FC<DataMappingViewProps> = ({
  userRole,
  activeJobId,
  onSelectJob,
  onNavigate,
}) => {
  const [jobs, setJobs] = useState<MappingJob[]>([]);
  const [profiles, setProfiles] = useState<MappingProfile[]>([]);
  const [job, setJob] = useState<MappingJob | null>(null);
  const [sourceUpload, setSourceUpload] = useState<UploadedWorkbook | null>(null);
  const [targetUpload, setTargetUpload] = useState<UploadedWorkbook | null>(null);
  const [config, setConfig] = useState<MappingConfiguration | null>(null);

  const [filterTab, setFilterTab] = useState<'all' | 'matched' | 'review' | 'approved' | 'skipped'>('all');
  const [showConfigPanel, setShowConfigPanel] = useState(true);
  const [showPreviewModal, setShowPreviewModal] = useState(false);
  const [editingMatch, setEditingMatch] = useState<MappingMatchRecord | null>(null);
  const [manualSourceRow, setManualSourceRow] = useState<string>('');
  const [manualCustomQty, setManualCustomQty] = useState<string>('');
  const [manualLine, setManualLine] = useState<string>('');

  const [profileName, setProfileName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const canEdit = userRole === 'Admin' || userRole === 'Production Manager' || userRole === 'Supervisor';
  const canApproveBatch = userRole === 'Admin' || userRole === 'Production Manager';

  const fetchJobsList = async () => {
    const res = await apiRequest<{ jobs: MappingJob[]; profiles: MappingProfile[] }>('/api/jobs');
    setJobs(res.jobs);
    setProfiles(res.profiles);
    if (!activeJobId && res.jobs.length > 0) {
      onSelectJob(res.jobs[0].id);
    }
  };

  const fetchJobDetail = async (id: string) => {
    try {
      const res = await apiRequest<{
        job: MappingJob;
        sourceUpload: UploadedWorkbook;
        targetUpload: UploadedWorkbook;
      }>(`/api/jobs/${id}`);
      setJob(res.job);
      setSourceUpload(res.sourceUpload);
      setTargetUpload(res.targetUpload);
      setConfig(res.job.config);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load job details.');
    }
  };

  useEffect(() => {
    fetchJobsList().catch((err) => setError(err instanceof Error ? err.message : 'Failed to load jobs.'));
  }, []);

  useEffect(() => {
    if (activeJobId) {
      fetchJobDetail(activeJobId);
    }
  }, [activeJobId]);

  const handleReanalyze = async () => {
    if (!job || !config) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiRequest<{ job: MappingJob }>(`/api/jobs/${job.id}/analyze`, {
        method: 'POST',
        body: JSON.stringify({ config, keepManualEdits: false }),
      });
      setJob(res.job);
      setConfig(res.job.config);
      setNotice('Mapping re-analyzed with updated column configuration.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Re-analysis failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveProfile = async () => {
    if (!config || !profileName.trim()) return;
    setError(null);
    try {
      const res = await apiRequest<{ profile: MappingProfile }>('/api/mapping-profiles', {
        method: 'POST',
        body: JSON.stringify({
          name: profileName.trim(),
          description: `Source: ${config.sourceQuantityLabel} -> Target: ${config.targetSets.map((s) => s.label).join(', ')}`,
          config,
        }),
      });
      setProfiles((prev) => [res.profile, ...prev]);
      setProfileName('');
      setNotice(`Saved reusable mapping configuration "${res.profile.name}".`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save mapping configuration.');
    }
  };

  const handleApproveBatch = async () => {
    if (!job) return;
    setBusy(true);
    setError(null);
    try {
      const res = await apiRequest<{ job: MappingJob }>(`/api/jobs/${job.id}/approve-batch`, {
        method: 'POST',
      });
      setJob(res.job);
      setNotice('All exact/normalized matched rows approved.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Batch approval failed.');
    } finally {
      setBusy(false);
    }
  };

  const openResolutionModal = (m: MappingMatchRecord) => {
    setEditingMatch(m);
    const defaultCandidate = m.matchedSourceRow || m.candidates[0]?.sourceRow;
    setManualSourceRow(defaultCandidate ? String(defaultCandidate) : '');
    setManualCustomQty(
      m.finalQuantity !== null
        ? String(m.finalQuantity)
        : m.proposedQuantity !== null
          ? String(m.proposedQuantity)
          : ''
    );
    setManualLine(m.matchedSourceLine || m.targetLine || '');
  };

  const handleResolveRow = async (action: 'APPROVE' | 'MANUAL_MAP' | 'SKIP') => {
    if (!job || !editingMatch) return;
    setBusy(true);
    setError(null);
    try {
      const parsedQty = manualCustomQty.trim() !== '' ? Number(manualCustomQty) : undefined;
      const parsedRow = manualSourceRow ? Number(manualSourceRow) : undefined;
      const res = await apiRequest<{ job: MappingJob }>(
        `/api/jobs/${job.id}/matches/${editingMatch.id}`,
        {
          method: 'PATCH',
          body: JSON.stringify({
            action,
            sourceRow: parsedRow,
            customQuantity: parsedQty,
            approvedLine: manualLine.trim() || undefined,
          }),
        }
      );
      setJob(res.job);
      setEditingMatch(null);
      setNotice(`Updated Target Row ${editingMatch.targetRow} (${editingMatch.targetPartNumber}).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to resolve mapping row.');
    } finally {
      setBusy(false);
    }
  };

  const handleQuickApproveOrSkip = async (m: MappingMatchRecord, action: 'APPROVE' | 'SKIP') => {
    if (!job) return;
    setBusy(true);
    setError(null);
    try {
      const res = await apiRequest<{ job: MappingJob }>(`/api/jobs/${job.id}/matches/${m.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          action,
          sourceRow: m.matchedSourceRow,
          customQuantity: m.proposedQuantity ?? undefined,
          approvedLine: m.matchedSourceLine || m.targetLine,
        }),
      });
      setJob(res.job);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Row update failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleGenerateExcel = async () => {
    if (!job) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiRequest<{ job: MappingJob }>(`/api/jobs/${job.id}/generate`, {
        method: 'POST',
      });
      setJob(res.job);
      setNotice(
        `Generated ${res.job.outputs[0]?.fileName}. ${res.job.summary.updatedCellCount} PLAN cells updated, ${res.job.summary.preservedActualCount} ACTUAL cells preserved, ${res.job.summary.preservedFormulaCount} formulas validated.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Generation failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleSyncToPlanning = async () => {
    if (!job) return;
    setBusy(true);
    setError(null);
    try {
      const month = new Date().toISOString().slice(0, 7);
      const res = await apiRequest<{ syncedCount: number; month: string }>(
        `/api/jobs/${job.id}/sync-to-planning`,
        {
          method: 'POST',
          body: JSON.stringify({ month }),
        }
      );
      setNotice(`Synced ${res.syncedCount} approved items to Monthly Production Planning (${res.month}).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sync to planning failed.');
    } finally {
      setBusy(false);
    }
  };

  if (!job || !config) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-10 text-center">
        <SlidersHorizontal className="w-10 h-10 text-slate-400 mx-auto mb-3" />
        <h3 className="text-base font-semibold text-slate-900">No Mapping Job Selected</h3>
        <p className="text-sm text-slate-500 mt-1">
          Upload a Source Production Plan and Target Production Sheet to begin automated mapping.
        </p>
        <button
          type="button"
          onClick={() => onNavigate('upload')}
          className="mt-4 px-4 py-2 bg-blue-700 hover:bg-blue-800 text-white text-sm font-medium rounded-lg"
        >
          Go to Upload Excel
        </button>
      </div>
    );
  }

  const sourceSheetMeta =
    sourceUpload?.sheets.find((s) => s.name === config.sourceSheet) || sourceUpload?.sheets[0];
  const targetSheetMeta =
    targetUpload?.sheets.find((s) => s.name === config.targetSheet) || targetUpload?.sheets[0];

  const srcHeaders = sourceSheetMeta?.headers || [];
  const tgtHeaders = targetSheetMeta?.headers || [];

  const filteredMatches = job.matches.filter((m) => {
    if (filterTab === 'matched') return m.status === 'MATCHED';
    if (filterTab === 'approved') return m.status === 'APPROVED';
    if (filterTab === 'skipped') return m.status === 'SKIPPED';
    if (filterTab === 'review') {
      return (
        m.status === 'AMBIGUOUS' ||
        m.status === 'CONFLICT_DUPLICATE_SOURCE' ||
        m.status === 'UNAPPROVED_LINE' ||
        m.status === 'UNMATCHED'
      );
    }
    return true;
  });

  const reviewCount =
    job.summary.ambiguousCount +
    job.summary.conflictCount +
    job.summary.unapprovedLineCount +
    job.summary.unmatchedCount;

  const latestOutput = job.outputs[0];

  return (
    <div className="space-y-5">
      {/* Job Selector & Actions Header */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <div>
            <label className="block text-[11px] font-medium text-slate-500">Active Job</label>
            <select
              value={job.id}
              onChange={(e) => onSelectJob(e.target.value)}
              className="mt-0.5 px-3 py-1.5 text-sm font-medium border border-slate-300 rounded-lg bg-white text-slate-900"
            >
              {jobs.map((j) => (
                <option key={j.id} value={j.id}>
                  {j.id} · {j.title}
                </option>
              ))}
            </select>
          </div>
          <div className="text-xs text-slate-500 pl-2 border-l border-slate-200">
            <div>
              Source: <span className="font-medium text-slate-800">{job.sourceFileName}</span>
            </div>
            <div>
              Target: <span className="font-medium text-slate-800">{job.targetFileName}</span>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowConfigPanel((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-300 rounded-lg whitespace-nowrap"
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            <span>{showConfigPanel ? 'Hide Column Mapping' : 'Edit Column Mapping'}</span>
          </button>

          <button
            type="button"
            onClick={() => setShowPreviewModal(true)}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-lg whitespace-nowrap"
          >
            <Eye className="w-3.5 h-3.5" />
            <span>Preview Changes</span>
          </button>

          {canApproveBatch && (
            <button
              type="button"
              disabled={busy}
              onClick={handleApproveBatch}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-800 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-lg whitespace-nowrap"
            >
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700" />
              <span>Approve Exact Matches</span>
            </button>
          )}

          {canEdit && (
            <button
              type="button"
              disabled={busy}
              onClick={handleGenerateExcel}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-lg whitespace-nowrap"
            >
              <FileCheck2 className="w-4 h-4" />
              <span>{busy ? 'Processing...' : 'Generate Production Sheet (.xlsx)'}</span>
            </button>
          )}
        </div>
      </div>

      {error && (
        <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700">
          {error}
        </div>
      )}
      {notice && (
        <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 flex flex-wrap items-center justify-between gap-3">
          <span>{notice}</span>
          {latestOutput && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  downloadAuthenticatedFile(
                    `/api/jobs/${job.id}/download?version=${latestOutput.version}`,
                    latestOutput.fileName
                  )
                }
                className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-medium rounded-lg whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Download Updated Excel (v{latestOutput.version})</span>
              </button>
              {canApproveBatch && (
                <button
                  type="button"
                  onClick={handleSyncToPlanning}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white hover:bg-slate-50 text-slate-800 border border-slate-300 text-xs font-medium rounded-lg whitespace-nowrap"
                >
                  <CalendarPlus className="w-3.5 h-3.5" />
                  <span>Sync to Monthly Planning</span>
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {/* Column Mapping Configuration Panel */}
      {showConfigPanel && (
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Source-to-Target Column & Quantity Configuration
              </h3>
              <p className="text-xs text-slate-500">
                Map ERP, HF, or Alternate Part Numbers, select the exact planned quantity column, and bind Target PLAN/ACTUAL sets.
              </p>
            </div>
            <div className="flex items-center gap-2">
              {profiles.length > 0 && (
                <select
                  defaultValue=""
                  onChange={(e) => {
                    const p = profiles.find((pr) => pr.id === e.target.value);
                    if (p) {
                      setConfig({
                        ...p.config,
                        sourceSheet: config.sourceSheet,
                        targetSheet: config.targetSheet,
                      });
                    }
                  }}
                  className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                >
                  <option value="">Load Saved Profile...</option>
                  {profiles.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              )}
              <input
                type="text"
                value={profileName}
                onChange={(e) => setProfileName(e.target.value)}
                placeholder="New template name..."
                className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg w-40"
              />
              <button
                type="button"
                disabled={!profileName.trim() || !canEdit}
                onClick={handleSaveProfile}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 disabled:opacity-40 rounded-lg whitespace-nowrap"
              >
                <Save className="w-3.5 h-3.5" />
                <span>Save Template</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Source Mapping */}
            <div className="space-y-3">
              <div className="text-xs font-semibold text-slate-800">Source Workbook Mapping ({config.sourceSheet})</div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">Primary Part Number Col</label>
                  <select
                    value={config.sourcePartColumn}
                    onChange={(e) => setConfig({ ...config, sourcePartColumn: e.target.value })}
                    className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                  >
                    {srcHeaders.map((h) => (
                      <option key={h.colLetter} value={h.colLetter}>
                        {h.colLetter}: {h.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">Quantity Column to Transfer</label>
                  <select
                    value={config.sourceQuantityColumn}
                    onChange={(e) => {
                      const lbl = srcHeaders.find((h) => h.colLetter === e.target.value)?.label || e.target.value;
                      setConfig({ ...config, sourceQuantityColumn: e.target.value, sourceQuantityLabel: lbl });
                    }}
                    className="w-full px-2.5 py-1.5 text-xs border border-blue-400 bg-blue-50/40 font-medium rounded-lg"
                  >
                    {srcHeaders.map((h) => (
                      <option key={h.colLetter} value={h.colLetter}>
                        {h.colLetter}: {h.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">ERP Part Number Col</label>
                  <select
                    value={config.sourceErpPartColumn || ''}
                    onChange={(e) =>
                      setConfig({ ...config, sourceErpPartColumn: e.target.value || undefined })
                    }
                    className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="">None</option>
                    {srcHeaders.map((h) => (
                      <option key={h.colLetter} value={h.colLetter}>
                        {h.colLetter}: {h.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">HF Part Number Col</label>
                  <select
                    value={config.sourceHfPartColumn || ''}
                    onChange={(e) =>
                      setConfig({ ...config, sourceHfPartColumn: e.target.value || undefined })
                    }
                    className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="">None</option>
                    {srcHeaders.map((h) => (
                      <option key={h.colLetter} value={h.colLetter}>
                        {h.colLetter}: {h.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">Production Line Col</label>
                  <select
                    value={config.sourceLineColumn || ''}
                    onChange={(e) =>
                      setConfig({ ...config, sourceLineColumn: e.target.value || undefined })
                    }
                    className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="">None</option>
                    {srcHeaders.map((h) => (
                      <option key={h.colLetter} value={h.colLetter}>
                        {h.colLetter}: {h.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[11px] text-slate-500 mb-1">Data Start Row</label>
                    <input
                      type="number"
                      min={1}
                      value={config.sourceDataStartRow}
                      onChange={(e) =>
                        setConfig({ ...config, sourceDataStartRow: Number(e.target.value) || 1 })
                      }
                      className="w-full px-2 py-1.5 text-xs border border-slate-300 rounded-lg font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-500 mb-1">Data End Row</label>
                    <input
                      type="number"
                      min={1}
                      value={config.sourceDataEndRow}
                      onChange={(e) =>
                        setConfig({ ...config, sourceDataEndRow: Number(e.target.value) || 1 })
                      }
                      className="w-full px-2 py-1.5 text-xs border border-slate-300 rounded-lg font-mono"
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* Target Mapping + Multiple Sets */}
            <div className="space-y-3">
              <div className="text-xs font-semibold text-slate-800">Target Workbook Mapping ({config.targetSheet})</div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">Target Part Number Col</label>
                  <select
                    value={config.targetPartColumn}
                    onChange={(e) => setConfig({ ...config, targetPartColumn: e.target.value })}
                    className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                  >
                    {tgtHeaders.map((h) => (
                      <option key={h.colLetter} value={h.colLetter}>
                        {h.colLetter}: {h.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">Target Alt Part Col</label>
                  <select
                    value={config.targetAlternatePartColumn || ''}
                    onChange={(e) =>
                      setConfig({ ...config, targetAlternatePartColumn: e.target.value || undefined })
                    }
                    className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="">None</option>
                    {tgtHeaders.map((h) => (
                      <option key={h.colLetter} value={h.colLetter}>
                        {h.colLetter}: {h.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">Target Production Line Col</label>
                  <select
                    value={config.targetLineColumn || ''}
                    onChange={(e) =>
                      setConfig({ ...config, targetLineColumn: e.target.value || undefined })
                    }
                    className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="">None</option>
                    {tgtHeaders.map((h) => (
                      <option key={h.colLetter} value={h.colLetter}>
                        {h.colLetter}: {h.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[11px] text-slate-500 mb-1">Data Start Row</label>
                    <input
                      type="number"
                      min={1}
                      value={config.targetDataStartRow}
                      onChange={(e) =>
                        setConfig({ ...config, targetDataStartRow: Number(e.target.value) || 1 })
                      }
                      className="w-full px-2 py-1.5 text-xs border border-slate-300 rounded-lg font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-500 mb-1">Data End Row</label>
                    <input
                      type="number"
                      min={1}
                      value={config.targetDataEndRow}
                      onChange={(e) =>
                        setConfig({ ...config, targetDataEndRow: Number(e.target.value) || 1 })
                      }
                      className="w-full px-2 py-1.5 text-xs border border-slate-300 rounded-lg font-mono"
                    />
                  </div>
                </div>
              </div>

              {/* Multi-Set / Multi-Line PLAN & ACTUAL columns */}
              <div className="pt-1 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-medium text-slate-600">
                    Target PLAN & Preserved ACTUAL Column Sets
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setConfig({
                        ...config,
                        targetSets: [
                          ...config.targetSets,
                          {
                            id: `SET-${config.targetSets.length + 1}`,
                            label: `Set ${config.targetSets.length + 1}`,
                            targetPlanColumn: tgtHeaders[0]?.colLetter || 'E',
                          },
                        ],
                      })
                    }
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-700 hover:text-blue-800"
                  >
                    <Plus className="w-3 h-3" />
                    <span>Add Plan Set</span>
                  </button>
                </div>

                {config.targetSets.map((setItem, sIdx) => (
                  <div key={setItem.id} className="grid grid-cols-12 gap-2 items-center">
                    <input
                      type="text"
                      value={setItem.label}
                      onChange={(e) => {
                        const next = [...config.targetSets];
                        next[sIdx] = { ...setItem, label: e.target.value };
                        setConfig({ ...config, targetSets: next });
                      }}
                      placeholder="Set Label"
                      className="col-span-4 px-2 py-1 text-xs border border-slate-300 rounded"
                    />
                    <select
                      value={setItem.targetPlanColumn}
                      onChange={(e) => {
                        const next = [...config.targetSets];
                        next[sIdx] = { ...setItem, targetPlanColumn: e.target.value };
                        setConfig({ ...config, targetSets: next });
                      }}
                      className="col-span-3 px-2 py-1 text-xs border border-blue-300 bg-blue-50/40 rounded"
                    >
                      {tgtHeaders.map((h) => (
                        <option key={h.colLetter} value={h.colLetter}>
                          PLAN {h.colLetter}: {h.label}
                        </option>
                      ))}
                    </select>
                    <select
                      value={setItem.targetActualColumn || ''}
                      onChange={(e) => {
                        const next = [...config.targetSets];
                        next[sIdx] = { ...setItem, targetActualColumn: e.target.value || undefined };
                        setConfig({ ...config, targetSets: next });
                      }}
                      className="col-span-4 px-2 py-1 text-xs border border-slate-300 rounded bg-white"
                    >
                      <option value="">No ACTUAL Col</option>
                      {tgtHeaders.map((h) => (
                        <option key={h.colLetter} value={h.colLetter}>
                          ACTUAL {h.colLetter}: {h.label}
                        </option>
                      ))}
                    </select>
                    {config.targetSets.length > 1 && (
                      <button
                        type="button"
                        onClick={() => {
                          setConfig({
                            ...config,
                            targetSets: config.targetSets.filter((_, i) => i !== sIdx),
                          });
                        }}
                        className="col-span-1 text-slate-400 hover:text-red-600 flex justify-center"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-4 pt-3 border-t border-slate-100">
            <div className="flex flex-wrap items-center gap-4 text-xs text-slate-600">
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={config.strictLineMatch}
                  onChange={(e) => setConfig({ ...config, strictLineMatch: e.target.checked })}
                  className="rounded border-slate-300 text-blue-700"
                />
                <span>Require approved production line match</span>
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={config.highlightUnresolvedInExcel}
                  onChange={(e) =>
                    setConfig({ ...config, highlightUnresolvedInExcel: e.target.checked })
                  }
                  className="rounded border-slate-300 text-blue-700"
                />
                <span>Highlight unmatched/conflicting rows in exported Excel</span>
              </label>
            </div>

            {canEdit && (
              <button
                type="button"
                disabled={busy}
                onClick={handleReanalyze}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg whitespace-nowrap"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} />
                <span>Re-Run Mapping Analysis</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Summary Bar & Download Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3">
        <div className="bg-white border border-slate-200 rounded-xl p-3.5">
          <div className="text-[11px] text-slate-500">Target Rows</div>
          <div className="text-lg font-bold font-mono tabular-nums text-slate-900 mt-0.5">
            {job.summary.totalTargetRows}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-3.5">
          <div className="text-[11px] text-slate-500">Matched</div>
          <div className="text-lg font-bold font-mono tabular-nums text-emerald-700 mt-0.5">
            {job.summary.matchedCount + job.summary.manuallyApprovedCount}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-3.5">
          <div className="text-[11px] text-slate-500">Ambiguous</div>
          <div className="text-lg font-bold font-mono tabular-nums text-amber-700 mt-0.5">
            {job.summary.ambiguousCount}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-3.5">
          <div className="text-[11px] text-slate-500">Conflicts / Line</div>
          <div className="text-lg font-bold font-mono tabular-nums text-red-700 mt-0.5">
            {job.summary.conflictCount + job.summary.unapprovedLineCount}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-3.5">
          <div className="text-[11px] text-slate-500">Unmatched</div>
          <div className="text-lg font-bold font-mono tabular-nums text-red-700 mt-0.5">
            {job.summary.unmatchedCount}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-3.5">
          <div className="text-[11px] text-slate-500">Planned Qty</div>
          <div className="text-lg font-bold font-mono tabular-nums text-blue-700 mt-0.5">
            {job.summary.totalPlannedQuantity.toLocaleString()}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-3.5">
          <div className="text-[11px] text-slate-500">Preserved ACTUAL</div>
          <div className="text-lg font-bold font-mono tabular-nums text-slate-900 mt-0.5">
            {job.summary.totalPreservedActualQuantity.toLocaleString()}
          </div>
        </div>
      </div>

      {/* Generated Versions & Error Report Bar */}
      {(latestOutput || reviewCount > 0) && (
        <div className="bg-white border border-slate-200 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs text-slate-600">
            {latestOutput ? (
              <>
                <span className="font-semibold text-slate-900">Latest Output v{latestOutput.version}:</span>{' '}
                <span className="font-mono">{latestOutput.fileName}</span>
                <span className="mx-1.5">·</span>
                <span>{latestOutput.summary.preservedFormulaCount} formulas validated</span>
                {latestOutput.summary.formulaIssues.length > 0 && (
                  <span className="ml-2 text-red-700 font-semibold">
                    ({latestOutput.summary.formulaIssues.length} formula error(s))
                  </span>
                )}
              </>
            ) : (
              <span>{reviewCount} record(s) require manual review or approval before generation.</span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {reviewCount > 0 && (
              <>
                <button
                  type="button"
                  onClick={() =>
                    downloadAuthenticatedFile(
                      `/api/jobs/${job.id}/error-report.xlsx`,
                      `${job.id}_Mapping_Error_Report.xlsx`
                    )
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-300 rounded-lg whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Error Report (.xlsx)</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    downloadAuthenticatedFile(
                      `/api/reports/pdf/mapping-error?jobId=${job.id}`,
                      `${job.id}_Mapping_Error_Report.pdf`
                    )
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-300 rounded-lg whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Error Report (.pdf)</span>
                </button>
              </>
            )}
            {latestOutput && (
              <button
                type="button"
                onClick={() =>
                  downloadAuthenticatedFile(
                    `/api/jobs/${job.id}/download?version=${latestOutput.version}`,
                    latestOutput.fileName
                  )
                }
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Download Production Sheet (.xlsx)</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Mapping Review Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
            {(
              [
                ['all', `All (${job.matches.length})`],
                ['matched', `Matched (${job.summary.matchedCount})`],
                ['review', `Needs Review (${reviewCount})`],
                ['approved', `Approved (${job.summary.manuallyApprovedCount})`],
                ['skipped', `Skipped (${job.summary.skippedCount})`],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setFilterTab(key)}
                className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  filterTab === key
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="text-xs text-slate-500">
            Source Quantity Field: <span className="font-semibold text-slate-800">{config.sourceQuantityLabel}</span>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th className="py-2.5 px-3 font-semibold">Row</th>
                <th className="py-2.5 px-3 font-semibold">Target Part No</th>
                <th className="py-2.5 px-3 font-semibold">Target Line</th>
                <th className="py-2.5 px-3 font-semibold">PLAN Cell</th>
                <th className="py-2.5 px-3 font-semibold text-right">Preserved ACTUAL</th>
                <th className="py-2.5 px-3 font-semibold">Matched Source Part</th>
                <th className="py-2.5 px-3 font-semibold text-right">Conf.</th>
                <th className="py-2.5 px-3 font-semibold">Status & Diagnosis</th>
                <th className="py-2.5 px-3 font-semibold text-right">Target Qty</th>
                {canEdit && <th className="py-2.5 px-3 font-semibold text-right">Actions</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredMatches.map((m) => {
                const isOk = m.status === 'MATCHED' || m.status === 'APPROVED';
                const isWarn = m.status === 'AMBIGUOUS' || m.status === 'UNAPPROVED_LINE';
                const isErr = m.status === 'UNMATCHED' || m.status === 'CONFLICT_DUPLICATE_SOURCE';

                return (
                  <tr key={m.id} className="hover:bg-slate-50">
                    <td className="py-2.5 px-3 font-mono text-slate-500 tabular-nums">{m.targetRow}</td>
                    <td className="py-2.5 px-3 font-mono font-medium text-slate-900">
                      {m.targetPartNumber}
                      {m.targetAlternatePartNumber && (
                        <div className="text-[11px] text-slate-400 font-normal">
                          Alt: {m.targetAlternatePartNumber}
                        </div>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-slate-700">{m.targetLine || '—'}</td>
                    <td className="py-2.5 px-3 font-mono text-blue-800 font-medium">
                      {m.targetPlanCell}
                      <div className="text-[10px] text-slate-400 font-sans">{m.setLabel}</div>
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700">
                      {m.existingActualValue !== null && m.existingActualValue !== ''
                        ? m.existingActualValue
                        : '—'}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-slate-800">
                      {m.matchedSourcePartNumber ? (
                        <div>
                          <span>{m.matchedSourcePartNumber}</span>
                          <div className="text-[10px] text-slate-400 font-sans">
                            Src Row {m.matchedSourceRow} · {m.matchedSourceLine || 'No Line'}
                          </div>
                        </div>
                      ) : (
                        <span className="text-slate-400 font-sans">Not linked</span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums font-medium">
                      {m.confidence}%
                    </td>
                    <td className="py-2.5 px-3 max-w-[260px]">
                      <div className="flex items-center gap-1.5 font-medium">
                        {isOk && <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700 shrink-0" />}
                        {isWarn && <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />}
                        {isErr && <XCircle className="w-3.5 h-3.5 text-red-600 shrink-0" />}
                        <span
                          className={
                            isOk
                              ? 'text-emerald-800'
                              : isWarn
                                ? 'text-amber-800'
                                : isErr
                                  ? 'text-red-700'
                                  : 'text-slate-600'
                          }
                        >
                          {m.status.replace(/_/g, ' ')}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-500 mt-0.5 leading-snug">{m.reason}</div>
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-slate-900">
                      {m.finalQuantity !== null ? m.finalQuantity.toLocaleString() : '—'}
                    </td>
                    {canEdit && (
                      <td className="py-2.5 px-3 text-right whitespace-nowrap space-x-1.5">
                        {m.status === 'AMBIGUOUS' && (
                          <button
                            type="button"
                            onClick={() => handleQuickApproveOrSkip(m, 'APPROVE')}
                            className="px-2 py-1 text-[11px] font-medium text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded"
                          >
                            Approve
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => openResolutionModal(m)}
                          className="px-2 py-1 text-[11px] font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded"
                        >
                          Resolve
                        </button>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Manual Resolution Modal */}
      {editingMatch && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-lg w-full p-6 space-y-4">
            <div className="flex items-start justify-between">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  Resolve Mapping — Row {editingMatch.targetRow} ({editingMatch.targetPartNumber})
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">{editingMatch.reason}</p>
              </div>
              <button
                type="button"
                onClick={() => setEditingMatch(null)}
                className="text-xs text-slate-500 hover:text-slate-900"
              >
                Close
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Select Source Part Record
                </label>
                <select
                  value={manualSourceRow}
                  onChange={(e) => {
                    setManualSourceRow(e.target.value);
                    const found = job.sourceRecords.find(
                      (sr) => sr.sourceRow === Number(e.target.value)
                    );
                    if (found) {
                      setManualCustomQty(String(found.quantity));
                      if (found.line) setManualLine(found.line);
                    }
                  }}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                >
                  <option value="">-- Choose Source Record --</option>
                  {editingMatch.candidates.length > 0 && (
                    <optgroup label="Detected Candidates">
                      {editingMatch.candidates.map((c) => (
                        <option key={`cand-${c.sourceRow}`} value={c.sourceRow}>
                          Row {c.sourceRow}: {c.partNumber} · Line: {c.line || '-'} · Qty: {c.quantity}
                        </option>
                      ))}
                    </optgroup>
                  )}
                  <optgroup label="All Source Records">
                    {job.sourceRecords.map((sr) => (
                      <option key={`all-${sr.sourceRow}`} value={sr.sourceRow}>
                        Row {sr.sourceRow}: {sr.partNumber}
                        {sr.erpPartNumber ? ` / ERP:${sr.erpPartNumber}` : ''} · Line: {sr.line || '-'} · Qty: {sr.quantity}
                      </option>
                    ))}
                  </optgroup>
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Approved PLAN Quantity
                  </label>
                  <input
                    type="number"
                    value={manualCustomQty}
                    onChange={(e) => setManualCustomQty(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Approved Production Line
                  </label>
                  <input
                    type="text"
                    value={manualLine}
                    onChange={(e) => setManualLine(e.target.value)}
                    placeholder="e.g. LINE-01"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between pt-3 border-t border-slate-200">
              <button
                type="button"
                disabled={busy}
                onClick={() => handleResolveRow('SKIP')}
                className="px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg"
              >
                Exclude / Skip Row
              </button>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setEditingMatch(null)}
                  className="px-3 py-2 text-xs font-medium text-slate-600 hover:text-slate-900"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => handleResolveRow('MANUAL_MAP')}
                  className="px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg"
                >
                  Approve & Apply
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Processing Preview Modal */}
      {showPreviewModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-4xl w-full max-h-[85vh] flex flex-col">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  Pre-Export Processing Preview — {job.id}
                </h3>
                <p className="text-xs text-slate-500">
                  Target formatting, merged cells, formulas, and ACTUAL values remain intact. Only approved PLAN cells below will be updated.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowPreviewModal(false)}
                className="text-xs font-medium text-slate-600 hover:text-slate-900"
              >
                Close
              </button>
            </div>

            <div className="overflow-y-auto p-6">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="py-2 px-3">Cell</th>
                    <th className="py-2 px-3">Part Number</th>
                    <th className="py-2 px-3 text-right">Current PLAN</th>
                    <th className="py-2 px-3 text-right">New PLAN Value</th>
                    <th className="py-2 px-3 text-right">Preserved ACTUAL</th>
                    <th className="py-2 px-3">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {job.matches.map((m) => {
                    const willWrite =
                      (m.status === 'MATCHED' || m.status === 'APPROVED') && m.finalQuantity !== null;
                    return (
                      <tr key={`prev-${m.id}`}>
                        <td className="py-2 px-3 font-mono font-medium text-blue-800">{m.targetPlanCell}</td>
                        <td className="py-2 px-3 font-mono">{m.targetPartNumber}</td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-500">
                          {m.existingPlanValue ?? '—'}
                        </td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums font-semibold text-slate-900">
                          {willWrite ? m.finalQuantity?.toLocaleString() : 'Unchanged'}
                        </td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums text-emerald-700">
                          {m.existingActualValue ?? '—'} (Preserved)
                        </td>
                        <td className="py-2 px-3 text-slate-600">
                          {willWrite ? 'Write PLAN Value' : `Skip (${m.status})`}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="px-6 py-4 border-t border-slate-200 flex items-center justify-between">
              <div className="text-xs text-slate-600 tabular-nums">
                {job.summary.updatedCellCount} cell(s) ready to update · Total Planned Qty:{' '}
                <span className="font-semibold text-slate-900">
                  {job.summary.totalPlannedQuantity.toLocaleString()}
                </span>
              </div>
              {canEdit && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setShowPreviewModal(false);
                    handleGenerateExcel();
                  }}
                  className="px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg"
                >
                  Confirm & Generate Updated Excel
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
