/**
 * TeamCast controller: wires adapters, state, grid, dialogs and persistence.
 *
 * Modes:
 *  - demo  → localStorage adapter (default when config.js is absent)
 *  - m365  → MSAL + SharePoint List via Microsoft Graph
 */

import {
  addWeeks,
  buildWeeks,
  datesOfWeeks,
  formatRangeLabel,
  startOfWeek,
  toISODate,
  todayISO,
} from './dates.js';
import { entryKey, sameEntry } from './entries.js';
import { ConflictError, BatchWriteError } from './adapters/errors.js';
import {
  indexPresetNames,
  parsePreset,
  presetWorkdays,
  workdaysBetween,
} from './holidays.js';
import {
  planHolidayPreset,
  planRemoveTeamHoliday,
  planTeamHoliday,
  runTeamChange,
} from './team-actions.js';
import { isRowFilled } from './summary.js';
import { csvFileName, buildLongCsv, buildMatrixCsv } from './csv.js';
import { applyI18n, setLang, t } from './i18n.js';
import { createAdapter, isM365Config } from './adapters/factory.js';
import { createMsalAuth } from './adapters/auth-msal.js';
import { LocalStorageAdapter, STORAGE_KEY } from './adapters/local-adapter.js';
import { renderGrid, renderWeeklyStats } from './ui/grid.js';
import { openCellEditor } from './ui/editor.js';
import { openBulk, openExport, openHoliday, openSettings } from './ui/dialogs.js';
import { downloadText } from './ui/dom.js';

const PREFS_KEY = 'teamcast.prefs.v1';
const HOLIDAY_KEY = 'teamcast.holidayNames.v1';
const WEEK_OPTIONS = [1, 2, 4, 6, 8];
const CONFIG = globalThis.TEAMCAST_CONFIG ?? null;

const state = {
  config: CONFIG,
  mode: 'demo',
  adapter: null,
  auth: null,
  me: { upn: '', name: '' },
  members: [],
  entries: [],
  holidayNames: {},
  effectiveNames: {},
  preset: null,
  weekStart: startOfWeek(new Date()),
  weekCount: 4,
  hidden: new Set(),
  onlyUnfilled: false,
  hideFilled: false,
  saveErrors: new Map(),
  lang: 'zh-TW',
  role: 'member',
};

/* ------------------------------------------------------------------ prefs */

