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

test('preset file ships verified 2026–2027 weekdays only', () => {
  assert.ok(preset.holidays.length > 0);
  assert.match(preset.source, /人事行政總處/);
  assert.equal(preset.verified, true);
  assert.ok(preset.sources.length >= 2);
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

test('preset matches the official 2026 and 2027 calendars', () => {
  const dates2026 = presetDatesInRange(preset, { year: '2026' }).map((h) => h.date);
  assert.deepEqual(dates2026, [
    '2026-01-01',
    '2026-02-16',
    '2026-02-17',
    '2026-02-18',
    '2026-02-19',
    '2026-02-20',
    '2026-02-27',
    '2026-04-03',
    '2026-04-06',
    '2026-05-01',
    '2026-06-19',
    '2026-09-25',
    '2026-09-28',
    '2026-10-09',
    '2026-10-26',
    '2026-12-25',
  ]);

  const dates2027 = presetDatesInRange(preset, { year: '2027' }).map((h) => h.date);
  assert.deepEqual(dates2027, [
    '2027-01-01',
    '2027-02-04',
    '2027-02-05',
    '2027-02-08',
    '2027-02-09',
    '2027-02-10',
    '2027-03-01',
    '2027-04-05',
    '2027-04-06',
    '2027-04-30',
    '2027-06-09',
    '2027-09-15',
    '2027-09-28',
    '2027-10-11',
    '2027-10-25',
    '2027-12-24',
    '2027-12-31',
  ]);

  const names = indexPresetNames(preset);
  assert.equal(names.get('2027-02-04'), '小年夜（農曆除夕前一日）');
  assert.equal(names.get('2027-02-10'), '春節補假（初二逢週日）');
  assert.equal(names.get('2027-04-06'), '兒童節補假');
  assert.equal(names.get('2027-12-31'), '開國紀念日補假');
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
