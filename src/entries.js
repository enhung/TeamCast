/**
 * Entry model: one attendance record = one member × one workday.
 *
 * @typedef {Object} Entry
 * @property {string} memberUpn
 * @property {string} memberName
 * @property {string} date        ISO `YYYY-MM-DD`
 * @property {'O'|'H'|'B'|'N'|'P'} code
 * @property {string} [location]  only for B
 * @property {'annual'|'sick'|'other'|null} [leaveType] only for P
 * @property {string} [note]
 */

import { CODE_IDS } from './codes.js';
import { isISODate } from './dates.js';

export function entryKey(memberUpn, date) {
  return `${String(memberUpn ?? '').trim().toLowerCase()}|${date}`;
}

/**
 * Validate and normalize a raw entry. Throws on invalid data.
 * @returns {Entry}
 */
export function normalizeEntry(raw) {
  if (!raw || typeof raw !== 'object') throw new TypeError('Entry must be an object');
  const memberUpn = String(raw.memberUpn ?? '').trim().toLowerCase();
  if (!memberUpn) throw new TypeError('Entry.memberUpn is required');
  if (!isISODate(raw.date)) throw new TypeError(`Entry.date must be YYYY-MM-DD: ${raw.date}`);
  if (!CODE_IDS.includes(raw.code)) throw new TypeError(`Entry.code invalid: ${raw.code}`);

  const entry = {
    memberUpn,
    memberName: String(raw.memberName ?? '').trim(),
    date: raw.date,
    code: raw.code,
    location: '',
    leaveType: null,
    note: String(raw.note ?? '').trim(),
  };
  if (raw.code === 'B') {
    entry.location = String(raw.location ?? '').trim().replace(/\s+/g, ' ');
  }
  if (raw.code === 'P' && raw.leaveType) {
    if (!['annual', 'sick', 'other'].includes(raw.leaveType)) {
      throw new TypeError(`Entry.leaveType invalid: ${raw.leaveType}`);
    }
    entry.leaveType = raw.leaveType;
  }
  return entry;
}

/** @param {Entry[]} entries @returns {Map<string, Entry>} */
export function indexEntries(entries = []) {
  const map = new Map();
  for (const entry of entries) {
    map.set(entryKey(entry.memberUpn, entry.date), entry);
  }
  return map;
}

export function sortEntries(entries = []) {
  return [...entries].sort((a, b) => {
    if (a.date !== b.date) return a.date < b.date ? -1 : 1;
    return a.memberUpn.localeCompare(b.memberUpn);
  });
}

/** Compare the user-editable fields of two entries (etag/name ignored). */
export function sameEntry(a, b) {
  if (!a && !b) return true;
  if (!a || !b) return false;
  return (
    String(a.memberUpn ?? '').toLowerCase() === String(b.memberUpn ?? '').toLowerCase() &&
    a.date === b.date &&
    a.code === b.code &&
    (a.location ?? '') === (b.location ?? '') &&
    (a.leaveType ?? null) === (b.leaveType ?? null) &&
    (a.note ?? '') === (b.note ?? '')
  );
}

/** Group entries by `YYYY-MM-DD`. */
export function groupByDate(entries = []) {
  const map = new Map();
  for (const entry of entries) {
    if (!map.has(entry.date)) map.set(entry.date, []);
    map.get(entry.date).push(entry);
  }
  return map;
}
