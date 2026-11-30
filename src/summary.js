/**
 * Aggregations for the manager view: daily counts, weekly totals, fill rate.
 * All functions take a flat entry list and an explicit list of member UPNs so
 * that filtering the roster immediately changes the totals.
 */

import { CODE_IDS } from './codes.js';
import { entryKey } from './entries.js';
import { toISODate } from './dates.js';

export function emptyCounts() {
  /** @type {Record<string, number>} */
  const counts = {};
  for (const code of CODE_IDS) counts[code] = 0;
  counts.blank = 0;
  counts.total = 0;
  return counts;
}

function buildIndex(entries) {
  const map = new Map();
  for (const entry of entries) map.set(entryKey(entry.memberUpn, entry.date), entry);
  return map;
}

function countToday(index, date, memberUpns) {
  const counts = emptyCounts();
  for (const upn of memberUpns) {
    counts.total += 1;
    const entry = index.get(entryKey(upn, date));
    if (!entry || !entry.code) counts.blank += 1;
    else counts[entry.code] += 1;
  }
  return counts;
}

/**
 * Counts for one day.
 * @param {import('./entries.js').Entry[]} entries
 * @param {string} date ISO day
 * @param {string[]} memberUpns members included in the total
 */
export function summarizeDay(entries, date, memberUpns) {
  return countToday(buildIndex(entries), date, memberUpns);
}

/** @returns {Map<string, ReturnType<typeof emptyCounts>>} date → counts */
export function summarizeDays(entries, dates, memberUpns) {
  const index = buildIndex(entries);
  const out = new Map();
  for (const date of dates) out.set(date, countToday(index, date, memberUpns));
  return out;
}

/**
 * Per-week summary: totals per code, filled cells and fill rate.
 * @param {import('./entries.js').Entry[]} entries
 * @param {{days: Date[]}} week
 * @param {string[]} memberUpns
 */
export function summarizeWeek(entries, week, memberUpns) {
  const counts = emptyCounts();
  const index = buildIndex(entries);
  for (const day of week.days) {
    const date = typeof day === 'string' ? day : toISODate(day);
    for (const upn of memberUpns) {
      counts.total += 1;
      const entry = index.get(entryKey(upn, date));
      if (!entry || !entry.code) counts.blank += 1;
      else counts[entry.code] += 1;
    }
  }
  counts.filled = counts.total - counts.blank;
  counts.fillRate = counts.total ? counts.filled / counts.total : 0;
  return counts;
}

/**
 * @param {import('./entries.js').Entry[]} entries
 * @param {{days: Date[]}[]} weeks
 * @param {string[]} memberUpns
 */
export function summarizeWeeks(entries, weeks, memberUpns) {
  return weeks.map((week) => summarizeWeek(entries, week, memberUpns));
}

/** True when every cell of the member row in `dates` has a code. */
export function isRowFilled(entries, memberUpn, dates) {
  const index = buildIndex(entries);
  return dates.every((date) => {
    const entry = index.get(entryKey(memberUpn, date));
    return Boolean(entry && entry.code);
  });
}

export function percent(rate) {
  return `${Math.round(rate * 100)}%`;
}
