// Turns a monthly report object into a PDF, Word (.docx) or Excel (.xlsx) file.
import PDFDocument from 'pdfkit';
import ExcelJS from 'exceljs';
import {
  Document,
  Packer,
  Paragraph,
  TextRun,
  Table,
  TableRow,
  TableCell,
  HeadingLevel,
  WidthType,
  AlignmentType,
} from 'docx';

const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const STATUS_LABEL = {
  pending: 'Pending',
  in_progress: 'In Progress',
  completed: 'Completed',
  overdue: 'Overdue',
};

const statusLabel = (s) => STATUS_LABEL[s] || s;

function fmtDate(value) {
  if (!value) return '—';
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value));
  if (!m) return String(value);
  return `${Number(m[3])} ${MONTHS_SHORT[Number(m[2]) - 1]} ${m[1]}`;
}

// PDFKit's built-in fonts are WinAnsi: characters outside it would be drawn as
// garbage, so fold the common ones and drop the rest.
function pdfSafe(text) {
  return String(text ?? '')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u2026/g, '...')
    .replace(/[^\x09\x0A\x0D\x20-\x7E\xA0-\xFF]/g, '');
}

const workersText = (list) => (list && list.length ? list.join(', ') : '—');

// ---------------------------------------------------------------------------
// PDF
// ---------------------------------------------------------------------------
function pdfTable(doc, { columns, rows, startY }) {
  const left = doc.page.margins.left;
  const totalWidth = columns.reduce((sum, c) => sum + c.width, 0);
  const bottom = () => doc.page.height - doc.page.margins.bottom - 16;
  let y = startY;

  function drawHeader() {
    doc.save().fillColor('#0f172a').rect(left, y, totalWidth, 18).fill().restore();
    doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(7.5);
    let x = left;
    for (const col of columns) {
      doc.text(col.label, x + 4, y + 5.5, { width: col.width - 8, height: 10, ellipsis: true, lineBreak: false });
      x += col.width;
    }
    y += 18;
  }

  drawHeader();

  rows.forEach((row, index) => {
    const cells = columns.map((col) => pdfSafe(col.value(row)));
    doc.font('Helvetica').fontSize(7.5);
    const heights = cells.map((text, i) => doc.heightOfString(text, { width: columns[i].width - 8 }));
    const rowHeight = Math.max(16, Math.max(...heights) + 8);

    if (y + rowHeight > bottom()) {
      doc.addPage();
      y = doc.page.margins.top;
      drawHeader();
    }

    if (index % 2 === 1) {
      doc.save().fillColor('#f1f5f9').rect(left, y, totalWidth, rowHeight).fill().restore();
    }

    let x = left;
    cells.forEach((text, i) => {
      doc.fillColor('#1e293b').font('Helvetica').fontSize(7.5);
      doc.text(text, x + 4, y + 4, {
        width: columns[i].width - 8,
        height: rowHeight - 6,
        ellipsis: true,
      });
      x += columns[i].width;
    });

    doc.save().moveTo(left, y + rowHeight).lineTo(left + totalWidth, y + rowHeight)
      .strokeColor('#e2e8f0').lineWidth(0.5).stroke().restore();
    y += rowHeight;
  });

  return y;
}

function pdfSection(doc, title, subtitle, y) {
  if (y > doc.page.height - doc.page.margins.bottom - 90) {
    doc.addPage();
    y = doc.page.margins.top;
  }
  doc.fillColor('#0f172a').font('Helvetica-Bold').fontSize(12).text(title, doc.page.margins.left, y);
  if (subtitle) {
    doc.fillColor('#64748b').font('Helvetica').fontSize(8).text(subtitle, doc.page.margins.left, y + 15);
  }
  return y + (subtitle ? 34 : 24);
}

