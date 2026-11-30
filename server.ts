import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import multer from 'multer';
import dotenv from 'dotenv';
import { createServer as createViteServer } from 'vite';
import type {
  DailyProductionLog,
  MappingConfiguration,
  MappingJob,
  MonthlyProductionPlanItem,
  UserRole,
} from './src/types/production.ts';
import {
  ensureDataDirs,
  generateId,
  generateJobId,
  loadState,
  OUTPUTS_DIR,
  resolveConfinedPath,
  UPLOADS_DIR,
  withTransaction,
} from './src/server/store.ts';
import {
  hasAdminPasscodeEnv,
  hashPassword,
  pushAuditLog,
  requireAuth,
  requireRole,
  sanitizeUser,
  signJwt,
  verifyEnvAdminPasscode,
  verifyPassword,
  type AuthenticatedRequest,
} from './src/server/auth.ts';
import {
  analyzeMappingJob,
  computeSummary,
  extractSheetHeaders,
  generateErrorReportExcel,
  generateSampleWorkbookPair,
  generateUpdatedProductionSheet,
  inspectUploadedWorkbook,
  suggestMappingConfig,
} from './src/server/excelEngine.ts';
import {
  allocateMonthlyPlanDaily,
  buildDashboardAnalytics,
  computeDailyCapacity,
  seedSampleProductionOperations,
} from './src/server/planningEngine.ts';
import { buildProductionPdfReport, type PdfReportType } from './src/server/pdfReports.ts';

dotenv.config();
ensureDataDirs();

const app = express();
app.use(express.json({ limit: '10mb' }));

// Configure multer in memory first so we can validate extension and write to confined UPLOADS_DIR atomically
const uploadMiddleware = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (ext !== '.xlsx' && ext !== '.xls') {
      cb(new Error('Only .xlsx and .xls Excel files are supported.'));
      return;
    }
    cb(null, true);
  },
});

const ALL_ROLES: UserRole[] = ['Admin', 'Production Manager', 'Supervisor', 'Operator', 'Viewer'];

// ---------------------------------------------------------------------------
// 1. Authentication & First-Run Bootstrap Routes
// ---------------------------------------------------------------------------

app.get('/api/auth/bootstrap-status', (_req, res) => {
  const state = loadState();
  const hasAdmin = state.users.some((u) => u.role === 'Admin' && u.active);
  res.json({
    needsInitialAdminClaim: !hasAdmin && !hasAdminPasscodeEnv(),
    passcodeModeEnabled: hasAdminPasscodeEnv(),
    userCount: state.users.length,
  });
});

app.post('/api/auth/bootstrap-admin', async (req, res) => {
  try {
    if (hasAdminPasscodeEnv()) {
      res.status(403).json({
        error: 'Initial setup is disabled when ADMIN_PASSCODE is configured on the server.',
      });
      return;
    }

    const { name, email, password, initializeSampleData } = req.body as {
      name?: string;
      email?: string;
      password?: string;
      initializeSampleData?: boolean;
    };

    const cleanEmail = String(email || '').trim().toLowerCase();
    const cleanName = String(name || '').trim() || 'Plant Administrator';
    const cleanPassword = String(password || '');

    if (!cleanEmail || !cleanEmail.includes('@')) {
      res.status(400).json({ error: 'Please provide a valid email address.' });
      return;
    }
    if (cleanPassword.length < 6) {
      res.status(400).json({ error: 'Password must be at least 6 characters.' });
      return;
    }

    const result = await withTransaction((state) => {
      if (state.users.some((u) => u.role === 'Admin')) {
        throw new Error('ADMIN_ALREADY_CLAIMED');
      }
      const { hash, salt } = hashPassword(cleanPassword);
      const newUser = {
        id: generateId('USR'),
        name: cleanName,
        email: cleanEmail,
        role: 'Admin' as UserRole,
        active: true,
        passwordHash: hash,
        passwordSalt: salt,
        createdAt: new Date().toISOString(),
        lastLoginAt: new Date().toISOString(),
      };
      state.users.push(newUser);

      if (initializeSampleData) {
        seedSampleProductionOperations(state, cleanEmail);
      }

      pushAuditLog(state, {
        userEmail: cleanEmail,
        userRole: 'Admin',
        action: 'INITIAL_ADMIN_CLAIMED',
        entityType: 'AUTH',
        entityId: newUser.id,
        details: `Initial administrator account claimed${initializeSampleData ? ' with starter plant plan' : ''}.`,
      });

      return sanitizeUser(newUser);
    });

    const token = signJwt(result);
    res.json({ token, user: result });
  } catch (err) {
    if (err instanceof Error && err.message === 'ADMIN_ALREADY_CLAIMED') {
      res.status(409).json({ error: 'An Administrator account has already been claimed. Please sign in.' });
      return;
    }
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to claim admin account.' });
  }
});

