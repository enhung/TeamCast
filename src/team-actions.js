/**
 * Team-wide holiday operations with optimistic UI and rollback.
 *
 * Each `plan*` helper is pure: it takes the current entries/holiday names and
 * returns the next state plus the exact writes needed. `runTeamChange` applies
 * the plan optimistically, persists it, and on failure restores the previous
 * state and (optionally) re-syncs the affected dates from the adapter, so a
 * partially successful batch cannot leave the screen showing unsaved data.
 */

import { applyTeamHoliday, removeTeamHoliday } from './holidays.js';
import { entryKey } from './entries.js';

function cloneState(entries, holidayNames) {
  return {
    entries: entries.map((entry) => ({ ...entry })),
    holidayNames: { ...holidayNames },
  };
}

function changedSince(beforeMap, after) {
  return after.filter((entry) => {
    const old = beforeMap.get(entryKey(entry.memberUpn, entry.date));
    return (
      !old ||
      old.code !== entry.code ||
      old.location !== entry.location ||
      old.leaveType !== entry.leaveType ||
      old.note !== entry.note
    );
  });
}

/**
 * Plan "set a team holiday on one date".
 * @returns {{entries: any[], holidayNames: Record<string,string>, upserts: any[], deletes: any[], dates: string[]}}
 */
export function planTeamHoliday({
  entries,
  holidayNames,
  members,
  date,
  name = '',
  overwrite = false,
}) {
  const before = new Map(entries.map((entry) => [entryKey(entry.memberUpn, entry.date), entry]));
  const result = applyTeamHoliday(entries, { date, members, overwrite });
  const nextNames = { ...holidayNames };
  if (name) nextNames[date] = name;
  else delete nextNames[date];
  return {
    entries: result.entries,
    holidayNames: nextNames,
    upserts: changedSince(before, result.entries),
    deletes: [],
    dates: [date],
  };
}

/** Plan "remove the team holiday on one date". */
export function planRemoveTeamHoliday({ entries, holidayNames, members, date }) {
  const upns = new Set(members.map((member) => member.upn.toLowerCase()));
  const deletes = entries
    .filter(
      (entry) =>
        entry.date === date &&
        entry.code === 'N' &&
        upns.has(entry.memberUpn.toLowerCase()),
    )
    .map((entry) => ({
      memberUpn: entry.memberUpn,
      date: entry.date,
      expected: { ...entry },
    }));
  const result = removeTeamHoliday(entries, { date, members });
  const nextNames = { ...holidayNames };
  delete nextNames[date];
  return {
    entries: result.entries,
    holidayNames: nextNames,
    upserts: [],
    deletes,
    dates: [date],
  };
}

/**
 * Plan applying a holiday preset (array of `{date, name}`).
 * @returns {{entries: any[], holidayNames: Record<string,string>, upserts: any[], deletes: any[], dates: string[], skipped: number}}
 */
export function planHolidayPreset({
  entries,
  holidayNames,
  members,
  presetDates,
  overwrite = false,
}) {
  const before = new Map(entries.map((entry) => [entryKey(entry.memberUpn, entry.date), entry]));
  let nextEntries = entries;
  let skipped = 0;
  const nextNames = { ...holidayNames };
  const dates = [];
  for (const item of presetDates) {
    const result = applyTeamHoliday(nextEntries, {
      date: item.date,
      members,
      overwrite,
    });
    nextEntries = result.entries;
    skipped += result.skipped;
    dates.push(item.date);
    if (item.name) nextNames[item.date] = item.name;
  }
  return {
    entries: nextEntries,
    holidayNames: nextNames,
    upserts: changedSince(before, nextEntries),
    deletes: [],
    dates,
    skipped,
  };
}

/**
 * Undo only the keys this plan touched, keeping any other successful changes
 * made while the write was in flight.
 */
