/**
 * A report is plain data: titled sections of columns and rows. The three file
 * writers (CSV, Excel, PDF) all render the same structure, so the formats cannot
 * drift apart, and what is built here is what the screen already shows.
 */
export type Cell = string | number | boolean | null;

export interface Column {
  label: string;
  /** Relative width in the PDF; defaults to 1. */
  weight?: number;
  align?: 'left' | 'right';
}

export interface ReportSection {
  heading: string;
  columns: Column[];
  rows: Cell[][];
}

export interface Report {
  title: string;
  subtitle: string;
  sections: ReportSection[];
}

/** Lets the event loop serve other requests between slices of export work. */
export const tick = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

/** Rows written between yields to the event loop. */
export const SLICE = 40;

/**
 * A cell starting with = + - @ (or a tab / carriage return) is read as a formula
 * by spreadsheet software. Names and question text are typed by humans, so text
 * is prefixed with an apostrophe rather than trusted. Numbers are left alone.
 */
export function neutralize(v: Cell): Cell {
  if (typeof v === 'string' && /^[=+\-@\t\r]/.test(v)) return `'${v}`;
  return v;
}
