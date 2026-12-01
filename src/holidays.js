/**
 * National-holiday helpers.
 *
 * Team holidays are stored as ordinary `N` entries (one per member per date),
 * so the adapter interface does not need a special holiday API. These pure
 * helpers decide which cells a team-holiday action may overwrite and build the
 * resulting entry list.
 */

import { isISODate, parseISODate, workdaysInRange } from './dates.js';
import { entryKey } from './entries.js';

/**
 * Cells that a default team-holiday action overwrites: blank, O and H.
 * B (business trip) and P (leave) are preserved unless `overwrite` is true.
 */
export function shouldOverwrite(entry, { overwrite = false } = {}) {
  if (overwrite) return true;
  if (!entry || !entry.code) return true;
  return entry.code === 'O' || entry.code === 'H' || entry.code === 'N';
}

/**
 * Set a national holiday for every member on `date`.
 * Pure: returns a new entry array; input is not mutated.
 *
 * @param {import('./entries.js').Entry[]} entries
 * @param {{date: string, members: {upn:string, name?:string}[], overwrite?: boolean, note?: string}} opts
 * @returns {{entries: import('./entries.js').Entry[], changed: number, skipped: number}}
 */
export function applyTeamHoliday(entries, { date, members, overwrite = false, note = '' }) {
  if (!isISODate(date)) throw new TypeError(`Invalid holiday date: ${date}`);
  const byKey = new Map(entries.map((entry) => [entryKey(entry.memberUpn, entry.date), entry]));
  const out = entries.map((entry) => ({ ...entry }));
  let changed = 0;
  let skipped = 0;

  for (const member of members) {
    const key = entryKey(member.upn, date);
    const existing = byKey.get(key);
    if (!shouldOverwrite(existing, { overwrite })) {
      skipped += 1;
      continue;
    }
    if (existing && existing.code === 'N' && !note) continue;
    const next = {
      memberUpn: member.upn,
      memberName: member.name ?? existing?.memberName ?? '',
      date,
      code: 'N',
      location: '',
      leaveType: null,
      note: note || existing?.note || '',
    };
    if (existing?.etag) next.etag = existing.etag;
    const index = out.findIndex((entry) => entryKey(entry.memberUpn, entry.date) === key);
    if (index >= 0) out[index] = next;
    else out.push(next);
    changed += 1;
  }

  return { entries: out, changed, skipped };
}

/**
 * Remove a team holiday: delete all N entries on `date` for `members`.
 * Leaves other codes untouched.
 */
export function removeTeamHoliday(entries, { date, members }) {
  if (!isISODate(date)) throw new TypeError(`Invalid holiday date: ${date}`);
  const upns = new Set(members.map((m) => m.upn.toLowerCase()));
  const out = [];
  let removed = 0;
  for (const entry of entries) {
    if (entry.date === date && entry.code === 'N' && upns.has(entry.memberUpn.toLowerCase())) {
      removed += 1;
      continue;
    }
    out.push(entry);
  }
  return { entries: out, removed };
}

/**
 * Days in `[from, to]` that are national holidays according to entries.
 * @returns {Set<string>}
 */
export function holidayDatesFromEntries(entries, { members } = {}) {
  const upns = members ? new Set(members.map((m) => m.upn.toLowerCase())) : null;
  const byDate = new Map();
  for (const entry of entries) {
    if (entry.code !== 'N') continue;
    if (upns && !upns.has(entry.memberUpn.toLowerCase())) continue;
    byDate.set(entry.date, (byDate.get(entry.date) ?? 0) + 1);
  }
  return byDate;
}

/**
 * Load and index a preset file:
 * `{ source, updated, note, holidays: [{date, name}] }`
 * @param {any} preset
 */
export function parsePreset(preset) {
  if (!preset || !Array.isArray(preset.holidays)) {
    throw new TypeError('Holiday preset must contain a holidays array');
  }
  const holidays = preset.holidays.map((item) => {
    if (!isISODate(item.date)) throw new TypeError(`Invalid preset date: ${item.date}`);
    return {
      date: item.date,
      name: String(item.name ?? '').trim(),
      note: String(item.note ?? '').trim(),
    };
  });
  holidays.sort((a, b) => (a.date < b.date ? -1 : 1));
  return {
    source: preset.source ?? '',
    sourceUrl: preset.sourceUrl ?? '',
    sources: Array.isArray(preset.sources) ? preset.sources : [],
    updated: preset.updated ?? '',
    verified: preset.verified === true,
    note: preset.note ?? '',
    holidays,
  };
}

/** Dates from a preset within [from, to] and optionally a calendar year. */
export function presetDatesInRange(preset, { from, to, year }) {
  const holidays = preset.holidays ?? preset;
  return holidays.filter((item) => {
    if (year && Number(item.date.slice(0, 4)) !== Number(year)) return false;
    if (from && item.date < from) return false;
    if (to && item.date > to) return false;
    return true;
  });
}

/** Preset dates that fall on a workday, as `{date, name}`. */
export function presetWorkdays(preset, opts = {}) {
  return presetDatesInRange(preset, opts).filter((item) => {
    const day = parseISODate(item.date).getDay();
    return day !== 0 && day !== 6;
  });
}

/** Workdays between two ISO dates, ascending. */
export function workdaysBetween(from, to) {
  return workdaysInRange(from, to).map((date) => {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  });
}

/** Display helper: name for a date, or empty string. */
export function holidayNameFor(presetIndex, date) {
  return presetIndex?.get?.(date) ?? '';
}

export function indexPresetNames(preset) {
  const map = new Map();
  for (const item of preset?.holidays ?? []) map.set(item.date, item.name);
  return map;
}