app.post('/api/auth/login', async (req, res) => {
  try {
    const { email, password } = req.body as { email?: string; password?: string };
    const cleanEmail = String(email || '').trim().toLowerCase();
    const cleanPassword = String(password || '');

    if (!cleanEmail || !cleanPassword) {
      res.status(400).json({ error: 'Email and password are required.' });
      return;
    }

    // Check server-configured ADMIN_PASSCODE override if provided
    if (hasAdminPasscodeEnv() && verifyEnvAdminPasscode(cleanPassword)) {
      const adminUser = await withTransaction((state) => {
        let found = state.users.find((u) => u.email === cleanEmail);
        if (!found) {
          const { hash, salt } = hashPassword(cleanPassword);
          found = {
            id: generateId('USR'),
            name: 'Administrator',
            email: cleanEmail,
            role: 'Admin',
            active: true,
            passwordHash: hash,
            passwordSalt: salt,
            createdAt: new Date().toISOString(),
            lastLoginAt: new Date().toISOString(),
          };
          state.users.push(found);
        } else {
          found.lastLoginAt = new Date().toISOString();
        }
        pushAuditLog(state, {
          userEmail: found.email,
          userRole: found.role,
          action: 'USER_LOGIN',
          entityType: 'AUTH',
          entityId: found.id,
          details: 'Authenticated via server passcode.',
        });
        return sanitizeUser(found);
      });
      const token = signJwt(adminUser);
      res.json({ token, user: adminUser });
      return;
    }

    const user = await withTransaction((state) => {
      const found = state.users.find((u) => u.email === cleanEmail);
      if (!found) return null;
      if (!found.active) {
        throw new Error('ACCOUNT_INACTIVE');
      }
      const ok = verifyPassword(cleanPassword, found.passwordHash, found.passwordSalt);
      if (!ok) return null;
      found.lastLoginAt = new Date().toISOString();
      pushAuditLog(state, {
        userEmail: found.email,
        userRole: found.role,
        action: 'USER_LOGIN',
        entityType: 'AUTH',
        entityId: found.id,
        details: 'Signed in with verified credentials.',
      });
      return sanitizeUser(found);
    });

    if (!user) {
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }

    const token = signJwt(user);
    res.json({ token, user });
  } catch (err) {
    if (err instanceof Error && err.message === 'ACCOUNT_INACTIVE') {
      res.status(403).json({ error: 'This account is inactive. Contact your administrator.' });
      return;
    }
    res.status(500).json({ error: 'Authentication failed.' });
  }
});

app.get('/api/auth/me', requireAuth, (req: AuthenticatedRequest, res) => {
  const state = loadState();
  const user = state.users.find((u) => u.id === req.authUser!.sub);
  if (!user) {
    res.status(404).json({ error: 'User not found.' });
    return;
  }
  res.json({ user: sanitizeUser(user) });
});

// ---------------------------------------------------------------------------
// 2. Dashboard Analytics & Master Data (Lines, Machines, Shifts, Settings)
// ---------------------------------------------------------------------------

app.get('/api/dashboard', requireAuth, (req, res) => {
  const state = loadState();
  const analytics = buildDashboardAnalytics(state, {
    month: typeof req.query.month === 'string' ? req.query.month : undefined,
    dateFrom: typeof req.query.dateFrom === 'string' ? req.query.dateFrom : undefined,
    dateTo: typeof req.query.dateTo === 'string' ? req.query.dateTo : undefined,
    lineId: typeof req.query.lineId === 'string' ? req.query.lineId : undefined,
    machineId: typeof req.query.machineId === 'string' ? req.query.machineId : undefined,
    shiftCode: typeof req.query.shiftCode === 'string' ? req.query.shiftCode : undefined,
  });
  res.json({
    analytics,
    lines: state.lines,
    machines: state.machines,
    shifts: state.shifts,
    recentJobs: state.jobs.slice(0, 5).map((j) => ({
      id: j.id,
      title: j.title,
      status: j.status,
      createdAt: j.createdAt,
      summary: j.summary,
    })),
  });
});

app.post('/api/dashboard/seed-sample', requireAuth, requireRole('Admin', 'Production Manager'), async (req: AuthenticatedRequest, res) => {
  await withTransaction((state) => {
    seedSampleProductionOperations(state, req.authUser!.email);
    pushAuditLog(state, {
      userEmail: req.authUser!.email,
      userRole: req.authUser!.role,
      action: 'SEED_STARTER_OPERATIONS',
      entityType: 'PLANNING',
      entityId: new Date().toISOString().slice(0, 7),
      details: 'Initialized starter monthly production plan and shift actual logs.',
    });
  });
  res.json({ ok: true });
});

// ---------------------------------------------------------------------------
// 3. Excel Upload Module & Sample Workbook Pair Download
// ---------------------------------------------------------------------------

app.get('/api/samples/:kind', requireAuth, async (req, res) => {
  try {
    const kind = req.params.kind;
    if (kind !== 'source' && kind !== 'target') {
      res.status(400).json({ error: 'Sample kind must be source or target.' });
      return;
    }
    const { sourceBuffer, targetBuffer } = await generateSampleWorkbookPair();
    const buf = kind === 'source' ? sourceBuffer : targetBuffer;
    const filename =
      kind === 'source' ? 'Sample_Production_Plan_Source.xlsx' : 'Sample_Production_Sheet_Target.xlsx';

    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(buf);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to generate sample workbook.' });
  }
});

app.get('/api/uploads', requireAuth, (_req, res) => {
  const state = loadState();
  res.json({ uploads: state.uploads });
});

app.post(
  '/api/uploads',
  requireAuth,
  requireRole('Admin', 'Production Manager', 'Supervisor'),
  uploadMiddleware.single('file'),
  async (req: AuthenticatedRequest, res) => {
    try {
      const file = req.file;
      const kind = req.body.kind === 'source' || req.body.kind === 'target' ? req.body.kind : null;
      if (!file) {
        res.status(400).json({ error: 'No Excel file uploaded.' });
        return;
      }
      if (!kind) {
        res.status(400).json({ error: 'Workbook kind must be "source" or "target".' });
        return;
      }

      const ext = path.extname(file.originalname).toLowerCase() as '.xlsx' | '.xls';
      const uploadId = generateId(kind === 'source' ? 'SRC' : 'TGT');
      const safeOriginal = file.originalname.replace(/[^a-zA-Z0-9._-]/g, '_');
      const storedFileName = `${uploadId}_${safeOriginal}`;
      const destPath = resolveConfinedPath(UPLOADS_DIR, storedFileName);

      // Write immutable original file
      fs.writeFileSync(destPath, file.buffer);

      let inspection;
      try {
        inspection = await inspectUploadedWorkbook(storedFileName, ext);
      } catch (parseErr) {
        // Remove invalid file if unparseable
        if (fs.existsSync(destPath)) fs.unlinkSync(destPath);
        res.status(400).json({
          error: `Workbook validation failed: ${parseErr instanceof Error ? parseErr.message : 'Unreadable Excel file.'}`,
        });
        return;
      }

      const record = await withTransaction((state) => {
        const uploadEntry = {
          id: uploadId,
          kind,
          originalName: file.originalname,
          storedFileName,
          fileSize: file.size,
          extension: ext,
          uploadedBy: req.authUser!.email,
          uploadedAt: new Date().toISOString(),
          sheets: inspection.sheets,
          validationStatus: inspection.validationStatus,
          validationMessages: inspection.validationMessages,
        };
        state.uploads.unshift(uploadEntry);
        pushAuditLog(state, {
          userEmail: req.authUser!.email,
          userRole: req.authUser!.role,
          action: `UPLOAD_${kind.toUpperCase()}_EXCEL`,
          entityType: 'UPLOAD',
          entityId: uploadId,
          details: `Uploaded ${file.originalname} (${inspection.sheets.length} sheet(s)).`,
        });
        return uploadEntry;
      });

      res.json({ upload: record });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Upload failed.' });
    }
  }
);