function pdfKpis(doc, items, y) {
  const left = doc.page.margins.left;
  const gap = 8;
  const perRow = 5;
  const boxWidth = (doc.page.width - doc.page.margins.left - doc.page.margins.right - gap * (perRow - 1)) / perRow;
  const boxHeight = 42;

  items.forEach((item, index) => {
    const row = Math.floor(index / perRow);
    const col = index % perRow;
    const x = left + col * (boxWidth + gap);
    const top = y + row * (boxHeight + gap);
    doc.save().roundedRect(x, top, boxWidth, boxHeight, 4).fill('#f8fafc')
      .strokeColor('#e2e8f0').lineWidth(0.7).stroke().restore();
    doc.fillColor('#0f172a').font('Helvetica-Bold').fontSize(15)
      .text(String(item.value), x + 8, top + 7, { width: boxWidth - 16, height: 20, lineBreak: false });
    doc.fillColor('#64748b').font('Helvetica').fontSize(7.5)
      .text(item.label, x + 8, top + 27, { width: boxWidth - 16, height: 12, ellipsis: true });
  });

  return y + Math.ceil(items.length / perRow) * (boxHeight + gap);
}

function pdfNote(doc, text, y) {
  doc.fillColor('#64748b').font('Helvetica-Oblique').fontSize(8)
    .text(pdfSafe(text), doc.page.margins.left, y, { width: doc.page.width - doc.page.margins.left - doc.page.margins.right });
  return y + 14;
}

