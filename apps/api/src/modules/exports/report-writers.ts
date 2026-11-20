import { createWriteStream } from 'node:fs';
import { once } from 'node:events';
import { finished } from 'node:stream/promises';
import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';

import { neutralize, SLICE, tick, type Cell, type Report } from './report';

// ── CSV ──────────────────────────────────────────────────────────────────────

const csvCell = (v: Cell): string => {
  const s = (() => {
    const n = neutralize(v);
    return n === null ? '' : typeof n === 'boolean' ? (n ? 'YES' : 'NO') : String(n);
  })();
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export async function writeCsv(report: Report, path: string): Promise<void> {
  const out = createWriteStream(path);
  const write = async (line: string): Promise<void> => {
    if (!out.write(line)) await once(out, 'drain');
  };
  // The byte-order mark makes Excel read the file as UTF-8, so names keep their letters.
  await write('\uFEFF');
  await write(`${csvCell(report.title)}\r\n${csvCell(report.subtitle)}\r\n`);
  for (const section of report.sections) {
    await write(`\r\n${csvCell(section.heading)}\r\n`);
    await write(section.columns.map((c) => csvCell(c.label)).join(',') + '\r\n');
    for (let i = 0; i < section.rows.length; i++) {
      await write(section.rows[i]!.map(csvCell).join(',') + '\r\n');
      if (i % SLICE === SLICE - 1) await tick();
    }
  }
  out.end();
  await finished(out);
}

// ── Excel ────────────────────────────────────────────────────────────────────

/** Excel sheet names: at most 31 characters, none of * ? : \ / [ ], and unique. */
function sheetName(heading: string, used: Set<string>): string {
  const base =
    heading
      .replace(/[*?:\\/[\]]/g, ' ')
      .trim()
      .slice(0, 28) || 'Sheet';
  let name = base;
  for (let n = 2; used.has(name.toLowerCase()); n++) name = `${base} ${n}`;
  used.add(name.toLowerCase());
  return name;
}

export async function writeXlsx(report: Report, path: string): Promise<void> {
  // The streaming writer flushes each row to disk, so memory does not grow with the exam.
  const workbook = new ExcelJS.stream.xlsx.WorkbookWriter({ filename: path, useStyles: true });
  workbook.title = report.title;
  const used = new Set<string>();

  for (const section of report.sections) {
    const sheet = workbook.addWorksheet(sheetName(section.heading, used));
    sheet.columns = section.columns.map((c) => ({
      header: c.label,
      width: Math.max(10, Math.min(60, Math.round((c.weight ?? 1) * 14))),
      style: c.align === 'right' ? { alignment: { horizontal: 'right' as const } } : {},
    }));
    const header = sheet.getRow(1);
    header.font = { bold: true };
    header.commit();
    for (let i = 0; i < section.rows.length; i++) {
      sheet.addRow(section.rows[i]!.map(neutralize)).commit();
      if (i % SLICE === SLICE - 1) await tick();
    }
    sheet.commit();
  }
  await workbook.commit();
}

// ── PDF ──────────────────────────────────────────────────────────────────────

/** The built-in PDF fonts cover Latin text only; anything else becomes "?". */
const latin = (s: string): string =>
  s.replace(/[^\x20-\x7E\xA0-\xFF\u2013\u2014\u2018\u2019\u201C\u201D\u2022\u2026]/g, '?');

const text = (v: Cell): string =>
  v === null ? '' : typeof v === 'boolean' ? (v ? 'Yes' : 'No') : latin(String(v));

export async function writePdf(report: Report, path: string): Promise<void> {
  const doc = new PDFDocument({
    size: 'A4',
    layout: 'landscape',
    margin: 36,
    info: { Title: latin(report.title) },
  });
  const out = createWriteStream(path);
  doc.pipe(out);

  const left = doc.page.margins.left;
  const width = doc.page.width - left - doc.page.margins.right;
  const bottom = (): number => doc.page.height - doc.page.margins.bottom;
  const ROW = 17;

  doc.font('Helvetica-Bold').fontSize(16).text(text(report.title), left, doc.y);
  doc.font('Helvetica').fontSize(9).fillColor('#555555').text(text(report.subtitle));
  doc.fillColor('#000000');

  for (const section of report.sections) {
    const total = section.columns.reduce((a, c) => a + (c.weight ?? 1), 0);
    const xs: number[] = [];
    const ws: number[] = [];
    let x = left;
    for (const c of section.columns) {
      const w = ((c.weight ?? 1) / total) * width;
      xs.push(x);
      ws.push(w);
      x += w;
    }

    const cells = (values: Cell[], bold: boolean, y: number): void => {
      doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(8);
      values.forEach((v, i) => {
        doc.text(text(v), xs[i]! + 3, y + 4, {
          width: ws[i]! - 6,
          height: ROW - 4,
          ellipsis: true,
          lineBreak: false,
          align: section.columns[i]!.align ?? 'left',
        });
      });
    };
    const header = (): void => {
      const y = doc.y;
      doc.rect(left, y, width, ROW).fill('#E8ECF1').fillColor('#000000');
      cells(
        section.columns.map((c) => c.label),
        true,
        y,
      );
      doc.y = y + ROW;
    };

    if (doc.y + ROW * 3 > bottom()) doc.addPage();
    doc.moveDown(0.8);
    doc.font('Helvetica-Bold').fontSize(11).text(text(section.heading), left, doc.y);
    doc.moveDown(0.3);
    header();

    for (let i = 0; i < section.rows.length; i++) {
      if (doc.y + ROW > bottom()) {
        doc.addPage();
        header();
      }
      const y = doc.y;
      if (i % 2 === 1) doc.rect(left, y, width, ROW).fill('#F6F8FA').fillColor('#000000');
      cells(section.rows[i]!, false, y);
      doc.y = y + ROW;
      if (i % SLICE === SLICE - 1) await tick();
    }
  }

  doc.end();
  await finished(out);
}