app.post('/api/uploads/:uploadId/headers', requireAuth, async (req, res) => {
  try {
    const state = loadState();
    const upload = state.uploads.find((u) => u.id === req.params.uploadId);
    if (!upload) {
      res.status(404).json({ error: 'Uploaded workbook not found.' });
      return;
    }
    const sheetName = String(req.body.sheetName || upload.sheets[0]?.name || '');
    const headerRow = Math.max(1, Number(req.body.headerRow || 1));
    const headers = await extractSheetHeaders(upload.storedFileName, upload.extension, sheetName, headerRow);
    res.json({ headers });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to extract headers.' });
  }
});

// ---------------------------------------------------------------------------
// 4. Jobs, Intelligent Mapping Engine & Production Sheet Automation
// ---------------------------------------------------------------------------

app.get('/api/jobs', requireAuth, (_req, res) => {
  const state = loadState();
  res.json({
    jobs: state.jobs.map((j) => ({
      ...j,
      sourceRecords: j.sourceRecords.slice(0, 50),
    })),
    profiles: state.profiles,
  });
});

app.get('/api/jobs/:jobId', requireAuth, (req, res) => {
  const state = loadState();
  const job = state.jobs.find((j) => j.id === req.params.jobId);
  if (!job) {
    res.status(404).json({ error: 'Processing job not found.' });
    return;
  }
  const sourceUpload = state.uploads.find((u) => u.id === job.sourceUploadId);
  const targetUpload = state.uploads.find((u) => u.id === job.targetUploadId);
  res.json({ job, sourceUpload, targetUpload });
});

app.post(
  '/api/jobs',
  requireAuth,
  requireRole('Admin', 'Production Manager', 'Supervisor'),
  async (req: AuthenticatedRequest, res) => {
    try {
      const { sourceUploadId, targetUploadId, sourceSheet, targetSheet, title, profileId } = req.body as {
        sourceUploadId: string;
        targetUploadId: string;
        sourceSheet?: string;
        targetSheet?: string;
        title?: string;
        profileId?: string;
      };

      const state = loadState();
      const srcUpload = state.uploads.find((u) => u.id === sourceUploadId && u.kind === 'source');
      const tgtUpload = state.uploads.find((u) => u.id === targetUploadId && u.kind === 'target');
      if (!srcUpload || !tgtUpload) {
        res.status(404).json({ error: 'Both a valid Source and Target workbook must be selected.' });
        return;
      }

      const srcMeta = srcUpload.sheets.find((s) => s.name === sourceSheet) || srcUpload.sheets[0];
      const tgtMeta = tgtUpload.sheets.find((s) => s.name === targetSheet) || tgtUpload.sheets[0];
      if (!srcMeta || !tgtMeta) {
        res.status(400).json({ error: 'Selected sheets could not be found in uploaded workbooks.' });
        return;
      }

      const approvedLines = state.lines.filter((l) => l.approved).map((l) => l.code);
      let config: MappingConfiguration;
      const savedProfile = profileId ? state.profiles.find((p) => p.id === profileId) : undefined;
      if (savedProfile) {
        config = {
          ...structuredClone(savedProfile.config),
          sourceSheet: srcMeta.name,
          targetSheet: tgtMeta.name,
          approvedLines,
        };
      } else {
        config = suggestMappingConfig(srcMeta, tgtMeta, approvedLines);
      }

      const analysis = await analyzeMappingJob(
        srcUpload.storedFileName,
        srcUpload.extension,
        tgtUpload.storedFileName,
        tgtUpload.extension,
        config
      );

      const jobId = generateJobId();
      const createdJob = await withTransaction((s) => {
        const now = new Date().toISOString();
        const job: MappingJob = {
          id: jobId,
          title:
            String(title || '').trim() ||
            `${tgtUpload.originalName.replace(/\.(xlsx|xls)$/i, '')} Mapping`,
          sourceUploadId: srcUpload.id,
          targetUploadId: tgtUpload.id,
          sourceFileName: srcUpload.originalName,
          targetFileName: tgtUpload.originalName,
          status: 'ANALYZED',
          createdBy: req.authUser!.email,
          createdAt: now,
          updatedAt: now,
          config,
          sourceRecords: analysis.sourceRecords,
          matches: analysis.matches,
          summary: analysis.summary,
          outputs: [],
        };
        s.jobs.unshift(job);
        pushAuditLog(s, {
          userEmail: req.authUser!.email,
          userRole: req.authUser!.role,
          action: 'CREATE_AND_ANALYZE_JOB',
          entityType: 'MAPPING',
          entityId: jobId,
          details: `Analyzed ${srcUpload.originalName} -> ${tgtUpload.originalName}: ${analysis.summary.matchedCount} matched, ${analysis.summary.unmatchedCount} unmatched, ${analysis.summary.conflictCount} conflicts.`,
        });
        return job;
      });

      res.json({ job: createdJob });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to create mapping job.' });
    }
  }
);

