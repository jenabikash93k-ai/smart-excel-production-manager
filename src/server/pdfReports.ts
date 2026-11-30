import PDFDocument from 'pdfkit';
import type { DashboardAnalytics } from './planningEngine.ts';
import type { DatabaseState } from './store.ts';
import type { MappingJob } from '../types/production.ts';

export type PdfReportType =
  | 'monthly'
  | 'daily'
  | 'line'
  | 'shift'
  | 'pending'
  | 'mapping-error';

interface TableColumn {
  label: string;
  width: number;
  align?: 'left' | 'right';
}

function drawReportPdf(
  title: string,
  subtitle: string,
  kpis: { label: string; value: string }[],
  columns: TableColumn[],
  rows: string[][]
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ margin: 40, size: 'A4', layout: 'landscape' });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const pageWidth = doc.page.width - 80;

    // Header
    doc.rect(40, 36, pageWidth, 56).fill('#0F172A');
    doc.fillColor('#FFFFFF').fontSize(16).font('Helvetica-Bold').text(title, 54, 46);
    doc.fillColor('#CBD5E1').fontSize(9.5).font('Helvetica').text(subtitle, 54, 68);
    doc
      .fillColor('#94A3B8')
      .fontSize(8.5)
      .text(`Generated: ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC`, 54, 68, {
        width: pageWidth - 28,
        align: 'right',
      });

    let y = 106;

    // KPI Strip
    if (kpis.length > 0) {
      const boxW = (pageWidth - (kpis.length - 1) * 10) / kpis.length;
      kpis.forEach((k, idx) => {
        const x = 40 + idx * (boxW + 10);
        doc.rect(x, y, boxW, 44).fillAndStroke('#F8FAFC', '#CBD5E1');
        doc.fillColor('#64748B').fontSize(8).font('Helvetica').text(k.label, x + 10, y + 8, { width: boxW - 20 });
        doc.fillColor('#0F172A').fontSize(13).font('Helvetica-Bold').text(k.value, x + 10, y + 21, { width: boxW - 20 });
      });
      y += 60;
    }

    const drawHeader = () => {
      doc.rect(40, y, pageWidth, 24).fill('#1E293B');
      let x = 46;
      doc.fillColor('#FFFFFF').fontSize(8.5).font('Helvetica-Bold');
      for (const col of columns) {
        doc.text(col.label, x, y + 7, { width: col.width - 8, align: col.align || 'left' });
        x += col.width;
      }
      y += 24;
    };

    drawHeader();

    rows.forEach((row, rIdx) => {
      if (y > doc.page.height - 60) {
        doc.addPage();
        y = 40;
        drawHeader();
      }
      if (rIdx % 2 === 1) {
        doc.rect(40, y, pageWidth, 20).fill('#F8FAFC');
      }
      doc
        .moveTo(40, y + 20)
        .lineTo(40 + pageWidth, y + 20)
        .strokeColor('#E2E8F0')
        .lineWidth(0.5)
        .stroke();

      let x = 46;
      doc.fillColor('#0F172A').fontSize(8.5).font('Helvetica');
      columns.forEach((col, cIdx) => {
        const val = row[cIdx] ?? '';
        doc.text(val, x, y + 6, {
          width: col.width - 8,
          align: col.align || 'left',
          ellipsis: true,
          lineBreak: false,
        });
        x += col.width;
      });
      y += 20;
    });

    if (rows.length === 0) {
      doc.fillColor('#64748B').fontSize(10).text('No records match the selected filters.', 46, y + 14);
    }

    doc.end();
  });
}

