import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  applyTeamHoliday,
  indexPresetNames,
  parsePreset,
  presetDatesInRange,
  presetWorkdays,
  removeTeamHoliday,
  shouldOverwrite,
} from '../src/holidays.js';

const members = [
  { upn: 'a@x.com', name: 'A' },
  { upn: 'b@x.com', name: 'B' },
  { upn: 'c@x.com', name: 'C' },
];

const entry = (upn, date, code, extra = {}) => ({
  memberUpn: upn,
  memberName: upn,
  date,
  code,
  location: '',
  leaveType: null,
  note: '',
  ...extra,
});

const preset = parsePreset(
  JSON.parse(
    readFileSync(new URL('../data/holidays-tw-2026-2027.json', import.meta.url), 'utf8'),
  ),
);

test('shouldOverwrite defaults to blank/O/H/N, keeps B/P', () => {
  assert.equal(shouldOverwrite(null), true);
  assert.equal(shouldOverwrite(entry('a', '2026-12-01', 'O')), true);
  assert.equal(shouldOverwrite(entry('a', '2026-12-01', 'H')), true);
  assert.equal(shouldOverwrite(entry('a', '2026-12-01', 'N')), true);
  assert.equal(shouldOverwrite(entry('a', '2026-12-01', 'B')), false);
  assert.equal(shouldOverwrite(entry('a', '2026-12-01', 'P')), false);
  assert.equal(shouldOverwrite(entry('a', '2026-12-01', 'P'), { overwrite: true }), true);
});

test('applyTeamHoliday sets N for all members and keeps B/P by default', () => {
  const date = '2026-12-01';
  const before = [
    entry('a@x.com', date, 'O'),
    entry('b@x.com', date, 'B', { location: 'Tokyo' }),
    entry('c@x.com', date, 'P', { leaveType: 'sick', note: 'clinic' }),
  ];
  const result = applyTeamHoliday(before, { date, members });
  assert.equal(result.changed, 1);
  assert.equal(result.skipped, 2);

  const byUpn = new Map(result.entries.map((e) => [e.memberUpn, e]));
  assert.equal(byUpn.get('a@x.com').code, 'N');
  assert.equal(byUpn.get('b@x.com').code, 'B');
  assert.equal(byUpn.get('b@x.com').location, 'Tokyo');
  assert.equal(byUpn.get('c@x.com').code, 'P');
  assert.equal(byUpn.get('c@x.com').leaveType, 'sick');
  assert.equal(byUpn.get('c@x.com').note, 'clinic');

  // input is not mutated
  assert.equal(before[0].code, 'O');
});

test('applyTeamHoliday creates entries for blank members', () => {
  const result = applyTeamHoliday([], { date: '2027-01-01', members });
  assert.equal(result.entries.length, 3);
  assert.equal(result.changed, 3);
  assert.ok(result.entries.every((e) => e.code === 'N' && e.memberUpn));
});

test('applyTeamHoliday can overwrite B and P on request', () => {
  const date = '2026-12-02';
  const before = [
    entry('a@x.com', date, 'B', { location: 'Tokyo' }),
    entry('b@x.com', date, 'P', { leaveType: 'annual' }),
  ];
  const result = applyTeamHoliday(before, { date, members: members.slice(0, 2), overwrite: true });
  assert.equal(result.entries.length, 2);
  assert.ok(result.entries.every((e) => e.code === 'N'));
  assert.equal(result.entries[0].location, '');
});

test('applyTeamHoliday preserves existing notes and N entries', () => {
  const date = '2026-12-03';
  const before = [
    entry('a@x.com', date, 'O', { note: 'team lunch' }),
    entry('b@x.com', date, 'N'),
  ];
  const result = applyTeamHoliday(before, { date, members: members.slice(0, 2) });
  assert.equal(result.changed, 1);
  assert.equal(result.entries[0].note, 'team lunch');
  assert.equal(result.entries[1].code, 'N');
});

test('applyTeamHoliday rejects invalid dates', () => {
  assert.throws(() => applyTeamHoliday([], { date: '2026-02-30', members }), TypeError);
});

test('removeTeamHoliday removes only N entries for the team', () => {
  const date = '2026-12-04';
  const before = [
    entry('a@x.com', date, 'N'),
    entry('b@x.com', date, 'N'),
    entry('c@x.com', date, 'O'),
    entry('a@x.com', '2026-12-07', 'N'),
  ];
  const result = removeTeamHoliday(before, { date, members });
  assert.equal(result.removed, 2);
  assert.equal(result.entries.length, 2);
  assert.ok(result.entries.some((e) => e.date === '2026-12-07'));
  assert.ok(result.entries.some((e) => e.code === 'O'));
});

test('preset file ships 2026–2027 weekdays only', () => {
  assert.ok(preset.holidays.length > 0);
  assert.match(preset.source, /人事行政總處/);
  assert.ok(preset.holidays.every((h) => /^\d{4}-\d{2}-\d{2}$/.test(h.date)));
  const years = new Set(preset.holidays.map((h) => h.date.slice(0, 4)));
  assert.deepEqual([...years].sort(), ['2026', '2027']);
  for (const holiday of preset.holidays) {
    const day = new Date(`${holiday.date}T00:00:00`).getDay();
    assert.ok(day !== 0 && day !== 6, `${holiday.date} is a weekend`);
    assert.ok(holiday.name.length > 0);
  }
  assert.ok(preset.holidays.some((h) => h.date === '2027-01-01'));
});

test('preset filtering by year and range', () => {
  const y2026 = presetDatesInRange(preset, { year: '2026' });
  assert.ok(y2026.every((h) => h.date.startsWith('2026-')));
  const inRange = presetDatesInRange(preset, { from: '2026-12-01', to: '2026-12-31' });
  assert.deepEqual(inRange.map((h) => h.date), ['2026-12-25']);
  const workdays = presetWorkdays(preset, { year: '2027' });
  assert.ok(workdays.length > 0);
  assert.ok(workdays.every((h) => h.date.startsWith('2027-')));
});

test('indexPresetNames maps dates to names', () => {
  const map = indexPresetNames(preset);
  assert.equal(map.get('2027-01-01'), '開國紀念日');
  assert.equal(map.get('2026-05-01'), '勞動節');
});

test('parsePreset rejects bad input', () => {
  assert.throws(() => parsePreset(null), TypeError);
  assert.throws(() => parsePreset({ holidays: [{ date: '2026-99-99', name: 'x' }] }), TypeError);
});