app.post(
  '/api/jobs/:jobId/analyze',
  requireAuth,
  requireRole('Admin', 'Production Manager', 'Supervisor'),
  async (req: AuthenticatedRequest, res) => {
    try {
      const state = loadState();
      const existingJob = state.jobs.find((j) => j.id === req.params.jobId);
      if (!existingJob) {
        res.status(404).json({ error: 'Job not found.' });
        return;
      }
      const srcUpload = state.uploads.find((u) => u.id === existingJob.sourceUploadId);
      const tgtUpload = state.uploads.find((u) => u.id === existingJob.targetUploadId);
      if (!srcUpload || !tgtUpload) {
        res.status(404).json({ error: 'Source or Target upload file record missing.' });
        return;
      }

      const incomingConfig = (req.body.config || existingJob.config) as MappingConfiguration;
      const keepManualEdits = Boolean(req.body.keepManualEdits);

      const analysis = await analyzeMappingJob(
        srcUpload.storedFileName,
        srcUpload.extension,
        tgtUpload.storedFileName,
        tgtUpload.extension,
        incomingConfig,
        keepManualEdits ? existingJob.matches : undefined
      );

      const updated = await withTransaction((s) => {
        const job = s.jobs.find((j) => j.id === req.params.jobId)!;
        job.config = incomingConfig;
        job.sourceRecords = analysis.sourceRecords;
        job.matches = analysis.matches;
        job.summary = analysis.summary;
        job.status = 'ANALYZED';
        job.updatedAt = new Date().toISOString();

        pushAuditLog(s, {
          userEmail: req.authUser!.email,
          userRole: req.authUser!.role,
          action: 'REANALYZE_MAPPING',
          entityType: 'MAPPING',
          entityId: job.id,
          details: `Re-analyzed with quantity column "${incomingConfig.sourceQuantityLabel}". Matched: ${analysis.summary.matchedCount}, Unmatched: ${analysis.summary.unmatchedCount}.`,
        });
        return job;
      });

      res.json({ job: updated });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Mapping analysis failed.' });
    }
  }
);

app.patch(
  '/api/jobs/:jobId/matches/:matchId',
  requireAuth,
  requireRole('Admin', 'Production Manager', 'Supervisor'),
  async (req: AuthenticatedRequest, res) => {
    try {
      const { action, sourceRow, customQuantity, approvedLine } = req.body as {
        action: 'APPROVE' | 'MANUAL_MAP' | 'SKIP' | 'RESET';
        sourceRow?: number;
        customQuantity?: number;
        approvedLine?: string;
      };

      const updated = await withTransaction((state) => {
        const job = state.jobs.find((j) => j.id === req.params.jobId);
        if (!job) throw new Error('JOB_NOT_FOUND');
        const match = job.matches.find((m) => m.id === req.params.matchId);
        if (!match) throw new Error('MATCH_NOT_FOUND');

        if (action === 'APPROVE') {
          const chosen = sourceRow
            ? job.sourceRecords.find((sr) => sr.sourceRow === sourceRow)
            : match.candidates[0];
          const qty =
            typeof customQuantity === 'number' && Number.isFinite(customQuantity)
              ? customQuantity
              : chosen?.quantity ?? match.proposedQuantity;

          if (qty === null || qty === undefined) {
            throw new Error('Cannot approve without a source record or valid quantity.');
          }
          if (chosen) {
            match.matchedSourceRow = chosen.sourceRow;
            match.matchedSourcePartNumber = chosen.partNumber;
            match.matchedSourceLine = approvedLine || chosen.line;
            match.proposedQuantity = chosen.quantity;
          }
          if (approvedLine) {
            match.targetLine = approvedLine;
          }
          match.finalQuantity = qty;
          match.status = 'APPROVED';
          match.approvedBy = req.authUser!.email;
          match.approvedAt = new Date().toISOString();
          match.reason = `Approved by ${req.authUser!.email}${approvedLine ? ` (Line: ${approvedLine})` : ''}.`;
        } else if (action === 'MANUAL_MAP') {
          const chosen = job.sourceRecords.find((sr) => sr.sourceRow === sourceRow);
          if (!chosen && (customQuantity === undefined || !Number.isFinite(customQuantity))) {
            throw new Error('Select a Source Part record or enter a custom quantity.');
          }
          match.matchMethod = 'MANUAL';
          match.confidence = 100;
          if (chosen) {
            match.matchedSourceRow = chosen.sourceRow;
            match.matchedSourcePartNumber = chosen.partNumber;
            match.matchedSourceLine = approvedLine || chosen.line;
            match.proposedQuantity = chosen.quantity;
          }
          match.finalQuantity =
            typeof customQuantity === 'number' && Number.isFinite(customQuantity)
              ? customQuantity
              : chosen!.quantity;
          match.status = 'APPROVED';
          match.approvedBy = req.authUser!.email;
          match.approvedAt = new Date().toISOString();
          match.reason = chosen
            ? `Manually mapped to Source row ${chosen.sourceRow} (${chosen.partNumber}).`
            : `Manual quantity override approved by ${req.authUser!.email}.`;
        } else if (action === 'SKIP') {
          match.status = 'SKIPPED';
          match.finalQuantity = null;
          match.approvedBy = req.authUser!.email;
          match.approvedAt = new Date().toISOString();
          match.reason = `Excluded from Target update by ${req.authUser!.email}.`;
        }

        job.summary = computeSummary(job.matches, job.summary.formulaIssues || []);
        job.updatedAt = new Date().toISOString();

        pushAuditLog(state, {
          userEmail: req.authUser!.email,
          userRole: req.authUser!.role,
          action: `MANUAL_RESOLUTION_${action}`,
          entityType: 'MAPPING',
          entityId: job.id,
          details: `Row ${match.targetRow} (${match.targetPartNumber}) -> ${match.status}${match.finalQuantity !== null ? ` (Qty: ${match.finalQuantity})` : ''}.`,
        });
        return job;
      });

      res.json({ job: updated });
    } catch (err) {
      if (err instanceof Error && err.message === 'JOB_NOT_FOUND') {
        res.status(404).json({ error: 'Job not found.' });
        return;
      }
      if (err instanceof Error && err.message === 'MATCH_NOT_FOUND') {
        res.status(404).json({ error: 'Mapping record not found.' });
        return;
      }
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to update mapping row.' });
    }
  }
);

