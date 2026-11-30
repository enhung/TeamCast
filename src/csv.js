/**
 * CSV export.
 *
 * Long format (default):
 *   Member,UPN,Date,Weekday,Code,Location,LeaveType,Note
 * One row per member per day of the visible range, blanks included.
 *
 * Matrix format:
 *   Member,UPN,11/30 (一),12/01 (二),…
 *
 * Output is UTF-8 with BOM so Excel shows Chinese correctly.
 */

import { formatCode } from './codes.js';
import { entryKey } from './entries.js';
import { formatDateHeader, parseISODate, weekdayName } from './dates.js';

export const BOM = '\uFEFF';

export const LONG_COLUMNS = [
  'Member',
  'UPN',
  'Date',
  'Weekday',
  'Code',
  'Location',
  'LeaveType',
  'Note',
];

export function escapeCsvField(value) {
  const text = value === null || value === undefined ? '' : String(value);
  if (/[",\r\n]/.test(text) || /^\s|\s$/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

export function csvRow(fields) {
  return fields.map(escapeCsvField).join(',');
}

function weekdayLabel(date, lang) {
  const name = weekdayName(date, lang);
  return lang === 'en' ? name : `週${name}`;
}

/**
 * @param {Object} opts
 * @param {import('./entries.js').Entry[]} opts.entries
 * @param {{upn:string,name:string}[]} opts.members visible members, in display order
 * @param {(string|Date)[]} opts.dates visible workdays
 * @param {'zh-TW'|'en'} [opts.lang]
 * @param {boolean} [opts.bom]
 */
export function buildLongCsv({ entries, members, dates, lang = 'zh-TW', bom = true }) {
  const index = new Map();
  for (const entry of entries) index.set(entryKey(entry.memberUpn, entry.date), entry);

  const lines = [csvRow(LONG_COLUMNS)];
  for (const member of members) {
    for (const day of dates) {
      const dateObj = typeof day === 'string' ? parseISODate(day) : day;
      const date = typeof day === 'string' ? day : isoOf(day);
      const entry = index.get(entryKey(member.upn, date));
      lines.push(
        csvRow([
          member.name || member.upn,
          member.upn,
          date,
          weekdayLabel(dateObj, lang),
          entry?.code ?? '',
          entry?.location ?? '',
          entry?.leaveType ?? '',
          entry?.note ?? '',
        ]),
      );
    }
  }
  return (bom ? BOM : '') + lines.join('\r\n') + '\r\n';
}

/**
 * @param {Object} opts
 * @param {import('./entries.js').Entry[]} opts.entries
 * @param {{upn:string,name:string}[]} opts.members
 * @param {(string|Date)[]} opts.dates
 * @param {'zh-TW'|'en'} [opts.lang]
 * @param {boolean} [opts.bom]
 */
export function buildMatrixCsv({ entries, members, dates, lang = 'zh-TW', bom = true }) {
  const index = new Map();
  for (const entry of entries) index.set(entryKey(entry.memberUpn, entry.date), entry);

  const header = ['Member', 'UPN', ...dates.map((day) =>
    formatDateHeader(typeof day === 'string' ? parseISODate(day) : day, lang),
  )];
  const lines = [csvRow(header)];
  for (const member of members) {
    const row = [member.name || member.upn, member.upn];
    for (const day of dates) {
      const date = typeof day === 'string' ? day : isoOf(day);
      const entry = index.get(entryKey(member.upn, date));
      row.push(entry ? formatCode(entry, { lang }) : '');
    }
    lines.push(csvRow(row));
  }
  return (bom ? BOM : '') + lines.join('\r\n') + '\r\n';
}

function isoOf(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** Suggested file name: `teamcast-2026-11-30_2026-12-25.csv` */
export function csvFileName(dates, prefix = 'teamcast') {
  const first = dates[0];
  const last = dates[dates.length - 1];
  const iso = (d) => (typeof d === 'string' ? d : isoOf(d));
  return `${prefix}-${iso(first)}_${iso(last)}.csv`;
}