function safeStorage() {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

function loadPrefs() {
  const storage = safeStorage();
  let prefs = null;
  try {
    prefs = JSON.parse(storage?.getItem(PREFS_KEY) ?? 'null');
  } catch {
    prefs = null;
  }
  state.lang = prefs?.lang
    ? prefs.lang === 'en'
      ? 'en'
      : 'zh-TW'
    : CONFIG?.locale === 'en'
      ? 'en'
      : 'zh-TW';
  const configured = Number(CONFIG?.defaultWeeks);
  const mobile = globalThis.innerWidth <= 640;
  const configuredWeeks = WEEK_OPTIONS.includes(configured) ? configured : 4;
  const savedWeeks = Number(prefs?.weekCount);
  const weeks = WEEK_OPTIONS.includes(savedWeeks)
    ? savedWeeks
    : mobile
      ? Math.min(configuredWeeks, 2)
      : configuredWeeks;
  state.weekCount = weeks;
  state.onlyUnfilled = Boolean(prefs?.onlyUnfilled);
  state.hideFilled = Boolean(prefs?.hideFilled);
}

function savePrefs() {
  const storage = safeStorage();
  try {
    storage?.setItem(
      PREFS_KEY,
      JSON.stringify({
        lang: state.lang,
        weekCount: state.weekCount,
        onlyUnfilled: state.onlyUnfilled,
        hideFilled: state.hideFilled,
      }),
    );
  } catch {
    /* storage may be full or blocked */
  }
}

/* ------------------------------------------------------------------ state */

function weeks() {
  return buildWeeks(state.weekStart, state.weekCount);
}

function rangeDates() {
  return datesOfWeeks(weeks()).map(toISODate);
}

function rangeStart() {
  return rangeDates()[0];
}

function rangeEnd() {
  return rangeDates().at(-1);
}

function memberByUpn(upn) {
  return state.members.find((m) => m.upn.toLowerCase() === String(upn).toLowerCase()) ?? null;
}

function nameOf(upn) {
  return memberByUpn(upn)?.name ?? '';
}

function findEntry(upn, date) {
  const key = entryKey(upn, date);
  return state.entries.find((entry) => entryKey(entry.memberUpn, entry.date) === key) ?? null;
}

function isManager() {
  if (state.mode === 'demo') return state.role === 'manager';
  const managers = (state.config?.managers ?? []).map((m) => String(m).toLowerCase());
  return managers.includes(String(state.me.upn).toLowerCase());
}

function canEdit(upn) {
  if (isManager()) return true;
  return String(upn).toLowerCase() === String(state.me.upn).toLowerCase();
}

function visibleMembers() {
  const dates = rangeDates();
  let rows = state.members.filter((m) => !state.hidden.has(m.upn));
  if (state.hideFilled) {
    rows = rows.filter((m) => !isRowFilled(state.entries, m.upn, dates));
  }
  return [...rows].sort((a, b) => {
    const aMe = a.upn.toLowerCase() === state.me.upn.toLowerCase();
    const bMe = b.upn.toLowerCase() === state.me.upn.toLowerCase();
    if (aMe !== bMe) return aMe ? -1 : 1;
    return 0;
  });
}

/* --------------------------------------------------------------- optimistic */

function putLocal(entry) {
  const key = entryKey(entry.memberUpn, entry.date);
  const index = state.entries.findIndex((e) => entryKey(e.memberUpn, e.date) === key);
  if (index >= 0) state.entries[index] = entry;
  else state.entries.push(entry);
}

function removeLocal(upn, date) {
  const key = entryKey(upn, date);
  const index = state.entries.findIndex((e) => entryKey(e.memberUpn, e.date) === key);
  if (index >= 0) {
    const [removed] = state.entries.splice(index, 1);
    return removed;
  }
  return null;
}

function entrySnapshot(upn, date) {
  const entry = findEntry(upn, date);
  return entry ? { ...entry } : null;
}

/* ------------------------------------------------------------------ toasts */

export function toast(message, type = 'info') {
  const host = document.getElementById('toasts');
  if (!host) return;
  const node = document.createElement('div');
  node.className = `toast${type === 'error' ? ' is-error' : ''}`;
  node.textContent = message;
  host.append(node);
  setTimeout(() => {
    node.style.opacity = '0';
    node.style.transition = 'opacity .25s';
    setTimeout(() => node.remove(), 260);
  }, type === 'error' ? 6000 : 3000);
}

/* ----------------------------------------------------------------- actions */

async function saveEntry(partial) {
  if (!canEdit(partial.memberUpn)) {
    toast(t('editor.noPermission'), 'error');
    return false;
  }
  let current;
  try {
    current = await latestEntry(partial.memberUpn, partial.date);
  } catch (error) {
    toast(t('toast.loadFailed', { msg: error.message }), 'error');
    return false;
  }
  if (
    Object.prototype.hasOwnProperty.call(partial, 'base') &&
    !sameEntry(current, partial.base)
  ) {
    await handleConflict();
    return false;
  }

  const entry = {
    memberUpn: partial.memberUpn,
    memberName: partial.memberName || nameOf(partial.memberUpn),
    date: partial.date,
    code: partial.code,
    location: partial.code === 'B' ? (partial.location ?? '') : '',
    leaveType: partial.code === 'P' ? (partial.leaveType ?? null) : null,
    note: partial.note ?? '',
  };
  const previous = entrySnapshot(entry.memberUpn, entry.date);
  putLocal(entry);
  renderBoard();
  try {
    const saved = await state.adapter.upsertEntry(entry, { expected: current });
    let persisted = saved;
    if (!persisted?.etag) {
      try {
        const fresh = await latestEntry(entry.memberUpn, entry.date);
        if (fresh) persisted = fresh;
      } catch {
        /* keep the write result; a later refresh will pick up the etag */
      }
    }
    if (persisted) putLocal(persisted);
    state.saveErrors.delete(entryKey(entry.memberUpn, entry.date));
    renderBoard();
    return true;
  } catch (error) {
    if (isConflict(error)) {
      await handleConflict();
      return false;
    }
    if (previous) putLocal(previous);
    else removeLocal(entry.memberUpn, entry.date);
    renderBoard();
    toast(t('toast.saveFailed', { msg: error.message }), 'error');
    return false;
  }
}

async function clearEntry(upn, date, options = {}) {
  if (!canEdit(upn)) {
    toast(t('editor.noPermission'), 'error');
    return false;
  }
  let current;
  try {
    current = await latestEntry(upn, date);
  } catch (error) {
    toast(t('toast.loadFailed', { msg: error.message }), 'error');
    return false;
  }
  if (
    Object.prototype.hasOwnProperty.call(options, 'base') &&
    !sameEntry(current, options.base)
  ) {
    await handleConflict();
    return false;
  }
  if (!current) return true;

  const previous = entrySnapshot(upn, date);
  removeLocal(upn, date);
  renderBoard();
  try {
    await state.adapter.deleteEntry(upn, date, { expected: current });
    state.saveErrors.delete(entryKey(upn, date));
    renderBoard();
    toast(t('toast.cleared'));
    return true;
  } catch (error) {
    if (isConflict(error)) {
      await handleConflict();
      return false;
    }
    if (previous) putLocal(previous);
    renderBoard();
    toast(t('toast.clearFailed', { msg: error.message }), 'error');
    return false;
  }
}

async function latestEntry(upn, date) {
  const rows = await state.adapter.listEntries(date, date);
  const key = entryKey(upn, date);
  return rows.find((entry) => entryKey(entry.memberUpn, entry.date) === key) ?? null;
}

function isConflict(error) {
  return error instanceof ConflictError || error?.name === 'ConflictError';
}

/** Tell the user and reload the authoritative data instead of overwriting. */
async function handleConflict() {
  toast(t('toast.conflict'), 'error');
  try {
    state.members = await state.adapter.listMembers();
    state.me = await state.adapter.getCurrentUser();
    state.role = state.adapter.role ?? state.role;
    state.holidayNames = await loadHolidayNames();
    await refreshEntries();
  } catch {
    /* keep whatever is still readable; the toast already told the user */
  }
  render();
}

async function quickApply(upn, date, code) {
  const existing = findEntry(upn, date);
  const base = existing ? { ...existing } : null;
  if (!code) return clearEntry(upn, date, { base });
  const same = existing?.code === code;
  return saveEntry({
    memberUpn: upn,
    memberName: nameOf(upn),
    date,
    code,
    location: same ? existing.location : '',
    leaveType: same ? existing.leaveType : null,
    note: existing?.note ?? '',
    base,
  });
}

function isHolidayDate(date, existing) {
  return Boolean(state.effectiveNames[date]) || existing?.code === 'N';
}

async function bulkFill({
  upns,
  from,
  to,
  code,
  location,
  leaveType,
  note,
  skipFilled,
  skipHoliday,
}) {
  const editable = upns.filter(canEdit);
  if (!editable.length) {
    toast(t('editor.noPermission'), 'error');
    return;
  }
  const dates = workdaysBetween(from, to);
  const targets = [];
  for (const upn of editable) {
    for (const date of dates) {
      const existing = findEntry(upn, date);
      if (skipFilled && existing) continue;
      if (skipHoliday && code !== 'N' && isHolidayDate(date, existing)) continue;
      targets.push({
        memberUpn: upn,
        memberName: nameOf(upn),
        date,
        code,
        location: code === 'B' ? (location ?? '') : '',
        leaveType: code === 'P' ? (leaveType ?? null) : null,
        note: note ?? '',
      });
    }
  }
  if (!targets.length) {
    toast(t('bulk.nothing'));
    return;
  }
  state.saveErrors = new Map();
  const previous = targets.map((entry) => entrySnapshot(entry.memberUpn, entry.date));
  targets.forEach(putLocal);
  renderBoard();

  let outcome;
  try {
    outcome = await state.adapter.upsertEntries(targets, { detailed: true });
  } catch (error) {
    if (error instanceof BatchWriteError || error?.name === 'BatchWriteError') {
      outcome = { saved: error.saved ?? [], failures: error.failures ?? [] };
    } else {
      // The adapter may have failed before reporting per-entry results; read
      // back what actually persisted and build a failure list from that.
      let server = [];
      try {
        server = await state.adapter.listEntries(dates[0], dates.at(-1));
      } catch {
        /* treat every target as failed below */
      }
      const serverMap = new Map(
        server.map((entry) => [entryKey(entry.memberUpn, entry.date), entry]),
      );
      const savedKeys = new Set();
      const failureMap = new Map();
      for (const target of targets) {
        const key = entryKey(target.memberUpn, target.date);
        if (sameEntry(serverMap.get(key) ?? null, target)) {
          savedKeys.add(key);
        } else {
          failureMap.set(key, { key, status: 0, reason: error.message });
        }
      }
      applyBulkOutcome(
        targets,
        previous,
        savedKeys,
        failureMap,
        server.filter((entry) => savedKeys.has(entryKey(entry.memberUpn, entry.date))),
      );
      return;
    }
  }

  if (Array.isArray(outcome)) outcome = { saved: outcome, failures: [] };
  const savedKeys = new Set(
    (outcome?.saved ?? []).map((entry) => entryKey(entry.memberUpn, entry.date)),
  );
  const failureMap = new Map(
    (outcome?.failures ?? []).map((failure) => [failure.key, failure]),
  );
  applyBulkOutcome(targets, previous, savedKeys, failureMap, outcome?.saved ?? []);
}

function applyBulkOutcome(targets, previous, savedKeys, failureMap, savedEntries = []) {
  for (const entry of savedEntries) putLocal(entry);
  let failed = 0;
  targets.forEach((target, index) => {
    const key = entryKey(target.memberUpn, target.date);
    if (savedKeys.has(key) && !failureMap.has(key)) return;
    failed += 1;
    if (previous[index]) putLocal(previous[index]);
    else removeLocal(target.memberUpn, target.date);
    const failure = failureMap.get(key) ?? { status: 0, reason: 'Not saved' };
    state.saveErrors.set(key, {
      memberUpn: target.memberUpn,
      memberName: target.memberName || nameOf(target.memberUpn),
      date: target.date,
      status: failure.status ?? 0,
      message: failure.reason || 'Unknown error',
    });
  });
  renderBoard();
  if (failed) {
    toast(t('saveErrors.summary', { ok: targets.length - failed, failed }), 'error');
  } else {
    toast(t('bulk.applied', { n: targets.length }));
  }
}

async function setTeamHoliday({ date, name, overwrite = false }) {
  if (!isManager()) {
    toast(t('editor.noPermission'), 'error');
    return;
  }
  const result = await runTeamChange({
    adapter: state.adapter,
    entries: state.entries,
    holidayNames: state.holidayNames,
    plan: ({ entries, holidayNames }) =>
      planTeamHoliday({
        entries,
        holidayNames,
        members: state.members,
        date,
        name,
        overwrite,
      }),
    commit: applyTeamState,
    getCurrent: currentTeamState,
    resync: resyncTeamState,
  });
  await persistHolidayNames();
  if (result.ok) toast(t('toast.saved'));
  else toast(t('toast.saveFailed', { msg: result.error.message }), 'error');
}

async function unsetTeamHoliday(date) {
  if (!isManager()) return;
  const upnSet = new Set(state.members.map((m) => m.upn.toLowerCase()));
  const hasHoliday = state.entries.some(
    (entry) =>
      entry.date === date && entry.code === 'N' && upnSet.has(entry.memberUpn.toLowerCase()),
  );
  if (!hasHoliday) {
    toast(t('holiday.none'));
    return;
  }
  const result = await runTeamChange({
    adapter: state.adapter,
    entries: state.entries,
    holidayNames: state.holidayNames,
    plan: ({ entries, holidayNames }) =>
      planRemoveTeamHoliday({
        entries,
        holidayNames,
        members: state.members,
        date,
      }),
    commit: applyTeamState,
    getCurrent: currentTeamState,
    resync: resyncTeamState,
  });
  await persistHolidayNames();
  if (result.ok) toast(t('holiday.removed', { n: result.deleted }));
  else toast(t('toast.saveFailed', { msg: result.error.message }), 'error');
}

async function applyPreset({ year, onlyRange = false, overwrite = false }) {
  if (!isManager()) return;
  if (!state.preset) {
    toast(t('holiday.noPreset'), 'error');
    return;
  }
  let dates = presetWorkdays(state.preset, { year });
  if (onlyRange) {
    const start = rangeStart();
    const end = rangeEnd();
    dates = dates.filter((item) => item.date >= start && item.date <= end);
  }
  if (!dates.length) {
    toast(t('bulk.nothing'));
    return;
  }

  const result = await runTeamChange({
    adapter: state.adapter,
    entries: state.entries,
    holidayNames: state.holidayNames,
    plan: ({ entries, holidayNames }) =>
      planHolidayPreset({
        entries,
        holidayNames,
        members: state.members,
        presetDates: dates,
        overwrite,
      }),
    commit: applyTeamState,
    getCurrent: currentTeamState,
    resync: resyncTeamState,
  });
  await persistHolidayNames();
  if (result.ok) {
    toast(t('holiday.applied', { n: dates.length, skipped: result.skipped }));
  } else {
    toast(t('toast.saveFailed', { msg: result.error.message }), 'error');
  }
}

function currentTeamState() {
  return { entries: state.entries, holidayNames: state.holidayNames };
}

function applyTeamState(next) {
  state.entries = next.entries;
  state.holidayNames = next.holidayNames;
  renderBoard();
}

/**
 * After a failed team write, re-read the affected dates so the grid matches
 * whatever actually reached the backend (a batch can partially succeed).
 */
async function resyncTeamState({ planned }) {
  const dates = [...new Set(planned.dates ?? [])].sort();
  if (!dates.length) return null;
  const server = await state.adapter.listEntries(dates[0], dates.at(-1));
  const touched = new Set();
  for (const entry of planned.upserts ?? []) {
    touched.add(entryKey(entry.memberUpn, entry.date));
  }
  for (const entry of planned.deletes ?? []) {
    touched.add(entryKey(entry.memberUpn, entry.date));
  }
  const entries = state.entries.filter(
    (entry) => !touched.has(entryKey(entry.memberUpn, entry.date)),
  );
  for (const entry of server) {
    if (touched.has(entryKey(entry.memberUpn, entry.date))) entries.push(entry);
  }
  const holidayNames = { ...state.holidayNames };
  for (const date of dates) {
    const hasN = server.some((entry) => entry.date === date && entry.code === 'N');
    if (!hasN) delete holidayNames[date];
    else if (!holidayNames[date] && planned.holidayNames?.[date]) {
      holidayNames[date] = planned.holidayNames[date];
    }
  }
  return { entries, holidayNames };
}

async function persistHolidayNames() {
  try {
    if (state.mode === 'demo' && state.adapter?.setHolidayNames) {
      await state.adapter.setHolidayNames(state.holidayNames);
    } else {
      safeStorage()?.setItem(HOLIDAY_KEY, JSON.stringify(state.holidayNames));
    }
  } catch {
    /* display-only cache */
  }
}

async function loadHolidayNames() {
  try {
    if (state.mode === 'demo' && state.adapter?.getHolidayNames) {
      return await state.adapter.getHolidayNames();
    }
    return JSON.parse(safeStorage()?.getItem(HOLIDAY_KEY) ?? '{}') ?? {};
  } catch {
    return {};
  }
}

function exportCsv(kind) {
  const members = visibleMembers();
  const dates = rangeDates();
  const payload = {
    entries: state.entries,
    members,
    dates,
    lang: state.lang,
    bom: true,
  };
  const content = kind === 'matrix' ? buildMatrixCsv(payload) : buildLongCsv(payload);
  downloadText(csvFileName(dates), content);
  toast(t('toast.exported'));
}

/* ---------------------------------------------------------------- settings */

async function setRole(role) {
  if (state.mode !== 'demo') return;
  await state.adapter.setRole(role);
  state.role = state.adapter.role;
  render();
}

async function setCurrentUser(upn) {
  if (state.mode !== 'demo') return;
  await state.adapter.setCurrentUser(upn);
  state.me = await state.adapter.getCurrentUser();
  render();
}

async function addMember({ upn, name }) {
  await state.adapter.addMember({ upn, name });
  await reloadMembers();
  render();
}

async function renameMember(upn, name) {
  await state.adapter.renameMember(upn, name);
  await reloadMembers();
  render();
}

async function removeMember(upn) {
  await state.adapter.removeMember(upn);
  state.hidden.delete(upn);
  await reloadMembers();
  render();
}

async function resetDemo() {
  if (state.mode !== 'demo') return;
  await state.adapter.resetDemoData();
  state.hidden.clear();
  state.holidayNames = {};
  state.role = state.adapter.role;
  await reloadMembers();
  await refreshEntries();
  render();
}

async function reloadMembers() {
  state.members = await state.adapter.listMembers();
  state.me = await state.adapter.getCurrentUser();
}

/* ------------------------------------------------------------------ render */

function render() {
  applyI18n(document);
  renderChrome();
  renderFilterList();
  renderBoard();
}

function renderChrome() {
  const demoBadge = document.getElementById('demo-badge');
  demoBadge.hidden = state.mode !== 'demo';
  demoBadge.textContent = t('mode.demo');

  const langButton = document.getElementById('btn-lang');
  langButton.textContent = state.lang === 'zh-TW' ? 'EN' : '中';
  langButton.setAttribute('aria-label', state.lang === 'zh-TW' ? 'Switch to English' : '切換為中文');

  document.getElementById('me-label').textContent = t('me.label', {
    name: `${state.me.name || state.me.upn}${isManager() ? ` · ${t('role.manager')}` : ''}`,
  });

  const roleSwitch = document.getElementById('role-switch');
  roleSwitch.hidden = state.mode !== 'demo';
  for (const button of roleSwitch.querySelectorAll('button')) {
    button.classList.toggle('is-active', button.dataset.role === state.role);
  }

  document.getElementById('week-count').value = String(state.weekCount);
  document.getElementById('range-label').textContent = formatRangeLabel(weeks(), state.lang);
  document.getElementById('filter-count').textContent = t('filters.selected', {
    n: state.members.length - state.hidden.size,
    total: state.members.length,
  });

  document.getElementById('btn-holidays').hidden = !isManager();
  document.getElementById('weekly-card').hidden = !isManager();
  document.getElementById('btn-login').hidden = state.mode !== 'm365' || Boolean(state.me.upn);
  document.getElementById('btn-logout').hidden = state.mode !== 'm365' || !state.me.upn;

  document.getElementById('only-unfilled').checked = state.onlyUnfilled;
  document.getElementById('hide-filled').checked = state.hideFilled;
}

function renderFilterList() {
  const host = document.getElementById('filter-list');
  host.replaceChildren();
  for (const member of state.members) {
    const label = document.createElement('label');
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.checked = !state.hidden.has(member.upn);
    input.dataset.upn = member.upn;
    input.addEventListener('change', () => {
      if (input.checked) state.hidden.delete(member.upn);
      else state.hidden.add(member.upn);
      document.getElementById('filter-count').textContent = t('filters.selected', {
        n: state.members.length - state.hidden.size,
        total: state.members.length,
      });
      renderBoard();
    });
    const text = document.createElement('span');
    text.textContent = member.name || member.upn;
    label.append(input, text);
    host.append(label);
  }
}

function renderBoard() {
  const rows = visibleMembers();
  state.effectiveNames = effectiveHolidayNames();

  renderGrid(document.getElementById('grid'), {
    weeks: weeks(),
    members: rows,
    entries: state.entries,
    meUpn: state.me.upn,
    canEdit,
    canManage: isManager(),
    onlyUnfilled: state.onlyUnfilled,
    saveErrors: state.saveErrors,
    today: todayISO(),
    holidayNames: state.effectiveNames,
    lang: state.lang,
    onOpen: (upn, date) => openCellEditor(ctx, upn, date),
    onQuick: quickApply,
    onShiftRange: (upn, from, to) => {
      const [start, end] = from <= to ? [from, to] : [to, from];
      openBulk(ctx, { upn, from: start, to: end });
    },
  });

  const weeklyHost = document.getElementById('weekly-stats');
  if (isManager()) {
    renderWeeklyStats(weeklyHost, {
      weeks: weeks(),
      entries: state.entries,
      members: rows,
      lang: state.lang,
    });
    const dates = rangeDates();
    const filled =
      state.hideFilled
        ? state.members.filter(
            (m) => !state.hidden.has(m.upn) && isRowFilled(state.entries, m.upn, dates),
          ).length
        : 0;
    const note = document.getElementById('hidden-rows');
    if (state.hideFilled && filled > 0) {
      note.hidden = false;
      note.textContent = t('stats.hiddenRows', { n: filled });
    } else {
      note.hidden = true;
    }
  } else {
    weeklyHost.replaceChildren();
    const note = document.getElementById('hidden-rows');
    note.hidden = true;
  }
  renderSaveErrors();
}

function renderSaveErrors() {
  const host = document.getElementById('save-errors');
  if (!host) return;
  const errors = [...state.saveErrors.values()].sort((a, b) => {
    if (a.date !== b.date) return a.date < b.date ? -1 : 1;
    return String(a.memberName).localeCompare(String(b.memberName));
  });
  if (!errors.length) {
    host.hidden = true;
    host.replaceChildren();
    return;
  }
  host.hidden = false;
  host.replaceChildren();

  const head = document.createElement('div');
  head.className = 'save-errors-head';
  const title = document.createElement('strong');
  title.textContent = t('saveErrors.title', { n: errors.length });
  const clear = document.createElement('button');
  clear.type = 'button';
  clear.className = 'link-btn';
  clear.textContent = t('saveErrors.clear');
  clear.addEventListener('click', () => {
    state.saveErrors = new Map();
    renderBoard();
  });
  head.append(title, clear);

  const list = document.createElement('ul');
  list.className = 'save-errors-list';
  for (const error of errors) {
    const item = document.createElement('li');
    item.textContent = t('saveErrors.item', {
      name: error.memberName || error.memberUpn,
      date: error.date,
      message: error.status ? `[${error.status}] ${error.message}` : error.message,
    });
    list.append(item);
  }
  host.append(head, list);
}

function effectiveHolidayNames() {
  const names = {};
  if (state.preset) {
    const presetNames = indexPresetNames(state.preset);
    const nDates = new Set(state.entries.filter((e) => e.code === 'N').map((e) => e.date));
    for (const [date, name] of presetNames) {
      if (nDates.has(date) && name) names[date] = name;
    }
  }
  return { ...names, ...state.holidayNames };
}

/* -------------------------------------------------------------------- data */

async function refreshEntries() {
  if (!state.adapter) return;
  const dates = rangeDates();
  if (!dates.length) {
    state.entries = [];
    return;
  }
  state.entries = await state.adapter.listEntries(dates[0], dates.at(-1));
}

async function shiftWeek(amount) {
  state.weekStart = addWeeks(state.weekStart, amount);
  try {
    await refreshEntries();
  } catch (error) {
    toast(t('toast.loadFailed', { msg: error.message }), 'error');
  }
  render();
}

/* --------------------------------------------------------------------- ctx */

const ctx = {
  state,
  lang: () => state.lang,
  me: () => state.me,
  members: () => state.members,
  memberByUpn,
  getEntry: findEntry,
  canEdit,
  canManage: isManager,
  weeks,
  rangeStart,
  rangeEnd,
  rangeDates,
  holidayNames: () => state.effectiveNames,
  preset: () => state.preset,
  saveEntry,
  clearEntry,
  bulkFill,
  setTeamHoliday,
  removeTeamHoliday: unsetTeamHoliday,
  applyPreset,
  exportCsv,
  toast,
  setRole,
  setCurrentUser,
  addMember,
  renameMember,
  removeMember,
  resetDemo,
  async signOut() {
    await state.auth?.logout();
    globalThis.location.reload();
  },
};

/* --------------------------------------------------------------------- boot */

function showSignin(message = '') {
  document.getElementById('loading').hidden = true;
  document.getElementById('signin').hidden = false;
  document.getElementById('main').hidden = true;
  const error = document.getElementById('signin-error');
  if (message) {
    error.hidden = false;
    error.textContent = t('signin.error', { msg: message });
  }
}

async function loadPreset() {
  try {
    const response = await fetch('./data/holidays-tw-2026-2027.json', { cache: 'no-cache' });
    if (!response.ok) return null;
    return parsePreset(await response.json());
  } catch {
    return null;
  }
}

function bindEvents() {
  globalThis.addEventListener('storage', async (event) => {
    if (state.mode !== 'demo') return;
    if (event.key && event.key !== STORAGE_KEY) return;
    try {
      state.members = await state.adapter.listMembers();
      state.me = await state.adapter.getCurrentUser();
      state.role = state.adapter.role ?? state.role;
      state.holidayNames = await loadHolidayNames();
      await refreshEntries();
      render();
    } catch {
      /* another tab may be mid-write; the next event or action will sync */
    }
  });

  document.getElementById('btn-prev').addEventListener('click', () => shiftWeek(-1));
  document.getElementById('btn-next').addEventListener('click', () => shiftWeek(1));
  document.getElementById('btn-this-week').addEventListener('click', async () => {
    state.weekStart = startOfWeek(new Date());
    await refreshEntries().catch((error) =>
      toast(t('toast.loadFailed', { msg: error.message }), 'error'),
    );
    render();
  });

  document.getElementById('week-count').addEventListener('change', async (event) => {
    state.weekCount = Number(event.target.value);
    savePrefs();
    await refreshEntries().catch((error) =>
      toast(t('toast.loadFailed', { msg: error.message }), 'error'),
    );
    render();
  });

  document.getElementById('btn-lang').addEventListener('click', () => {
    state.lang = state.lang === 'zh-TW' ? 'en' : 'zh-TW';
    setLang(state.lang);
    savePrefs();
    render();
  });

  document.getElementById('only-unfilled').addEventListener('change', (event) => {
    state.onlyUnfilled = event.target.checked;
    savePrefs();
    renderBoard();
  });

  document.getElementById('hide-filled').addEventListener('change', (event) => {
    state.hideFilled = event.target.checked;
    savePrefs();
    renderBoard();
  });

  document.getElementById('filter-all').addEventListener('click', () => {
    state.hidden.clear();
    render();
  });
  document.getElementById('filter-none').addEventListener('click', () => {
    state.hidden = new Set(state.members.map((m) => m.upn));
    render();
  });

  for (const button of document.querySelectorAll('#role-switch button')) {
    button.addEventListener('click', () => setRole(button.dataset.role));
  }

  document.getElementById('btn-bulk').addEventListener('click', () => openBulk(ctx, {}));
  document.getElementById('btn-holidays').addEventListener('click', () => openHoliday(ctx));
  document.getElementById('btn-export').addEventListener('click', () => openExport(ctx));
  document.getElementById('btn-print').addEventListener('click', () => globalThis.print());
  document.getElementById('btn-settings').addEventListener('click', () => openSettings(ctx));

  document.getElementById('btn-signin-popup').addEventListener('click', () => startSignIn(false));
  document.getElementById('btn-signin-redirect').addEventListener('click', () => startSignIn(true));
  document.getElementById('btn-login').addEventListener('click', () => startSignIn(false));
  document.getElementById('btn-logout').addEventListener('click', async () => {
    await state.auth?.logout();
    globalThis.location.reload();
  });
}

async function startSignIn(useRedirect) {
  try {
    if (useRedirect) await state.auth.loginRedirect();
    else await state.auth.login();
    if (!useRedirect) globalThis.location.reload();
  } catch (error) {
    showSignin(error.message);
  }
}

async function boot() {
  loadPrefs();
  setLang(state.lang);
  applyI18n(document);

  if (isM365Config(CONFIG)) {
    try {
      const auth = await createMsalAuth(CONFIG);
      state.auth = auth;
      state.mode = 'm365';
      if (!auth.isSignedIn()) {
        showSignin();
        return;
      }
      const created = await createAdapter(CONFIG, { auth });
      state.adapter = created.adapter;
    } catch (error) {
      console.error(error);
      toast(t('toast.loadFailed', { msg: error.message }), 'error');
      showSignin(error.message);
      return;
    }
  } else {
    try {
      const created = await createAdapter(null, { today: new Date() });
      state.mode = 'demo';
      state.adapter = created.adapter;
      state.role = created.adapter.role ?? 'member';
    } catch (error) {
      console.error(error);
      fallbackDemo(error);
      return;
    }
  }

  try {
    state.me = await state.adapter.getCurrentUser();
    state.members = await state.adapter.listMembers();
  } catch (error) {
    toast(t('toast.loadFailed', { msg: error.message }), 'error');
    if (state.mode === 'm365') {
      showSignin(error.message);
      return;
    }
  }

  state.holidayNames = await loadHolidayNames();
  state.preset = await loadPreset();
  await refreshEntries();

  document.getElementById('loading').hidden = true;
  document.getElementById('signin').hidden = true;
  document.getElementById('main').hidden = false;
  render();
}

function fallbackDemo(error) {
  state.mode = 'demo';
  state.role = 'member';
  let adapter;
  try {
    adapter = new LocalStorageAdapter({ storage: safeStorage() ?? undefined });
    state.adapter = adapter;
  } catch {
    document.getElementById('loading').textContent = `${t('error.title')}: ${error.message}`;
    return;
  }
  adapter
    .init()
    .then(async () => {
      state.me = await adapter.getCurrentUser();
      state.members = await adapter.listMembers();
      state.holidayNames = await loadHolidayNames();
      state.preset = await loadPreset();
      await refreshEntries();
      document.getElementById('loading').hidden = true;
      document.getElementById('main').hidden = false;
      render();
      toast(t('error.config'), 'error');
    })
    .catch((err) => {
      document.getElementById('loading').textContent = `${t('error.title')}: ${err.message}`;
    });
}

bindEvents();
boot().catch((error) => {
  console.error(error);
  const loading = document.getElementById('loading');
  if (loading) loading.textContent = `${t('error.title')}: ${error.message}`;
});