app.post(
  '/api/jobs/:jobId/approve-batch',
  requireAuth,
  requireRole('Admin', 'Production Manager'),
  async (req: AuthenticatedRequest, res) => {
    try {
      const updated = await withTransaction((state) => {
        const job = state.jobs.find((j) => j.id === req.params.jobId);
        if (!job) throw new Error('JOB_NOT_FOUND');

        let count = 0;
        for (const m of job.matches) {
          // Only batch-approve matched rows or non-conflicting rows with a single candidate if explicitly requested
          if (m.status === 'MATCHED') {
            m.status = 'APPROVED';
            m.approvedBy = req.authUser!.email;
            m.approvedAt = new Date().toISOString();
            count++;
          }
        }
        job.status = 'APPROVED';
        job.summary = computeSummary(job.matches, job.summary.formulaIssues || []);
        job.updatedAt = new Date().toISOString();

        pushAuditLog(state, {
          userEmail: req.authUser!.email,
          userRole: req.authUser!.role,
          action: 'APPROVE_MAPPING_BATCH',
          entityType: 'MAPPING',
          entityId: job.id,
          details: `Approved ${count} matched records for Production Sheet generation.`,
        });
        return job;
      });
      res.json({ job: updated });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Batch approval failed.' });
    }
  }
);

app.post(
  '/api/jobs/:jobId/generate',
  requireAuth,
  requireRole('Admin', 'Production Manager', 'Supervisor'),
  async (req: AuthenticatedRequest, res) => {
    try {
      const state = loadState();
      const job = state.jobs.find((j) => j.id === req.params.jobId);
      if (!job) {
        res.status(404).json({ error: 'Job not found.' });
        return;
      }
      const tgtUpload = state.uploads.find((u) => u.id === job.targetUploadId);
      if (!tgtUpload) {
        res.status(404).json({ error: 'Original Target workbook missing.' });
        return;
      }

      const nextVersion = (job.outputs[0]?.version || 0) + 1;
      const generated = await generateUpdatedProductionSheet(
        tgtUpload.storedFileName,
        tgtUpload.extension,
        job.id,
        nextVersion,
        job.config,
        job.matches
      );

      const updatedJob = await withTransaction((s) => {
        const j = s.jobs.find((item) => item.id === job.id)!;
        const verRecord = {
          version: nextVersion,
          fileName: generated.outputFileName,
          generatedAt: new Date().toISOString(),
          generatedBy: req.authUser!.email,
          summary: generated.summary,
        };
        j.outputs.unshift(verRecord);
        j.summary = generated.summary;
        j.status = 'GENERATED';
        j.updatedAt = new Date().toISOString();

        pushAuditLog(s, {
          userEmail: req.authUser!.email,
          userRole: req.authUser!.role,
          action: 'GENERATE_PRODUCTION_SHEET',
          entityType: 'GENERATION',
          entityId: j.id,
          details: `Generated v${nextVersion} (${generated.outputFileName}): ${generated.summary.updatedCellCount} PLAN cells updated, ${generated.summary.preservedActualCount} ACTUAL cells preserved, ${generated.summary.preservedFormulaCount} formulas validated.`,
        });
        return j;
      });

      res.json({ job: updatedJob });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to generate Production Sheet.' });
    }
  }
);

app.get('/api/jobs/:jobId/download', requireAuth, (req: AuthenticatedRequest, res) => {
  try {
    const state = loadState();
    const job = state.jobs.find((j) => j.id === req.params.jobId);
    if (!job || job.outputs.length === 0) {
      res.status(404).json({ error: 'No generated Production Sheet available for this job.' });
      return;
    }
    const reqVersion = req.query.version ? Number(req.query.version) : job.outputs[0].version;
    const output = job.outputs.find((o) => o.version === reqVersion) || job.outputs[0];
    const filePath = resolveConfinedPath(OUTPUTS_DIR, output.fileName);
    if (!fs.existsSync(filePath)) {
      res.status(404).json({ error: 'Generated file not found on disk.' });
      return;
    }
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${output.fileName}"`);
    res.sendFile(filePath);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Download failed.' });
  }
});

app.get('/api/jobs/:jobId/error-report.xlsx', requireAuth, async (req, res) => {
  try {
    const state = loadState();
    const job = state.jobs.find((j) => j.id === req.params.jobId);
    if (!job) {
      res.status(404).json({ error: 'Job not found.' });
      return;
    }
    const buf = await generateErrorReportExcel(job.id, job.matches);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${job.id}_Mapping_Error_Report.xlsx"`);
    res.send(buf);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to export error report.' });
  }
});