function buildPdf(report) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      layout: 'landscape',
      margin: 40,
      bufferPages: true,
      info: {
        Title: `ContractFlow Monthly Report — ${report.label}`,
        Author: 'ContractFlow',
      },
    });
    const chunks = [];
    doc.on('data', (chunk) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const left = doc.page.margins.left;
    const pageWidth = doc.page.width - doc.page.margins.left - doc.page.margins.right;

    doc.fillColor('#0f172a').font('Helvetica-Bold').fontSize(20).text('ContractFlow', left, 40);
    doc.fillColor('#334155').font('Helvetica').fontSize(14).text(`Monthly Report — ${report.label}`, left, 68);
    doc.fillColor('#64748b').fontSize(8.5).text(
      `Period ${fmtDate(report.period.from)} to ${fmtDate(report.period.to)}   ·   Generated ${fmtDate(report.generatedAt)}${report.generatedBy ? ` by ${pdfSafe(report.generatedBy)}` : ''}`,
      left,
      92
    );
    doc.save().moveTo(left, 108).lineTo(left + pageWidth, 108).strokeColor('#cbd5e1').lineWidth(1).stroke().restore();

    const s = report.summary;
    let y = 120;
    doc.fillColor('#0f172a').font('Helvetica-Bold').fontSize(12).text('Summary', left, y);
    y += 22;
    y = pdfKpis(
      doc,
      [
        { label: 'Contracts in period', value: s.contracts.total },
        { label: 'New contracts', value: s.contracts.created },
        { label: 'Contracts completed', value: s.contracts.completed },
        { label: 'Still open', value: s.contracts.open },
        { label: 'Overdue', value: s.contracts.overdue },
        { label: 'Work items completed', value: s.tasks.completed },
        { label: 'Completed on time', value: s.tasks.onTime },
        { label: 'On-time rate', value: `${s.tasks.onTimeRate}%` },
        { label: 'Active workers', value: s.workers.active },
        { label: 'Planned workdays', value: s.workers.plannedDays },
      ],
      y
    );

    y = pdfSection(doc, 'Contracts', `${report.contracts.length} contract(s) with activity in ${report.label}`, y + 8);
    if (report.contracts.length === 0) {
      y = pdfNote(doc, 'No contracts were active in this period.', y);
    } else {
      y = pdfTable(doc, {
        startY: y,
        columns: [
          { label: 'Client', width: 110, value: (r) => r.clientName },
          { label: 'Contract', width: 190, value: (r) => r.title },
          { label: 'Status', width: 60, value: (r) => statusLabel(r.status) },
          { label: 'Start', width: 62, value: (r) => fmtDate(r.startDate) },
          { label: 'Due', width: 62, value: (r) => fmtDate(r.dueDate) },
          { label: 'Work done', width: 75, value: (r) => `${r.tasks.completed}/${r.tasks.total} (${r.tasks.percent}%)` },
          { label: 'Completed this month', width: 72, value: (r) => r.tasks.completedThisMonth },
          { label: 'Workers', width: 128, value: (r) => workersText(r.workers) },
        ],
        rows: report.contracts,
      });
    }

    y = pdfSection(doc, 'Completed work', `${report.completedWork.length} work item(s) completed in ${report.label}`, y + 12);
    if (report.completedWork.length === 0) {
      y = pdfNote(doc, 'No work items were marked complete in this period.', y);
    } else {
      y = pdfTable(doc, {
        startY: y,
        columns: [
          { label: 'Completed', width: 62, value: (r) => fmtDate(r.completedAt) },
          { label: 'Work item', width: 230, value: (r) => r.title },
          { label: 'Contract', width: 175, value: (r) => r.contractTitle },
          { label: 'Client', width: 120, value: (r) => r.clientName },
          { label: 'Due', width: 60, value: (r) => fmtDate(r.dueDate) },
          { label: 'On time', width: 45, value: (r) => (r.onTime ? 'Yes' : 'No') },
          { label: 'Workers', width: 69, value: (r) => workersText(r.workers) },
        ],
        rows: report.completedWork,
      });
    }

    y = pdfSection(doc, 'Worker activity', `${report.workers.length} worker(s) with work in ${report.label}`, y + 12);
    if (report.workers.length === 0) {
      y = pdfNote(doc, 'No workers were scheduled in this period.', y);
    } else {
      y = pdfTable(doc, {
        startY: y,
        columns: [
          { label: 'Worker', width: 200, value: (r) => r.name },
          { label: 'Planned days', width: 100, value: (r) => r.plannedDays },
          { label: 'Contracts planned', width: 130, value: (r) => r.plannedContracts },
          { label: 'Work items completed', width: 140, value: (r) => r.tasksCompleted },
          { label: 'Still open at month end', width: 191, value: (r) => r.tasksPending },
        ],
        rows: report.workers,
      });
    }

    if (report.notes.length) {
      y = pdfSection(doc, 'Notes from the team', `${report.notes.length} note(s) written in ${report.label}`, y + 12);
      for (const note of report.notes) {
        const text = `${fmtDate(note.createdAt)} · ${note.authorName} on ${note.contractTitle}: ${note.message}`;
        const height = doc.font('Helvetica').fontSize(8).heightOfString(pdfSafe(text), { width: pageWidth });
        if (y + height > doc.page.height - doc.page.margins.bottom - 20) {
          doc.addPage();
          y = doc.page.margins.top;
        }
        y = pdfNote(doc, text, y) + 2;
      }
    }

    const range = doc.bufferedPageRange();
    for (let i = 0; i < range.count; i += 1) {
      doc.switchToPage(range.start + i);
      doc.fillColor('#94a3b8').font('Helvetica').fontSize(7.5)
        .text(`ContractFlow · Monthly Report — ${report.label}`, left, doc.page.height - 30, {
          width: 400,
          lineBreak: false,
        })
        .text(`Page ${i + 1} of ${range.count}`, doc.page.width - 160, doc.page.height - 30, {
          width: 120,
          align: 'right',
          lineBreak: false,
        });
    }

    doc.end();
  });
}

// ---------------------------------------------------------------------------
// Word (.docx)
// ---------------------------------------------------------------------------
const cell = (text, { bold = false, width, shade } = {}) =>
  new TableCell({
    width: width ? { size: width, type: WidthType.DXA } : undefined,
    shading: shade ? { fill: shade } : undefined,
    margins: { top: 60, bottom: 60, left: 100, right: 100 },
    children: [
      new Paragraph({
        children: [new TextRun({ text: String(text ?? ''), bold, size: 17 })],
      }),
    ],
  });

const headerRow = (labels, widths) =>
  new TableRow({
    tableHeader: true,
    children: labels.map((label, i) => cell(label, { bold: true, shade: 'E2E8F0', width: widths?.[i] })),
  });

