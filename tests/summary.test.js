import test from 'node:test';
import assert from 'node:assert/strict';

import { buildWeeks } from '../src/dates.js';
import {
  emptyCounts,
  isRowFilled,
  percent,
  summarizeDay,
  summarizeDays,
  summarizeWeek,
  summarizeWeeks,
} from '../src/summary.js';

const entry = (memberUpn, date, code, extra = {}) => ({
  memberUpn,
  memberName: memberUpn,
  date,
  code,
  location: '',
  leaveType: null,
  note: '',
  ...extra,
});

const members = [
  { upn: 'a@x.com', name: 'A' },
  { upn: 'b@x.com', name: 'B' },
  { upn: 'c@x.com', name: 'C' },
];

const entries = [
  entry('a@x.com', '2026-11-30', 'O'),
  entry('a@x.com', '2026-12-01', 'H'),
  entry('b@x.com', '2026-11-30', 'H'),
  entry('b@x.com', '2026-12-01', 'B', { location: 'Tokyo' }),
  entry('b@x.com', '2026-12-02', 'P', { leaveType: 'annual' }),
  entry('c@x.com', '2026-12-04', 'O'),
];

const upns = members.map((m) => m.upn);

test('summarizeDay counts codes and blanks', () => {
  const counts = summarizeDay(entries, '2026-11-30', upns);
  assert.deepEqual(counts, { O: 1, H: 1, B: 0, N: 0, P: 0, blank: 1, total: 3 });
});

test('summarizeDay respects the member filter', () => {
  const counts = summarizeDay(entries, '2026-11-30', ['a@x.com', 'b@x.com']);
  assert.deepEqual(counts, { O: 1, H: 1, B: 0, N: 0, P: 0, blank: 0, total: 2 });
  assert.deepEqual(summarizeDay(entries, '2026-11-30', ['c@x.com']), {
    O: 0,
    H: 0,
    B: 0,
    N: 0,
    P: 0,
    blank: 1,
    total: 1,
  });
});

test('summarizeDays maps every date', () => {
  const map = summarizeDays(entries, ['2026-11-30', '2026-12-02'], upns);
  assert.equal(map.size, 2);
  assert.equal(map.get('2026-12-02').P, 1);
  assert.equal(map.get('2026-12-02').blank, 2);
});

test('summarizeWeek totals and fill rate', () => {
  const weeks = buildWeeks(new Date(2026, 10, 30), 1);
  const counts = summarizeWeek(entries, weeks[0], upns);
  assert.equal(counts.total, 15);
  assert.equal(counts.O, 2);
  assert.equal(counts.H, 2);
  assert.equal(counts.B, 1);
  assert.equal(counts.P, 1);
  assert.equal(counts.N, 0);
  assert.equal(counts.blank, 9);
  assert.equal(counts.filled, 6);
  assert.equal(counts.fillRate, 6 / 15);
  assert.equal(percent(counts.fillRate), '40%');
});

test('summarizeWeeks covers each week', () => {
  const weeks = buildWeeks(new Date(2026, 10, 30), 4);
  const totals = summarizeWeeks(entries, weeks, upns);
  assert.equal(totals.length, 4);
  assert.equal(totals[0].filled, 6);
  assert.equal(totals[3].filled, 0);
  assert.equal(totals[3].blank, 15);
});

test('emptyCounts is a fresh object', () => {
  const a = emptyCounts();
  const b = emptyCounts();
  a.O = 9;
  assert.equal(b.O, 0);
  assert.deepEqual(Object.keys(a), ['O', 'H', 'B', 'N', 'P', 'blank', 'total']);
});

test('isRowFilled', () => {
  const dates = buildWeeks(new Date(2026, 10, 30), 1)[0].days.map((d) => {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  });
  assert.equal(isRowFilled(entries, 'c@x.com', dates), false);
  assert.equal(isRowFilled(entries, 'nobody@x.com', dates), false);
});