app.post(
  '/api/jobs/:jobId/sync-to-planning',
  requireAuth,
  requireRole('Admin', 'Production Manager'),
  async (req: AuthenticatedRequest, res) => {
    try {
      const month = String(req.body.month || new Date().toISOString().slice(0, 7));
      const createdCount = await withTransaction((state) => {
        const job = state.jobs.find((j) => j.id === req.params.jobId);
        if (!job) throw new Error('JOB_NOT_FOUND');

        const approvedItems = job.matches.filter(
          (m) => (m.status === 'MATCHED' || m.status === 'APPROVED') && (m.finalQuantity || 0) > 0
        );

        let added = 0;
        for (const item of approvedItems) {
          const line =
            state.lines.find((l) => l.code.toUpperCase() === (item.targetLine || '').toUpperCase()) ||
            state.lines[0];
          const machine = state.machines.find((m) => m.lineId === line.id) || state.machines[0];
          const qty = item.finalQuantity || 0;
          const cap = computeDailyCapacity(
            machine.cycleTimeSec,
            machine.efficiencyPct,
            machine.shiftsPerDay,
            state.settings.shiftHours
          );
          const allocs = allocateMonthlyPlanDaily(month, qty, cap, state.settings);

          const existing = state.monthlyPlans.find(
            (p) => p.month === month && p.partNumber === item.targetPartNumber && p.lineId === line.id
          );
          if (existing) {
            existing.monthlyPlanQty = qty;
            existing.dailyCapacity = cap;
            existing.dailyAllocations = allocs;
            existing.sourceJobId = job.id;
            existing.updatedAt = new Date().toISOString();
          } else {
            state.monthlyPlans.push({
              id: generateId('PLN'),
              month,
              partNumber: item.targetPartNumber,
              partDescription: `Synced from ${job.id}`,
              lineId: line.id,
              machineId: machine.id,
              monthlyPlanQty: qty,
              sourceJobId: job.id,
              cycleTimeSec: machine.cycleTimeSec,
              efficiencyPct: machine.efficiencyPct,
              shiftsPerDay: machine.shiftsPerDay,
              dailyCapacity: cap,
              dailyAllocations: allocs,
              createdAt: new Date().toISOString(),
              updatedAt: new Date().toISOString(),
            });
          }
          added++;
        }

        pushAuditLog(state, {
          userEmail: req.authUser!.email,
          userRole: req.authUser!.role,
          action: 'SYNC_JOB_TO_PLANNING',
          entityType: 'PLANNING',
          entityId: job.id,
          details: `Allocated ${added} approved part plans to ${month} daily schedule (Sunday off enforced).`,
        });

        return added;
      });

      res.json({ syncedCount: createdCount, month });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to sync to planning.' });
    }
  }
);

// Reusable Mapping Profiles
app.get('/api/mapping-profiles', requireAuth, (_req, res) => {
  const state = loadState();
  res.json({ profiles: state.profiles });
});

app.post(
  '/api/mapping-profiles',
  requireAuth,
  requireRole('Admin', 'Production Manager', 'Supervisor'),
  async (req: AuthenticatedRequest, res) => {
    try {
      const { name, description, config } = req.body as {
        name: string;
        description?: string;
        config: MappingConfiguration;
      };
      if (!name || !config) {
        res.status(400).json({ error: 'Profile name and configuration are required.' });
        return;
      }
      const profile = await withTransaction((state) => {
        const p = {
          id: generateId('PROF'),
          name: name.trim(),
          description: (description || '').trim(),
          config,
          createdBy: req.authUser!.email,
          createdAt: new Date().toISOString(),
        };
        state.profiles.unshift(p);
        pushAuditLog(state, {
          userEmail: req.authUser!.email,
          userRole: req.authUser!.role,
          action: 'SAVE_MAPPING_PROFILE',
          entityType: 'MAPPING',
          entityId: p.id,
          details: `Saved reusable mapping template "${p.name}".`,
        });
        return p;
      });
      res.json({ profile });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to save mapping profile.' });
    }
  }
);

// ---------------------------------------------------------------------------
// 5. Production Planning, Daily Production & Shift Management
// ---------------------------------------------------------------------------

app.get('/api/planning', requireAuth, (req, res) => {
  const state = loadState();
  const month = typeof req.query.month === 'string' ? req.query.month : new Date().toISOString().slice(0, 7);
  const plans = state.monthlyPlans.filter((p) => p.month === month);
  const analytics = buildDashboardAnalytics(state, { month });
  res.json({
    month,
    plans,
    lines: state.lines,
    machines: state.machines,
    settings: state.settings,
    pendingItems: analytics.pendingItems,
  });
});

app.post(
  '/api/planning',
  requireAuth,
  requireRole('Admin', 'Production Manager', 'Supervisor'),
  async (req: AuthenticatedRequest, res) => {
    try {
      const {
        month,
        partNumber,
        partDescription,
        lineId,
        machineId,
        monthlyPlanQty,
        cycleTimeSec,
        efficiencyPct,
        shiftsPerDay,
      } = req.body as Partial<MonthlyProductionPlanItem>;

      if (!month || !partNumber || !lineId || !machineId || !monthlyPlanQty) {
        res.status(400).json({ error: 'Month, Part Number, Line, Machine, and Monthly Plan Qty are required.' });
        return;
      }

      const created = await withTransaction((state) => {
        const machine = state.machines.find((m) => m.id === machineId);
        const cyc = Number(cycleTimeSec || machine?.cycleTimeSec || state.settings.defaultCycleTimeSec);
        const eff = Number(efficiencyPct || machine?.efficiencyPct || state.settings.defaultEfficiencyPct);
        const shf = Number(shiftsPerDay || machine?.shiftsPerDay || 3);
        const cap = computeDailyCapacity(cyc, eff, shf, state.settings.shiftHours);
        const allocs = allocateMonthlyPlanDaily(month, Number(monthlyPlanQty), cap, state.settings);

        const item: MonthlyProductionPlanItem = {
          id: generateId('PLN'),
          month,
          partNumber: String(partNumber).trim(),
          partDescription: String(partDescription || '').trim() || String(partNumber).trim(),
          lineId,
          machineId,
          monthlyPlanQty: Number(monthlyPlanQty),
          cycleTimeSec: cyc,
          efficiencyPct: eff,
          shiftsPerDay: shf,
          dailyCapacity: cap,
          dailyAllocations: allocs,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        };
        state.monthlyPlans.unshift(item);

        pushAuditLog(state, {
          userEmail: req.authUser!.email,
          userRole: req.authUser!.role,
          action: 'CREATE_MONTHLY_PLAN',
          entityType: 'PLANNING',
          entityId: item.id,
          details: `Created plan for ${item.partNumber} (${item.monthlyPlanQty} units) on ${lineId} / ${machineId}.`,
        });
        return item;
      });

      res.json({ plan: created });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to create monthly plan.' });
    }
  }
);

