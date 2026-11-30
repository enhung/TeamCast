import test from 'node:test';
import assert from 'node:assert/strict';

import {
  addDays,
  buildWeeks,
  datesOfWeeks,
  diffDays,
  formatDateHeader,
  formatWeekLabel,
  isoWeek,
  parseISODate,
  startOfWeek,
  toISODate,
  weekdayIndex,
  workdaysInRange,
} from '../src/dates.js';

const d = (y, m, day) => new Date(y, m - 1, day);

test('parseISODate / toISODate round-trip without timezone drift', () => {
  const date = parseISODate('2026-11-30');
  assert.equal(date.getFullYear(), 2026);
  assert.equal(date.getMonth(), 10);
  assert.equal(date.getDate(), 30);
  assert.equal(toISODate(date), '2026-11-30');

  // near DST boundaries in other zones, local fields must not shift
  for (const iso of ['2026-03-29', '2026-10-25', '2027-01-01']) {
    assert.equal(toISODate(parseISODate(iso)), iso);
  }
});

test('parseISODate rejects malformed or impossible dates', () => {
  for (const value of ['2026-13-01', '2026-02-30', '2026-1-1', 'abc', '', null, 20261130]) {
    assert.throws(() => parseISODate(value), TypeError);
  }
});

test('weeks start on Monday and move by seven days', () => {
  const monday = d(2026, 11, 30);
  assert.equal(weekdayIndex(monday), 0);
  assert.equal(toISODate(startOfWeek(monday)), '2026-11-30');
  assert.equal(toISODate(startOfWeek(d(2026, 12, 2))), '2026-11-30');
  assert.equal(toISODate(startOfWeek(d(2026, 12, 6))), '2026-11-30');
  assert.equal(toISODate(startOfWeek(d(2026, 12, 7))), '2026-12-07');
});

test('default range is current week + next three weeks (20 workdays)', () => {
  const weeks = buildWeeks(d(2026, 11, 30), 4);
  const dates = datesOfWeeks(weeks).map(toISODate);
  assert.equal(weeks.length, 4);
  assert.equal(dates.length, 20);
  assert.equal(dates[0], '2026-11-30');
  assert.equal(dates.at(-1), '2026-12-25');
  assert.equal(weeks[0].isoWeek, 49);
  assert.equal(weeks[3].isoWeek, 52);
});

test('next week shifts the grid by 7 days', () => {
  const weeks = buildWeeks(d(2026, 11, 30), 4);
  const shifted = buildWeeks(addDays(weeks[0].monday, 7), 4);
  assert.equal(toISODate(shifted[0].days[0]), '2026-12-07');
  assert.equal(toISODate(shifted.at(-1).days[4]), '2027-01-01');
});

test('range survives the year boundary', () => {
  const weeks = buildWeeks(d(2026, 12, 28), 2);
  const dates = datesOfWeeks(weeks).map(toISODate);
  assert.equal(dates[0], '2026-12-28');
  assert.equal(dates.at(-1), '2027-01-08');
  assert.equal(dates.length, 10);
  assert.ok(dates.includes('2027-01-01'));
});

test('ISO week numbers at year boundaries', () => {
  assert.deepEqual(isoWeek(d(2026, 11, 30)), { week: 49, year: 2026 });
  assert.deepEqual(isoWeek(d(2026, 12, 28)), { week: 53, year: 2026 });
  assert.deepEqual(isoWeek(d(2027, 1, 1)), { week: 53, year: 2026 });
  assert.deepEqual(isoWeek(d(2027, 1, 4)), { week: 1, year: 2027 });
  assert.deepEqual(isoWeek(d(2027, 12, 31)), { week: 52, year: 2027 });
});

test('workdays only, weekends excluded', () => {
  const days = workdaysInRange('2026-11-27', '2026-12-01').map(toISODate);
  assert.deepEqual(days, ['2026-11-27', '2026-11-30', '2026-12-01']);
  assert.deepEqual(workdaysInRange('2026-12-05', '2026-12-06'), []);
  assert.deepEqual(workdaysInRange('2026-12-07', '2026-12-04'), []);
});

test('diffDays is DST safe', () => {
  assert.equal(diffDays(d(2026, 3, 28), d(2026, 3, 30)), 2);
  assert.equal(diffDays(d(2026, 12, 31), d(2027, 1, 1)), 1);
});

test('header formatting', () => {
  assert.equal(formatDateHeader(d(2026, 11, 30)), '11/30 (一)');
  assert.equal(formatDateHeader(d(2026, 12, 1), 'en'), '12/01 (Tue)');
  assert.equal(formatWeekLabel(buildWeeks(d(2026, 11, 30), 1)[0]), 'W49 11/30–12/04');
});
