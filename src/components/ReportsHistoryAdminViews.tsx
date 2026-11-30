import React, { useEffect, useState } from 'react';
import { Download, FileSpreadsheet, FileText, UserPlus, Save, Shield } from 'lucide-react';
import { apiRequest, downloadAuthenticatedFile } from '../lib/api.ts';
import type {
  AuditLogEntry,
  MachineAsset,
  MappingJob,
  PlantSettings,
  ProductionLine,
  UploadedWorkbook,
  UserAccount,
  UserRole,
} from '../types/production.ts';

export const ReportsView: React.FC = () => {
  const [month, setMonth] = useState(new Date().toISOString().slice(0, 7));
  const [jobs, setJobs] = useState<MappingJob[]>([]);
  const [selectedJobId, setSelectedJobId] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiRequest<{ jobs: MappingJob[] }>('/api/jobs')
      .then((res) => {
        setJobs(res.jobs);
        if (res.jobs.length > 0) setSelectedJobId(res.jobs[0].id);
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'Failed to load jobs.'));
  }, []);

  const activeJob = jobs.find((j) => j.id === selectedJobId);
  const latestOutput = activeJob?.outputs[0];

  const triggerDownload = async (url: string, filename: string) => {
    setError(null);
    try {
      await downloadAuthenticatedFile(url, filename);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Report download failed.');
    }
  };

  const pdfCards = [
    {
      id: 'monthly',
      title: 'Monthly Production Report (PDF)',
      desc: 'Part-wise monthly target, actual production, pending balance, and achievement summary.',
      url: `/api/reports/pdf/monthly?month=${month}`,
      file: `Monthly_Production_Report_${month}.pdf`,
    },
    {
      id: 'daily',
      title: 'Daily Production Report (PDF)',
      desc: 'Date and shift-level production logs including rejects, downtime, and operators.',
      url: `/api/reports/pdf/daily?month=${month}`,
      file: `Daily_Production_Report_${month}.pdf`,
    },
    {
      id: 'line',
      title: 'Line-wise Production Report (PDF)',
      desc: 'Throughput, pending quantities, and achievement percentage grouped by production line.',
      url: `/api/reports/pdf/line?month=${month}`,
      file: `Line_Production_Report_${month}.pdf`,
    },
    {
      id: 'shift',
      title: 'Shift-wise Production Report (PDF)',
      desc: '8-hour rotational shift output comparison (Shift A, Shift B, Shift C).',
      url: `/api/reports/pdf/shift?month=${month}`,
      file: `Shift_Production_Report_${month}.pdf`,
    },
    {
      id: 'pending',
      title: 'Pending Production Report (PDF)',
      desc: 'Remaining backlog, daily machine capacity, and required production days.',
      url: `/api/reports/pdf/pending?month=${month}`,
      file: `Pending_Production_Report_${month}.pdf`,
    },
    {
      id: 'mapping-error',
      title: 'Mapping Error Report (PDF)',
      desc: 'Detailed audit of unmatched Part Numbers, duplicate Source conflicts, and unapproved lines.',
      url: `/api/reports/pdf/mapping-error?month=${month}&jobId=${selectedJobId}`,
      file: `Mapping_Error_Report_${selectedJobId || month}.pdf`,
    },
  ];

  return (
    <div className="space-y-6">
      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold text-slate-900">Production & Excel Automation Reports</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Export updated Target Production Sheets in Excel and formatted manufacturing reports in PDF.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <div>
            <label className="block text-[11px] text-slate-500">Report Month</label>
            <input
              type="month"
              value={month}
              onChange={(e) => setMonth(e.target.value)}
              className="px-3 py-1.5 text-xs font-mono border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-[11px] text-slate-500">Automation Job</label>
            <select
              value={selectedJobId}
              onChange={(e) => setSelectedJobId(e.target.value)}
              className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
            >
              {jobs.length === 0 && <option value="">No Jobs Yet</option>}
              {jobs.map((j) => (
                <option key={j.id} value={j.id}>
                  {j.id} · {j.title}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {error && (
        <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700">{error}</div>
      )}

      {/* Excel Downloads */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5 flex items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <FileSpreadsheet className="w-6 h-6 text-emerald-700 shrink-0 mt-0.5" />
            <div>
              <h3 className="text-sm font-semibold text-slate-900">Updated Production Sheet (.xlsx)</h3>
              <p className="text-xs text-slate-500 mt-0.5">
                {latestOutput
                  ? `Latest version v${latestOutput.version} · ${latestOutput.summary.updatedCellCount} PLAN cells updated · Formulas & ACTUALs preserved`
                  : 'Generate a Production Sheet in Data Mapping to enable download.'}
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={!latestOutput}
            onClick={() =>
              latestOutput &&
              triggerDownload(
                `/api/jobs/${activeJob!.id}/download?version=${latestOutput.version}`,
                latestOutput.fileName
              )
            }
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-40 rounded-lg whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export Excel</span>
          </button>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5 flex items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <FileSpreadsheet className="w-6 h-6 text-amber-600 shrink-0 mt-0.5" />
            <div>
              <h3 className="text-sm font-semibold text-slate-900">Mapping Error Report (.xlsx)</h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Spreadsheet breakdown of unmatched, duplicate, and line-conflict rows for Job {selectedJobId || '—'}.
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={!activeJob}
            onClick={() =>
              activeJob &&
              triggerDownload(
                `/api/jobs/${activeJob.id}/error-report.xlsx`,
                `${activeJob.id}_Mapping_Error_Report.xlsx`
              )
            }
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-800 bg-slate-100 hover:bg-slate-200 disabled:opacity-40 border border-slate-300 rounded-lg whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export Excel</span>
          </button>
        </div>
      </div>

      {/* PDF Report Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {pdfCards.map((c) => (
          <div key={c.id} className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between gap-4">
            <div className="flex items-start gap-3">
              <FileText className="w-5 h-5 text-blue-700 shrink-0 mt-0.5" />
              <div>
                <h3 className="text-sm font-semibold text-slate-900">{c.title}</h3>
                <p className="text-xs text-slate-500 mt-1 leading-relaxed">{c.desc}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => triggerDownload(c.url, c.file)}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Download PDF</span>
            </button>
          </div>
        ))}
      </div>
    </div>
  );
};

export const UploadHistoryView: React.FC<{ onOpenJob: (jobId: string) => void }> = ({ onOpenJob }) => {
  const [uploads, setUploads] = useState<UploadedWorkbook[]>([]);
  const [jobs, setJobs] = useState<MappingJob[]>([]);

  useEffect(() => {
    Promise.all([
      apiRequest<{ uploads: UploadedWorkbook[] }>('/api/uploads'),
      apiRequest<{ jobs: MappingJob[] }>('/api/jobs'),
    ]).then(([uRes, jRes]) => {
      setUploads(uRes.uploads);
      setJobs(jRes.jobs);
    });
  }, []);

  return (
    <div className="space-y-6">
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200">
          <h3 className="text-sm font-semibold text-slate-900">Processing Jobs & Generated Versions</h3>
          <p className="text-xs text-slate-500">Complete traceability across Job IDs and generated Production Sheets</p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th className="py-2.5 px-4">Job ID</th>
                <th className="py-2.5 px-4">Source / Target Files</th>
                <th className="py-2.5 px-4">Status</th>
                <th className="py-2.5 px-4 text-right">Matched / Total</th>
                <th className="py-2.5 px-4">Created By</th>
                <th className="py-2.5 px-4 text-right">Outputs</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {jobs.map((j) => (
                <tr key={j.id} className="hover:bg-slate-50">
                  <td className="py-2.5 px-4 font-mono font-semibold text-blue-700">
                    <button type="button" onClick={() => onOpenJob(j.id)} className="hover:underline">
                      {j.id}
                    </button>
                  </td>
                  <td className="py-2.5 px-4">
                    <div className="font-medium text-slate-900">{j.sourceFileName}</div>
                    <div className="text-[11px] text-slate-500">→ {j.targetFileName}</div>
                  </td>
                  <td className="py-2.5 px-4 font-medium text-slate-800">{j.status}</td>
                  <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                    {j.summary.matchedCount + j.summary.manuallyApprovedCount} / {j.summary.totalTargetRows}
                  </td>
                  <td className="py-2.5 px-4 text-slate-600">
                    <div>{j.createdBy}</div>
                    <div className="text-[11px] text-slate-400 font-mono">{j.createdAt.slice(0, 16).replace('T', ' ')}</div>
                  </td>
                  <td className="py-2.5 px-4 text-right space-x-2">
                    {j.outputs.length === 0 ? (
                      <button
                        type="button"
                        onClick={() => onOpenJob(j.id)}
                        className="text-blue-700 hover:underline font-medium"
                      >
                        Resume Mapping
                      </button>
                    ) : (
                      j.outputs.map((out) => (
                        <button
                          key={out.version}
                          type="button"
                          onClick={() =>
                            downloadAuthenticatedFile(
                              `/api/jobs/${j.id}/download?version=${out.version}`,
                              out.fileName
                            )
                          }
                          className="inline-flex items-center gap-1 px-2.5 py-1 bg-slate-100 hover:bg-slate-200 rounded text-[11px] font-mono text-slate-800"
                        >
                          <Download className="w-3 h-3" />
                          <span>v{out.version}</span>
                        </button>
                      ))
                    )}
                  </td>
                </tr>
              ))}
              {jobs.length === 0 && (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-slate-500">
                    No processing jobs recorded yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200">
          <h3 className="text-sm font-semibold text-slate-900">Immutable Uploaded Workbooks ({uploads.length})</h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th className="py-2.5 px-4">Upload ID</th>
                <th className="py-2.5 px-4">Type</th>
                <th className="py-2.5 px-4">Filename</th>
                <th className="py-2.5 px-4">Sheets</th>
                <th className="py-2.5 px-4">Uploaded By</th>
                <th className="py-2.5 px-4">Timestamp</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {uploads.map((u) => (
                <tr key={u.id} className="hover:bg-slate-50">
                  <td className="py-2.5 px-4 font-mono text-slate-700">{u.id}</td>
                  <td className="py-2.5 px-4 uppercase font-semibold text-slate-700">{u.kind}</td>
                  <td className="py-2.5 px-4 font-medium text-slate-900">{u.originalName}</td>
                  <td className="py-2.5 px-4 text-slate-600">{u.sheets.map((s) => s.name).join(', ')}</td>
                  <td className="py-2.5 px-4 text-slate-600">{u.uploadedBy}</td>
                  <td className="py-2.5 px-4 font-mono text-slate-500">{u.uploadedAt.slice(0, 19).replace('T', ' ')}</td>
                </tr>
              ))}
              {uploads.length === 0 && (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-slate-500">
                    No files uploaded yet.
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

export const UserManagementView: React.FC<{ userRole: UserRole }> = ({ userRole }) => {
  const [users, setUsers] = useState<UserAccount[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<UserRole>('Operator');
  const [error, setError] = useState<string | null>(null);

  const isAdmin = userRole === 'Admin';
  const canView = userRole === 'Admin' || userRole === 'Production Manager';

  const loadUsers = async () => {
    try {
      if (canView) {
        const res = await apiRequest<{ users: UserAccount[]; auditLogs: AuditLogEntry[] }>('/api/users');
        setUsers(res.users);
        setAuditLogs(res.auditLogs);
      } else {
        const res = await apiRequest<{ auditLogs: AuditLogEntry[] }>('/api/audit-logs');
        setAuditLogs(res.auditLogs);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load user directory.');
    }
  };

  useEffect(() => {
    loadUsers();
  }, []);

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await apiRequest('/api/users', {
        method: 'POST',
        body: JSON.stringify({ name, email, password, role }),
      });
      setName('');
      setEmail('');
      setPassword('');
      await loadUsers();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create user.');
    }
  };

  const handleToggleUser = async (u: UserAccount, nextActive?: boolean, nextRole?: UserRole) => {
    try {
      await apiRequest(`/api/users/${u.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ active: nextActive ?? u.active, role: nextRole ?? u.role }),
      });
      await loadUsers();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update user.');
    }
  };

  return (
    <div className="space-y-6">
      {error && (
        <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700">{error}</div>
      )}

      {isAdmin && (
        <form onSubmit={handleCreateUser} className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
            <UserPlus className="w-4 h-4 text-blue-700" />
            <span>Create Team Account (Role-Based Access Control)</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end">
            <div>
              <label className="block text-xs text-slate-600 mb-1">Full Name</label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full px-3 py-1.5 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-600 mb-1">Email</label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full px-3 py-1.5 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-600 mb-1">Password (min 6 chars)</label>
              <input
                type="password"
                required
                minLength={6}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full px-3 py-1.5 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-600 mb-1">Role</label>
              <select
                value={role}
                onChange={(e) => setRole(e.target.value as UserRole)}
                className="w-full px-3 py-1.5 text-sm border border-slate-300 rounded-lg bg-white"
              >
                <option value="Admin">Admin</option>
                <option value="Production Manager">Production Manager</option>
                <option value="Supervisor">Supervisor</option>
                <option value="Operator">Operator</option>
                <option value="Viewer">Viewer</option>
              </select>
            </div>
            <button
              type="submit"
              className="py-2 px-4 bg-blue-700 hover:bg-blue-800 text-white text-xs font-medium rounded-lg whitespace-nowrap"
            >
              Add User
            </button>
          </div>
        </form>
      )}

      {canView && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 flex items-center gap-2 text-sm font-semibold text-slate-900">
            <Shield className="w-4 h-4 text-slate-600" />
            <span>Registered Users ({users.length})</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="py-2.5 px-4">Name</th>
                  <th className="py-2.5 px-4">Email</th>
                  <th className="py-2.5 px-4">Role</th>
                  <th className="py-2.5 px-4">Status</th>
                  <th className="py-2.5 px-4">Last Sign In</th>
                  {isAdmin && <th className="py-2.5 px-4 text-right">Actions</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {users.map((u) => (
                  <tr key={u.id}>
                    <td className="py-2.5 px-4 font-medium text-slate-900">{u.name}</td>
                    <td className="py-2.5 px-4 font-mono text-slate-700">{u.email}</td>
                    <td className="py-2.5 px-4">
                      {isAdmin ? (
                        <select
                          value={u.role}
                          onChange={(e) => handleToggleUser(u, undefined, e.target.value as UserRole)}
                          className="px-2 py-1 text-xs border border-slate-300 rounded bg-white"
                        >
                          <option value="Admin">Admin</option>
                          <option value="Production Manager">Production Manager</option>
                          <option value="Supervisor">Supervisor</option>
                          <option value="Operator">Operator</option>
                          <option value="Viewer">Viewer</option>
                        </select>
                      ) : (
                        u.role
                      )}
                    </td>
                    <td className="py-2.5 px-4">
                      <span className={u.active ? 'text-emerald-700 font-medium' : 'text-red-700 font-medium'}>
                        {u.active ? 'Active' : 'Suspended'}
                      </span>
                    </td>
                    <td className="py-2.5 px-4 font-mono text-slate-500">
                      {u.lastLoginAt ? u.lastLoginAt.slice(0, 16).replace('T', ' ') : '—'}
                    </td>
                    {isAdmin && (
                      <td className="py-2.5 px-4 text-right">
                        <button
                          type="button"
                          onClick={() => handleToggleUser(u, !u.active)}
                          className="text-xs font-medium text-blue-700 hover:underline"
                        >
                          {u.active ? 'Deactivate' : 'Activate'}
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 text-sm font-semibold text-slate-900">
          Activity & Security Audit Log ({auditLogs.length})
        </div>
        <div className="overflow-x-auto max-h-[380px]">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 sticky top-0">
              <tr>
                <th className="py-2 px-4">Timestamp</th>
                <th className="py-2 px-4">User</th>
                <th className="py-2 px-4">Role</th>
                <th className="py-2 px-4">Action</th>
                <th className="py-2 px-4">Entity</th>
                <th className="py-2 px-4">Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {auditLogs.map((a) => (
                <tr key={a.id} className="hover:bg-slate-50">
                  <td className="py-2 px-4 font-mono text-slate-500 whitespace-nowrap">
                    {a.timestamp.slice(0, 19).replace('T', ' ')}
                  </td>
                  <td className="py-2 px-4 text-slate-800">{a.userEmail}</td>
                  <td className="py-2 px-4 text-slate-600">{a.userRole}</td>
                  <td className="py-2 px-4 font-mono text-slate-800">{a.action}</td>
                  <td className="py-2 px-4 font-mono text-blue-700">{a.entityId}</td>
                  <td className="py-2 px-4 text-slate-600">{a.details}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};

export const SettingsView: React.FC<{ userRole: UserRole }> = ({ userRole }) => {
  const [settings, setSettings] = useState<PlantSettings | null>(null);
  const [lines, setLines] = useState<ProductionLine[]>([]);
  const [machines, setMachines] = useState<MachineAsset[]>([]);
  const [holidayInput, setHolidayInput] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const canEdit = userRole === 'Admin' || userRole === 'Production Manager';

  useEffect(() => {
    apiRequest<{ settings: PlantSettings; lines: ProductionLine[]; machines: MachineAsset[] }>('/api/settings')
      .then((res) => {
        setSettings(res.settings);
        setLines(res.lines);
        setMachines(res.machines);
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'Failed to load settings.'));
  }, []);

  const handleSave = async () => {
    if (!settings) return;
    setNotice(null);
    setError(null);
    try {
      await apiRequest('/api/settings', {
        method: 'PUT',
        body: JSON.stringify({ settings, lines, machines }),
      });
      setNotice('Plant settings, approved production lines, and machine parameters saved.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save settings.');
    }
  };

  if (!settings) {
    return <div className="p-6 text-sm text-slate-500">Loading plant settings...</div>;
  }

  return (
    <div className="space-y-6">
      {error && (
        <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700">{error}</div>
      )}
      {notice && (
        <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-800">{notice}</div>
      )}

      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex items-center justify-between border-b border-slate-100 pb-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">Plant & Automation Configuration</h3>
            <p className="text-xs text-slate-500">Controls capacity planning calendars, Excel safeguards, and defaults</p>
          </div>
          {canEdit && (
            <button
              type="button"
              onClick={handleSave}
              className="inline-flex items-center gap-1.5 px-4 py-2 bg-blue-700 hover:bg-blue-800 text-white text-xs font-medium rounded-lg"
            >
              <Save className="w-3.5 h-3.5" />
              <span>Save Settings</span>
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
          <div className="lg:col-span-2">
            <label className="block text-slate-600 mb-1">Facility / Plant Name</label>
            <input
              type="text"
              disabled={!canEdit}
              value={settings.plantName}
              onChange={(e) => setSettings({ ...settings, plantName: e.target.value })}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
            />
          </div>
          <div>
            <label className="block text-slate-600 mb-1">Shift Duration (Hours)</label>
            <input
              type="number"
              min={1}
              max={12}
              disabled={!canEdit}
              value={settings.shiftHours}
              onChange={(e) => setSettings({ ...settings, shiftHours: Number(e.target.value) || 8 })}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm font-mono"
            />
          </div>
          <div>
            <label className="block text-slate-600 mb-1">Default Efficiency (%)</label>
            <input
              type="number"
              min={10}
              max={100}
              disabled={!canEdit}
              value={settings.defaultEfficiencyPct}
              onChange={(e) =>
                setSettings({ ...settings, defaultEfficiencyPct: Number(e.target.value) || 85 })
              }
              className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm font-mono"
            />
          </div>
        </div>

        <div className="flex flex-wrap gap-6 pt-2 text-xs text-slate-700">
          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              disabled={!canEdit}
              checked={settings.sundayOff}
              onChange={(e) => setSettings({ ...settings, sundayOff: e.target.checked })}
              className="rounded border-slate-300 text-blue-700"
            />
            <span>Enforce Sunday Weekly Off in Planning</span>
          </label>

          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              disabled={!canEdit}
              checked={settings.strictLineApproval}
              onChange={(e) => setSettings({ ...settings, strictLineApproval: e.target.checked })}
              className="rounded border-slate-300 text-blue-700"
            />
            <span>Block auto-allocation to unapproved production lines</span>
          </label>

          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              disabled={!canEdit}
              checked={settings.highlightIssuesInTargetExcel}
              onChange={(e) =>
                setSettings({ ...settings, highlightIssuesInTargetExcel: e.target.checked })
              }
              className="rounded border-slate-300 text-blue-700"
            />
            <span>Highlight unmatched & conflicting rows in exported Excel</span>
          </label>
        </div>

        <div className="pt-2 border-t border-slate-100">
          <label className="block text-xs font-medium text-slate-700 mb-2">Plant Holidays</label>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="date"
              value={holidayInput}
              onChange={(e) => setHolidayInput(e.target.value)}
              className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg font-mono"
            />
            {canEdit && (
              <button
                type="button"
                onClick={() => {
                  if (holidayInput && !settings.holidays.includes(holidayInput)) {
                    setSettings({ ...settings, holidays: [...settings.holidays, holidayInput].sort() });
                    setHolidayInput('');
                  }
                }}
                className="px-3 py-1.5 text-xs font-medium bg-slate-100 hover:bg-slate-200 rounded-lg"
              >
                Add Holiday
              </button>
            )}
            <div className="flex flex-wrap gap-2">
              {settings.holidays.map((h) => (
                <span key={h} className="inline-flex items-center gap-1.5 text-xs font-mono text-slate-700 bg-slate-100 px-2.5 py-1 rounded">
                  {h}
                  {canEdit && (
                    <button
                      type="button"
                      onClick={() =>
                        setSettings({ ...settings, holidays: settings.holidays.filter((x) => x !== h) })
                      }
                      className="text-slate-400 hover:text-red-600"
                    >
                      ×
                    </button>
                  )}
                </span>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Approved Lines & Machine Efficiency Registry */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 text-sm font-semibold text-slate-900">
            Approved Production Lines
          </div>
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th className="py-2 px-4">Code</th>
                <th className="py-2 px-4">Line Name</th>
                <th className="py-2 px-4">Approved</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {lines.map((l, idx) => (
                <tr key={l.id}>
                  <td className="py-2 px-4 font-mono font-medium">{l.code}</td>
                  <td className="py-2 px-4">{l.name}</td>
                  <td className="py-2 px-4">
                    <input
                      type="checkbox"
                      disabled={!canEdit}
                      checked={l.approved}
                      onChange={(e) => {
                        const next = [...lines];
                        next[idx] = { ...l, approved: e.target.checked };
                        setLines(next);
                      }}
                      className="rounded border-slate-300 text-blue-700"
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 text-sm font-semibold text-slate-900">
            Machine Cycle Time & Efficiency
          </div>
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th className="py-2 px-4">Machine</th>
                <th className="py-2 px-4">Line</th>
                <th className="py-2 px-4 text-right">Cycle (s)</th>
                <th className="py-2 px-4 text-right">Eff (%)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {machines.map((m, idx) => (
                <tr key={m.id}>
                  <td className="py-2 px-4 font-medium">
                    <span className="font-mono text-slate-500 mr-1.5">{m.code}</span>
                    {m.name}
                  </td>
                  <td className="py-2 px-4 font-mono text-slate-600">{m.lineId}</td>
                  <td className="py-2 px-4 text-right">
                    <input
                      type="number"
                      min={1}
                      disabled={!canEdit}
                      value={m.cycleTimeSec}
                      onChange={(e) => {
                        const next = [...machines];
                        next[idx] = { ...m, cycleTimeSec: Number(e.target.value) || 1 };
                        setMachines(next);
                      }}
                      className="w-16 px-2 py-1 text-right font-mono border border-slate-300 rounded"
                    />
                  </td>
                  <td className="py-2 px-4 text-right">
                    <input
                      type="number"
                      min={10}
                      max={100}
                      disabled={!canEdit}
                      value={m.efficiencyPct}
                      onChange={(e) => {
                        const next = [...machines];
                        next[idx] = { ...m, efficiencyPct: Number(e.target.value) || 85 };
                        setMachines(next);
                      }}
                      className="w-16 px-2 py-1 text-right font-mono border border-slate-300 rounded"
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