const bodyRow = (values, widths) =>
  new TableRow({ children: values.map((value, i) => cell(value, { width: widths?.[i] })) });

function miniTable(labels, values, widths) {
  return new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    rows: [headerRow(labels, widths), bodyRow(values, widths)],
  });
}

function heading(text) {
  return new Paragraph({ heading: HeadingLevel.HEADING_2, spacing: { before: 260, after: 120 }, children: [new TextRun({ text, size: 24 })] });
}

function kpiLine(label, value) {
  return new Paragraph({
    spacing: { after: 40 },
    children: [
      new TextRun({ text: `${label}: `, bold: true, size: 19 }),
      new TextRun({ text: String(value), size: 19 }),
    ],
  });
}

async function buildDocx(report) {
  const s = report.summary;

  const summaryRows = [
    ['Contracts in period', s.contracts.total],
    ['New contracts started', s.contracts.created],
    ['Contracts completed', s.contracts.completed],
    ['Contracts still open', s.contracts.open],
    ['Contracts overdue', s.contracts.overdue],
    ['Work items completed', s.tasks.completed],
    ['Work items due this month', s.tasks.due],
    ['Work completed on time', `${s.tasks.onTime} (${s.tasks.onTimeRate}%)`],
    ['Active workers', s.workers.active],
    ['Planned workdays', s.workers.plannedDays],
  ];

  const children = [
    new Paragraph({
      alignment: AlignmentType.CENTER,
      children: [new TextRun({ text: 'ContractFlow', bold: true, size: 40 })],
    }),
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { after: 60 },
      children: [new TextRun({ text: `Monthly Report — ${report.label}`, size: 28 })],
    }),
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { after: 240 },
      children: [
        new TextRun({
          text: `Period ${fmtDate(report.period.from)} to ${fmtDate(report.period.to)}   ·   Generated ${fmtDate(report.generatedAt)}${report.generatedBy ? ` by ${report.generatedBy}` : ''}`,
          size: 18,
          color: '64748B',
        }),
      ],
    }),

    heading('Summary'),
    miniTable(['Measure', 'Value'], ['Contracts in period', String(s.contracts.total)]),
  ];

  // One compact two-column summary table instead of ten tiny tables.
  children.push(
    new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      rows: [
        headerRow(['Measure', 'Value']),
        ...summaryRows.map(([label, value]) => bodyRow([label, value])),
      ],
    })
  );

  children.push(heading(`Contracts (${report.contracts.length})`));
  if (report.contracts.length === 0) {
    children.push(new Paragraph({ children: [new TextRun({ text: 'No contracts were active in this period.', italics: true })] }));
  } else {
    children.push(
      new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        rows: [
          headerRow(['Client', 'Contract', 'Status', 'Start', 'Due', 'Work done', 'This month', 'Workers']),
          ...report.contracts.map((r) =>
            bodyRow([
              r.clientName,
              r.title,
              statusLabel(r.status),
              fmtDate(r.startDate),
              fmtDate(r.dueDate),
              `${r.tasks.completed}/${r.tasks.total} (${r.tasks.percent}`,
              String(r.tasks.completedThisMonth),
              workersText(r.workers),
            ])
          ),
        ],
      })
    );
  }

  children.push(heading(`Completed work (${report.completedWork.length})`));
  if (report.completedWork.length === 0) {
    children.push(new Paragraph({ children: [new TextRun({ text: 'No work items were marked complete in this period.', italics: true })] }));
  } else {
    children.push(
      new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        rows: [
          headerRow(['Completed', 'Work item', 'Contract', 'Client', 'Due', 'On time', 'Workers']),
          ...report.completedWork.map((r) =>
            bodyRow([
              fmtDate(r.completedAt),
              r.title,
              r.contractTitle,
              r.clientName,
              fmtDate(r.dueDate),
              r.onTime ? 'Yes' : 'No',
              workersText(r.workers),
            ])
          ),
        ],
      })
    );
  }

  children.push(heading(`Worker activity (${report.workers.length})`));
  if (report.workers.length === 0) {
    children.push(new Paragraph({ children: [new TextRun({ text: 'No workers were scheduled in this period.', italics: true })] }));
  } else {
    children.push(
      new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        rows: [
          headerRow(['Worker', 'Planned days', 'Contracts planned', 'Work completed', 'Still open']),
          ...report.workers.map((r) => bodyRow([r.name, r.plannedDays, r.plannedContracts, r.tasksCompleted, r.tasksPending])),
        ],
      })
    );
  }

  if (report.notes.length) {
    children.push(heading(`Notes from the team (${report.notes.length})`));
    for (const note of report.notes) {
      children.push(
        new Paragraph({
          spacing: { after: 80 },
          children: [
            new TextRun({ text: `${fmtDate(note.createdAt)} · ${note.authorName} on ${note.contractTitle}: `, bold: true, size: 18 }),
            new TextRun({ text: note.message, size: 18 }),
          ],
        })
      );
    }
  }

  const doc = new Document({
    creator: 'ContractFlow',
    title: `ContractFlow Monthly Report — ${report.label}`,
    sections: [
      {
        properties: {
          page: {
            size: { orientation: 'landscape' },
            margin: { top: 720, bottom: 720, left: 720, right: 720 },
          },
        },
        children,
      },
    ],
  });

  return Packer.toBuffer(doc);
}