export function revertPlannedChange({ current, before, planned }) {
  const touched = new Set();
  for (const entry of planned.upserts ?? []) {
    touched.add(entryKey(entry.memberUpn, entry.date));
  }
  for (const entry of planned.deletes ?? []) {
    touched.add(entryKey(entry.memberUpn, entry.date));
  }

  const beforeMap = new Map(
    before.entries.map((entry) => [entryKey(entry.memberUpn, entry.date), entry]),
  );
  const entries = current.entries
    .filter((entry) => !touched.has(entryKey(entry.memberUpn, entry.date)))
    .map((entry) => ({ ...entry }));
  for (const key of touched) {
    const old = beforeMap.get(key);
    if (old) entries.push({ ...old });
  }

  const holidayNames = { ...current.holidayNames };
  for (const date of new Set(planned.dates ?? [])) {
    if (Object.prototype.hasOwnProperty.call(before.holidayNames, date)) {
      holidayNames[date] = before.holidayNames[date];
    } else {
      delete holidayNames[date];
    }
  }
  return { entries, holidayNames };
}

function mergeSavedEntries(currentEntries, savedEntries) {
  const saved = new Map(
    savedEntries.map((entry) => [entryKey(entry.memberUpn, entry.date), entry]),
  );
  const entries = currentEntries.map((entry) => {
    const fresh = saved.get(entryKey(entry.memberUpn, entry.date));
    return fresh ? { ...entry, ...fresh } : entry;
  });
  for (const [key, fresh] of saved) {
    if (!entries.some((entry) => entryKey(entry.memberUpn, entry.date) === key)) {
      entries.push({ ...fresh });
    }
  }
  return entries;
}

/**
 * Run a planned team change optimistically.
 *
 * @param {Object} opts
 * @param {{upsertEntries: Function, deleteEntry: Function}} opts.adapter
 * @param {any[]} opts.entries current entries
 * @param {Record<string,string>} opts.holidayNames current names
 * @param {(state: {entries: any[], holidayNames: Record<string,string>}) => any} opts.plan
 * @param {(state: {entries: any[], holidayNames: Record<string,string>}) => void} opts.commit
 * @param {() => {entries: any[], holidayNames: Record<string,string>}} [opts.getCurrent]
 * @param {(info: {planned: any, before: any}) => Promise<{entries?: any[], holidayNames?: Record<string,string>}|null>} [opts.resync]
 */
export async function runTeamChange({
  adapter,
  entries,
  holidayNames,
  plan,
  commit,
  getCurrent,
  resync,
}) {
  const before = cloneState(entries, holidayNames);
  let planned;
  try {
    planned = plan(before);
  } catch (error) {
    return { ok: false, ...before, error };
  }

  commit({ entries: planned.entries, holidayNames: planned.holidayNames });

  try {
    const saved = planned.upserts?.length
      ? await adapter.upsertEntries(planned.upserts)
      : [];
    for (const item of planned.deletes ?? []) {
      if (item.expected) {
        await adapter.deleteEntry(item.memberUpn, item.date, { expected: item.expected });
      } else {
        await adapter.deleteEntry(item.memberUpn, item.date);
      }
    }

    // Keep any etags returned by the backend (Graph advances them on every
    // write). Without this the next team action in this session would use a
    // stale expected etag and report a false conflict.
    const current =
      typeof getCurrent === 'function'
        ? getCurrent()
        : { entries: planned.entries, holidayNames: planned.holidayNames };
    const next = {
      entries: mergeSavedEntries(current.entries, Array.isArray(saved) ? saved : []),
      holidayNames: current.holidayNames ?? planned.holidayNames,
    };
    commit(next);
    return {
      ok: true,
      entries: next.entries,
      holidayNames: next.holidayNames,
      upserted: planned.upserts?.length ?? 0,
      deleted: planned.deletes?.length ?? 0,
      skipped: planned.skipped ?? 0,
    };
  } catch (error) {
    // Undo only this plan's keys so unrelated edits made meanwhile survive.
    const current = typeof getCurrent === 'function' ? getCurrent() : before;
    const reverted = revertPlannedChange({ current, before, planned });
    commit(reverted);

    // ...then reconcile the touched cells with the server if a write partially
    // succeeded. Resync is expected to keep unrelated cells untouched.
    if (typeof resync === 'function') {
      try {
        const fresh = await resync({ planned, before, reverted });
        if (fresh) {
          const restored = {
            entries: fresh.entries ?? reverted.entries,
            holidayNames: fresh.holidayNames ?? reverted.holidayNames,
          };
          commit(restored);
          return { ok: false, ...restored, error };
        }
      } catch {
        /* keep the local rollback */
      }
    }
    return { ok: false, ...reverted, error };
  }
}