app.delete(
  '/api/planning/:planId',
  requireAuth,
  requireRole('Admin', 'Production Manager'),
  async (req: AuthenticatedRequest, res) => {
    await withTransaction((state) => {
      state.monthlyPlans = state.monthlyPlans.filter((p) => p.id !== req.params.planId);
      pushAuditLog(state, {
        userEmail: req.authUser!.email,
        userRole: req.authUser!.role,
        action: 'DELETE_MONTHLY_PLAN',
        entityType: 'PLANNING',
        entityId: req.params.planId,
        details: 'Removed monthly plan item.',
      });
    });
    res.json({ ok: true });
  }
);

app.get('/api/daily-production', requireAuth, (req, res) => {
  const state = loadState();
  const month = typeof req.query.month === 'string' ? req.query.month : new Date().toISOString().slice(0, 7);
  const logs = state.dailyLogs
    .filter((l) => l.month === month)
    .sort((a, b) => b.date.localeCompare(a.date));
  res.json({
    logs,
    lines: state.lines,
    machines: state.machines,
    shifts: state.shifts,
    plans: state.monthlyPlans.filter((p) => p.month === month),
  });
});

app.post(
  '/api/daily-production',
  requireAuth,
  requireRole('Admin', 'Production Manager', 'Supervisor', 'Operator'),
  async (req: AuthenticatedRequest, res) => {
    try {
      const {
        date,
        lineId,
        machineId,
        shiftCode,
        partNumber,
        plannedQty,
        actualQty,
        rejectQty,
        downtimeMinutes,
        operatorName,
        remarks,
      } = req.body as Partial<DailyProductionLog>;

      if (!date || !lineId || !machineId || !shiftCode || !partNumber) {
        res.status(400).json({ error: 'Date, Line, Machine, Shift, and Part Number are required.' });
        return;
      }

      const log = await withTransaction((state) => {
        const entry: DailyProductionLog = {
          id: generateId('LOG'),
          date,
          month: date.slice(0, 7),
          lineId,
          machineId,
          shiftCode,
          partNumber: String(partNumber).trim(),
          plannedQty: Math.max(0, Number(plannedQty || 0)),
          actualQty: Math.max(0, Number(actualQty || 0)),
          rejectQty: Math.max(0, Number(rejectQty || 0)),
          downtimeMinutes: Math.max(0, Number(downtimeMinutes || 0)),
          operatorName: String(operatorName || req.authUser!.name).trim(),
          remarks: String(remarks || '').trim(),
          loggedBy: req.authUser!.email,
          createdAt: new Date().toISOString(),
        };
        state.dailyLogs.unshift(entry);
        pushAuditLog(state, {
          userEmail: req.authUser!.email,
          userRole: req.authUser!.role,
          action: 'LOG_DAILY_PRODUCTION',
          entityType: 'PRODUCTION',
          entityId: entry.id,
          details: `${entry.date} ${entry.shiftCode} · ${entry.partNumber}: Actual ${entry.actualQty}, Reject ${entry.rejectQty}.`,
        });
        return entry;
      });

      res.json({ log });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to log daily production.' });
    }
  }
);

app.get('/api/shifts', requireAuth, (req, res) => {
  const state = loadState();
  const month = typeof req.query.month === 'string' ? req.query.month : new Date().toISOString().slice(0, 7);
  const analytics = buildDashboardAnalytics(state, { month });
  res.json({
    shifts: state.shifts,
    shiftPerformance: analytics.shiftPerformance,
    lines: state.lines,
    machines: state.machines,
  });
});

app.put(
  '/api/shifts/:shiftId',
  requireAuth,
  requireRole('Admin', 'Production Manager', 'Supervisor'),
  async (req: AuthenticatedRequest, res) => {
    try {
      const updated = await withTransaction((state) => {
        const sh = state.shifts.find((s) => s.id === req.params.shiftId);
        if (!sh) throw new Error('Shift not found.');
        const { name, startTime, endTime, hours, supervisorName, operatorCount, active } = req.body;
        if (typeof name === 'string') sh.name = name;
        if (typeof startTime === 'string') sh.startTime = startTime;
        if (typeof endTime === 'string') sh.endTime = endTime;
        if (typeof hours === 'number') sh.hours = hours;
        if (typeof supervisorName === 'string') sh.supervisorName = supervisorName;
        if (typeof operatorCount === 'number') sh.operatorCount = operatorCount;
        if (typeof active === 'boolean') sh.active = active;

        pushAuditLog(state, {
          userEmail: req.authUser!.email,
          userRole: req.authUser!.role,
          action: 'UPDATE_SHIFT_CONFIG',
          entityType: 'PLANNING',
          entityId: sh.id,
          details: `Updated ${sh.code} (${sh.startTime}-${sh.endTime}, Supervisor: ${sh.supervisorName}).`,
        });
        return sh;
      });
      res.json({ shift: updated });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to update shift.' });
    }
  }
);

// ---------------------------------------------------------------------------
// 6. PDF Reports Export
// ---------------------------------------------------------------------------