export async function buildProductionPdfReport(
  type: PdfReportType,
  state: DatabaseState,
  analytics: DashboardAnalytics,
  job?: MappingJob
): Promise<Buffer> {
  const plant = state.settings.plantName;

  if (type === 'monthly') {
    return drawReportPdf(
      `Monthly Production Report — ${analytics.month}`,
      `${plant} · Sunday Off: ${state.settings.sundayOff ? 'Enabled' : 'Disabled'} · 8h Rotational Shifts`,
      [
        { label: 'Total Monthly Plan', value: analytics.totalMonthlyPlan.toLocaleString() },
        { label: 'Total Actual Production', value: analytics.totalActualProduction.toLocaleString() },
        { label: 'Pending Production', value: analytics.pendingProduction.toLocaleString() },
        { label: 'Achievement %', value: `${analytics.achievementPct}%` },
      ],
      [
        { label: 'Part Number', width: 110 },
        { label: 'Description', width: 180 },
        { label: 'Line', width: 130 },
        { label: 'Machine', width: 120 },
        { label: 'Monthly Plan', width: 80, align: 'right' },
        { label: 'Actual Qty', width: 70, align: 'right' },
        { label: 'Pending', width: 70, align: 'right' },
      ],
      analytics.pendingItems.map((i) => [
        i.partNumber,
        i.partDescription,
        i.lineName,
        i.machineName,
        i.monthlyPlanQty.toLocaleString(),
        i.actualQty.toLocaleString(),
        i.pendingQty.toLocaleString(),
      ])
    );
  }

  if (type === 'daily') {
    const logs = state.dailyLogs.filter((l) => l.month === analytics.month).slice(0, 120);
    return drawReportPdf(
      `Daily Production Report — ${analytics.month}`,
      `${plant} · Shift-Level Actuals, Rejects & Downtime`,
      [
        { label: 'Logged Entries', value: String(logs.length) },
        { label: 'Actual Units', value: analytics.totalActualProduction.toLocaleString() },
        { label: 'Reject Units', value: analytics.totalRejectQty.toLocaleString() },
        { label: 'Downtime (min)', value: analytics.totalDowntimeMinutes.toLocaleString() },
      ],
      [
        { label: 'Date', width: 82 },
        { label: 'Shift', width: 68 },
        { label: 'Line', width: 82 },
        { label: 'Machine', width: 76 },
        { label: 'Part Number', width: 110 },
        { label: 'Plan', width: 65, align: 'right' },
        { label: 'Actual', width: 65, align: 'right' },
        { label: 'Reject', width: 55, align: 'right' },
        { label: 'Operator', width: 155 },
      ],
      logs.map((l) => [
        l.date,
        l.shiftCode,
        l.lineId,
        l.machineId,
        l.partNumber,
        l.plannedQty.toLocaleString(),
        l.actualQty.toLocaleString(),
        l.rejectQty.toLocaleString(),
        l.operatorName,
      ])
    );
  }

  if (type === 'line') {
    return drawReportPdf(
      `Line-Wise Production Report — ${analytics.month}`,
      `${plant} · Production Line Throughput & Achievement`,
      [
        { label: 'Active Lines', value: String(analytics.linePerformance.length) },
        { label: 'Total Plan', value: analytics.totalMonthlyPlan.toLocaleString() },
        { label: 'Total Actual', value: analytics.totalActualProduction.toLocaleString() },
        { label: 'Overall Achievement', value: `${analytics.achievementPct}%` },
      ],
      [
        { label: 'Line ID', width: 90 },
        { label: 'Line Name', width: 250 },
        { label: 'Plan Qty', width: 105, align: 'right' },
        { label: 'Actual Qty', width: 105, align: 'right' },
        { label: 'Pending Qty', width: 105, align: 'right' },
        { label: 'Achievement', width: 105, align: 'right' },
      ],
      analytics.linePerformance.map((l) => [
        l.lineId,
        l.lineName,
        l.planQty.toLocaleString(),
        l.actualQty.toLocaleString(),
        l.pendingQty.toLocaleString(),
        `${l.achievementPct}%`,
      ])
    );
  }

  if (type === 'shift') {
    return drawReportPdf(
      `Shift-Wise Production Report — ${analytics.month}`,
      `${plant} · 8-Hour Rotational Shift Comparison (Shift A / B / C)`,
      [
        { label: 'Total Actual', value: analytics.totalActualProduction.toLocaleString() },
        { label: 'Total Rejects', value: analytics.totalRejectQty.toLocaleString() },
        { label: 'Total Downtime', value: `${analytics.totalDowntimeMinutes} min` },
      ],
      [
        { label: 'Shift Code', width: 120 },
        { label: 'Schedule', width: 220 },
        { label: 'Actual Output', width: 120, align: 'right' },
        { label: 'Reject Qty', width: 100, align: 'right' },
        { label: 'Downtime (min)', width: 100, align: 'right' },
        { label: 'Operators', width: 100, align: 'right' },
      ],
      analytics.shiftPerformance.map((sp) => {
        const def = state.shifts.find((s) => s.code === sp.shiftCode);
        return [
          sp.shiftCode,
          def ? `${def.startTime} - ${def.endTime} (${def.hours}h)` : '8h Rotational',
          sp.actualQty.toLocaleString(),
          sp.rejectQty.toLocaleString(),
          sp.downtimeMinutes.toLocaleString(),
          def ? String(def.operatorCount) : '-',
        ];
      })
    );
  }

  if (type === 'pending') {
    return drawReportPdf(
      `Pending Production Report — ${analytics.month}`,
      `${plant} · Remaining Backlog & Required Capacity Days`,
      [
        { label: 'Pending Units', value: analytics.pendingProduction.toLocaleString() },
        { label: 'Monthly Plan', value: analytics.totalMonthlyPlan.toLocaleString() },
        { label: 'Actual Produced', value: analytics.totalActualProduction.toLocaleString() },
      ],
      [
        { label: 'Part Number', width: 110 },
        { label: 'Line', width: 130 },
        { label: 'Monthly Plan', width: 85, align: 'right' },
        { label: 'Actual', width: 75, align: 'right' },
        { label: 'Pending', width: 80, align: 'right' },
        { label: 'Daily Cap', width: 80, align: 'right' },
        { label: 'Req. Days', width: 80, align: 'right' },
        { label: 'Ach. %', width: 80, align: 'right' },
      ],
      analytics.pendingItems.map((p) => [
        p.partNumber,
        p.lineName,
        p.monthlyPlanQty.toLocaleString(),
        p.actualQty.toLocaleString(),
        p.pendingQty.toLocaleString(),
        p.dailyCapacity.toLocaleString(),
        `${p.requiredDays} d`,
        `${p.achievementPct}%`,
      ])
    );
  }

  // Mapping Error Report
  const issues = (job?.matches || []).filter(
    (m) => m.status !== 'MATCHED' && m.status !== 'APPROVED'
  );
  return drawReportPdf(
    `Mapping Error & Exception Report — ${job ? job.id : 'No Active Job'}`,
    job
      ? `Source: ${job.sourceFileName} -> Target: ${job.targetFileName}`
      : 'Upload and analyze workbooks to inspect mapping exceptions',
    [
      { label: 'Total Target Rows', value: String(job?.summary.totalTargetRows || 0) },
      { label: 'Unmatched', value: String(job?.summary.unmatchedCount || 0) },
      { label: 'Ambiguous / Conflicts', value: String((job?.summary.ambiguousCount || 0) + (job?.summary.conflictCount || 0)) },
      { label: 'Unapproved Lines', value: String(job?.summary.unapprovedLineCount || 0) },
    ],
    [
      { label: 'Row', width: 45, align: 'right' },
      { label: 'Target Part No', width: 120 },
      { label: 'Target Line', width: 100 },
      { label: 'Plan Cell', width: 75 },
      { label: 'Status', width: 145 },
      { label: 'Reason / Resolution Required', width: 275 },
    ],
    issues.map((m) => [
      String(m.targetRow),
      m.targetPartNumber,
      m.targetLine || '-',
      m.targetPlanCell,
      m.status,
      m.reason,
    ])
  );
}