// ---------------------------------------------------------------------------
// Excel (.xlsx)
// ---------------------------------------------------------------------------
async function buildXlsx(report) {
  const s = report.summary;
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'ContractFlow';
  workbook.created = new Date();

  const styleHeader = (row) => {
    row.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    row.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
    row.alignment = { vertical: 'middle' };
  };

  const summary = workbook.addWorksheet('Summary');
  summary.columns = [
    { header: 'Measure', key: 'label', width: 38 },
    { header: 'Value', key: 'value', width: 20 },
  ];
  summary.addRow({ label: 'Report', value: `Monthly Report — ${report.label}` });
  summary.addRow({ label: 'Period', value: `${fmtDate(report.period.from)} to ${fmtDate(report.period.to)}` });
  summary.addRow({ label: 'Generated', value: `${fmtDate(report.generatedAt)}${report.generatedBy ? ` by ${report.generatedBy}` : ''}` });
  summary.addRow({});
  summary.addRow({ label: 'Contracts in period', value: s.contracts.total });
  summary.addRow({ label: 'New contracts started', value: s.contracts.created });
  summary.addRow({ label: 'Contracts completed', value: s.contracts.completed });
  summary.addRow({ label: 'Contracts still open', value: s.contracts.open });
  summary.addRow({ label: 'Contracts overdue', value: s.contracts.overdue });
  summary.addRow({ label: 'Work items completed', value: s.tasks.completed });
  summary.addRow({ label: 'Work items due this month', value: s.tasks.due });
  summary.addRow({ label: 'Work completed on time', value: s.tasks.onTime });
  summary.addRow({ label: 'On-time rate', value: `${s.tasks.onTimeRate}%` });
  summary.addRow({ label: 'Active workers', value: s.workers.active });
  summary.addRow({ label: 'Planned workdays', value: s.workers.plannedDays });
  styleHeader(summary.getRow(1));
  summary.getColumn('label').font = { bold: true };

  const contracts = workbook.addWorksheet('Contracts');
  contracts.columns = [
    { header: 'Client', key: 'client', width: 26 },
    { header: 'Contract', key: 'title', width: 38 },
    { header: 'Status', key: 'status', width: 14 },
    { header: 'Start date', key: 'start', width: 13 },
    { header: 'Due date', key: 'due', width: 13 },
    { header: 'Completed on', key: 'completed', width: 14 },
    { header: 'Total work items', key: 'total', width: 16 },
    { header: 'Completed work items', key: 'done', width: 18 },
    { header: 'Completed this month', key: 'month', width: 20 },
    { header: 'Progress', key: 'percent', width: 11 },
    { header: 'Workers', key: 'workers', width: 32 },
    { header: 'Description', key: 'description', width: 50 },
  ];
  for (const c of report.contracts) {
    contracts.addRow({
      client: c.clientName,
      title: c.title,
      status: statusLabel(c.status),
      start: fmtDate(c.startDate),
      due: fmtDate(c.dueDate),
      completed: fmtDate(c.completedAt),
      total: c.tasks.total,
      done: c.tasks.completed,
      month: c.tasks.completedThisMonth,
      percent: `${c.tasks.percent}%`,
      workers: workersText(c.workers),
      description: c.description || '',
    });
  }
  styleHeader(contracts.getRow(1));
  contracts.views = [{ state: 'frozen', ySplit: 1 }];
  contracts.autoFilter = { from: 'A1', to: 'L1' };

  const work = workbook.addWorksheet('Completed work');
  work.columns = [
    { header: 'Completed on', key: 'completed', width: 14 },
    { header: 'Work item', key: 'title', width: 45 },
    { header: 'Contract', key: 'contract', width: 34 },
    { header: 'Client', key: 'client', width: 26 },
    { header: 'Due date', key: 'due', width: 13 },
    { header: 'On time', key: 'ontime', width: 10 },
    { header: 'Workers', key: 'workers', width: 30 },
  ];
  for (const w of report.completedWork) {
    work.addRow({
      completed: fmtDate(w.completedAt),
      title: w.title,
      contract: w.contractTitle,
      client: w.clientName,
      due: fmtDate(w.dueDate),
      ontime: w.onTime ? 'Yes' : 'No',
      workers: workersText(w.workers),
    });
  }
  styleHeader(work.getRow(1));
  work.views = [{ state: 'frozen', ySplit: 1 }];
  work.autoFilter = { from: 'A1', to: 'G1' };

  const workers = workbook.addWorksheet('Workers');
  workers.columns = [
    { header: 'Worker', key: 'name', width: 28 },
    { header: 'Planned days', key: 'days', width: 14 },
    { header: 'Contracts planned', key: 'contracts', width: 18 },
    { header: 'Work items completed', key: 'completed', width: 21 },
    { header: 'Still open at month end', key: 'pending', width: 23 },
  ];
  for (const w of report.workers) {
    workers.addRow({
      name: w.name,
      days: w.plannedDays,
      contracts: w.plannedContracts,
      completed: w.tasksCompleted,
      pending: w.tasksPending,
    });
  }
  styleHeader(workers.getRow(1));
  workers.views = [{ state: 'frozen', ySplit: 1 }];

  if (report.notes.length) {
    const notes = workbook.addWorksheet('Notes');
    notes.columns = [
      { header: 'Date', key: 'date', width: 14 },
      { header: 'Worker', key: 'author', width: 26 },
      { header: 'Contract', key: 'contract', width: 34 },
      { header: 'Note', key: 'message', width: 70 },
    ];
    for (const n of report.notes) {
      notes.addRow({ date: fmtDate(n.createdAt), author: n.authorName, contract: n.contractTitle, message: n.message });
    }
    styleHeader(notes.getRow(1));
    notes.views = [{ state: 'frozen', ySplit: 1 }];
  }

  return workbook.xlsx.writeBuffer();
}

export const EXPORT_FORMATS = {
  pdf: {
    extension: 'pdf',
    contentType: 'application/pdf',
    build: buildPdf,
  },
  docx: {
    extension: 'docx',
    contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    build: buildDocx,
  },
  xlsx: {
    extension: 'xlsx',
    contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    build: buildXlsx,
  },
};

export async function buildExport(report, format) {
  const spec = EXPORT_FORMATS[format];
  if (!spec) throw new Error(`Unknown export format: ${format}`);
  const body = await spec.build(report);
  return { body: Buffer.from(body), extension: spec.extension, contentType: spec.contentType };
}