app.get('/api/reports/pdf/:reportType', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const reportType = req.params.reportType as PdfReportType;
    const validTypes: PdfReportType[] = ['monthly', 'daily', 'line', 'shift', 'pending', 'mapping-error'];
    if (!validTypes.includes(reportType)) {
      res.status(400).json({ error: 'Invalid report type.' });
      return;
    }

    const state = loadState();
    const month = typeof req.query.month === 'string' ? req.query.month : new Date().toISOString().slice(0, 7);
    const analytics = buildDashboardAnalytics(state, {
      month,
      lineId: typeof req.query.lineId === 'string' ? req.query.lineId : undefined,
    });
    const job =
      typeof req.query.jobId === 'string'
        ? state.jobs.find((j) => j.id === req.query.jobId)
        : state.jobs[0];

    const pdfBuf = await buildProductionPdfReport(reportType, state, analytics, job);

    await withTransaction((s) => {
      pushAuditLog(s, {
        userEmail: req.authUser!.email,
        userRole: req.authUser!.role,
        action: `EXPORT_PDF_${reportType.toUpperCase()}`,
        entityType: 'REPORT',
        entityId: job?.id || month,
        details: `Exported ${reportType} PDF report.`,
      });
    });

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${reportType}-report-${month}.pdf"`);
    res.send(pdfBuf);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to generate PDF report.' });
  }
});

// ---------------------------------------------------------------------------
// 7. User Management, Audit Logs & Plant Settings
// ---------------------------------------------------------------------------

app.get('/api/users', requireAuth, requireRole('Admin', 'Production Manager'), (_req, res) => {
  const state = loadState();
  res.json({
    users: state.users.map(sanitizeUser),
    auditLogs: state.auditLogs.slice(0, 200),
  });
});

app.post('/api/users', requireAuth, requireRole('Admin'), async (req: AuthenticatedRequest, res) => {
  try {
    const { name, email, password, role } = req.body as {
      name: string;
      email: string;
      password: string;
      role: UserRole;
    };
    const cleanEmail = String(email || '').trim().toLowerCase();
    if (!cleanEmail || !cleanEmail.includes('@')) {
      res.status(400).json({ error: 'Valid email is required.' });
      return;
    }
    if (!password || password.length < 6) {
      res.status(400).json({ error: 'Password must be at least 6 characters.' });
      return;
    }
    if (!ALL_ROLES.includes(role)) {
      res.status(400).json({ error: 'Invalid role selected.' });
      return;
    }

    const created = await withTransaction((state) => {
      if (state.users.some((u) => u.email === cleanEmail)) {
        throw new Error('A user with this email already exists.');
      }
      const { hash, salt } = hashPassword(password);
      const u = {
        id: generateId('USR'),
        name: String(name || cleanEmail).trim(),
        email: cleanEmail,
        role,
        active: true,
        passwordHash: hash,
        passwordSalt: salt,
        createdAt: new Date().toISOString(),
      };
      state.users.push(u);
      pushAuditLog(state, {
        userEmail: req.authUser!.email,
        userRole: req.authUser!.role,
        action: 'CREATE_USER',
        entityType: 'USER',
        entityId: u.id,
        details: `Created user ${u.email} with role ${u.role}.`,
      });
      return sanitizeUser(u);
    });

    res.json({ user: created });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to create user.' });
  }
});

app.patch('/api/users/:userId', requireAuth, requireRole('Admin'), async (req: AuthenticatedRequest, res) => {
  try {
    const { role, active } = req.body as { role?: UserRole; active?: boolean };
    const updated = await withTransaction((state) => {
      const u = state.users.find((item) => item.id === req.params.userId);
      if (!u) throw new Error('User not found.');
      if (role && ALL_ROLES.includes(role)) u.role = role;
      if (typeof active === 'boolean') u.active = active;
      pushAuditLog(state, {
        userEmail: req.authUser!.email,
        userRole: req.authUser!.role,
        action: 'UPDATE_USER',
        entityType: 'USER',
        entityId: u.id,
        details: `Updated ${u.email}: role=${u.role}, active=${u.active}.`,
      });
      return sanitizeUser(u);
    });
    res.json({ user: updated });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to update user.' });
  }
});

app.get('/api/audit-logs', requireAuth, (req, res) => {
  const state = loadState();
  const limit = Math.min(300, Math.max(10, Number(req.query.limit || 120)));
  res.json({ auditLogs: state.auditLogs.slice(0, limit) });
});

app.get('/api/settings', requireAuth, (_req, res) => {
  const state = loadState();
  res.json({
    settings: state.settings,
    lines: state.lines,
    machines: state.machines,
  });
});

app.put('/api/settings', requireAuth, requireRole('Admin', 'Production Manager'), async (req: AuthenticatedRequest, res) => {
  try {
    const updated = await withTransaction((state) => {
      state.settings = { ...state.settings, ...req.body.settings };
      if (Array.isArray(req.body.lines)) state.lines = req.body.lines;
      if (Array.isArray(req.body.machines)) state.machines = req.body.machines;
      pushAuditLog(state, {
        userEmail: req.authUser!.email,
        userRole: req.authUser!.role,
        action: 'UPDATE_PLANT_SETTINGS',
        entityType: 'SETTINGS',
        entityId: 'PLANT',
        details: `Updated plant settings (Sunday off: ${state.settings.sundayOff}, Shift hours: ${state.settings.shiftHours}).`,
      });
      return { settings: state.settings, lines: state.lines, machines: state.machines };
    });
    res.json(updated);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to save settings.' });
  }
});

// Error handler for multer & unexpected errors
app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  const msg = err instanceof Error ? err.message : 'Unexpected server error.';
  res.status(400).json({ error: msg });
});

// ---------------------------------------------------------------------------
// 8. Vite Dev Middleware / Production Static Serving on Port 3000
// ---------------------------------------------------------------------------

async function startServer() {
  const port = Number(process.env.PORT || 3000);
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(distPath, 'index.html'));
    });
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`Smart Excel Production Manager App running on http://0.0.0.0:${port}`);
  });
}

startServer();
