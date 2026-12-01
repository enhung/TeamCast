import test from 'node:test';
import assert from 'node:assert/strict';

import {
  planHolidayPreset,
  planRemoveTeamHoliday,
  planTeamHoliday,
  runTeamChange,
} from '../src/team-actions.js';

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

function fakeAdapter({ failUpsertAfter = Infinity, failDeleteAfter = Infinity } = {}) {
  const state = { upserts: [], deletes: [] };
  return {
    async upsertEntries(list) {
      for (const item of list) {
        if (state.upserts.length >= failUpsertAfter) throw new Error('write failed');
        state.upserts.push(item);
      }
    },
    async deleteEntry(memberUpn, date) {
      if (state.deletes.length >= failDeleteAfter) throw new Error('delete failed');
      state.deletes.push({ memberUpn, date });
    },
    async listEntries() {
      return [];
    },
    get upserts() {
      return state.upserts;
    },
    get deletes() {
      return state.deletes;
    },
  };
}

function recorder() {
  const calls = [];
  return {
    calls,
    commit(next) {
      calls.push({
        entries: next.entries.map((e) => ({ ...e })),
        holidayNames: { ...next.holidayNames },
      });
    },
  };
}

test('planTeamHoliday sets N and only upserts changed cells', () => {
  const date = '2026-12-01';
  const entries = [
    entry('a@x.com', date, 'O'),
    entry('b@x.com', date, 'B', { location: 'Tokyo' }),
    entry('c@x.com', date, 'P', { leaveType: 'sick' }),
  ];
  const plan = planTeamHoliday({ entries, holidayNames: {}, members, date, name: '測試假日' });
  assert.equal(plan.upserts.length, 1);
  assert.equal(plan.upserts[0].memberUpn, 'a@x.com');
  assert.equal(plan.entries.find((e) => e.memberUpn === 'b@x.com').code, 'B');
  assert.equal(plan.entries.find((e) => e.memberUpn === 'c@x.com').code, 'P');
  assert.deepEqual(plan.holidayNames, { [date]: '測試假日' });
  assert.deepEqual(plan.dates, [date]);
});

test('planTeamHoliday with overwrite replaces B and P too', () => {
  const date = '2026-12-02';
  const entries = [
    entry('a@x.com', date, 'B', { location: 'Tokyo' }),
    entry('b@x.com', date, 'P', { leaveType: 'annual' }),
  ];
  const plan = planTeamHoliday({
    entries,
    holidayNames: { [date]: '舊名稱' },
    members: members.slice(0, 2),
    date,
    overwrite: true,
  });
  assert.equal(plan.upserts.length, 2);
  assert.ok(plan.entries.every((e) => e.code === 'N'));
  assert.deepEqual(plan.holidayNames, {});
});

test('planTeamHoliday preserves the original etag on changed cells', () => {
  const date = '2026-12-05';
  const plan = planTeamHoliday({
    entries: [{ ...entry('a@x.com', date, 'O'), etag: 'W/"7"' }],
    holidayNames: {},
    members: members.slice(0, 1),
    date,
  });
  assert.equal(plan.upserts.length, 1);
  assert.equal(plan.upserts[0].etag, 'W/"7"');
});

test('planRemoveTeamHoliday deletes N cells and the name', () => {
  const date = '2026-12-03';
  const entries = [
    entry('a@x.com', date, 'N'),
    entry('b@x.com', date, 'N'),
    entry('c@x.com', date, 'O'),
    entry('a@x.com', '2026-12-04', 'N'),
  ];
  const plan = planRemoveTeamHoliday({
    entries,
    holidayNames: { [date]: '假日', '2026-12-04': '別天' },
    members,
    date,
  });
  assert.equal(plan.deletes.length, 2);
  assert.equal(plan.entries.length, 2);
  assert.deepEqual(plan.holidayNames, { '2026-12-04': '別天' });
  assert.equal(plan.entries.some((e) => e.date === date && e.code === 'N'), false);
});

test('planHolidayPreset applies several dates and counts skipped cells', () => {
  const presetDates = [
    { date: '2027-01-01', name: '開國紀念日' },
    { date: '2027-02-04', name: '小年夜' },
  ];
  const entries = [entry('a@x.com', '2027-01-01', 'B', { location: 'Tokyo' })];
  const plan = planHolidayPreset({
    entries,
    holidayNames: {},
    members: members.slice(0, 2),
    presetDates,
  });
  assert.equal(plan.upserts.length, 3); // 1/1: b; 2/4: a+b
  assert.equal(plan.skipped, 1);
  assert.deepEqual(plan.holidayNames, {
    '2027-01-01': '開國紀念日',
    '2027-02-04': '小年夜',
  });
  assert.deepEqual(plan.dates, ['2027-01-01', '2027-02-04']);
});

test('runTeamChange commits optimistically and persists on success', async () => {
  const adapter = fakeAdapter();
  const rec = recorder();
  const result = await runTeamChange({
    adapter,
    entries: [entry('a@x.com', '2026-12-01', 'O')],
    holidayNames: {},
    plan: (state) =>
      planTeamHoliday({
        ...state,
        members,
        date: '2026-12-01',
        name: '假日',
      }),
    commit: rec.commit,
  });
  assert.equal(result.ok, true);
  // one optimistic commit, then one after the adapter returns (fresh etags)
  assert.equal(rec.calls.length, 2);
  assert.equal(rec.calls[0].holidayNames['2026-12-01'], '假日');
  assert.equal(rec.calls[1].holidayNames['2026-12-01'], '假日');
  assert.equal(adapter.upserts.length, 3);
});

test('runTeamChange rolls entries and names back when the write fails', async () => {
  const adapter = fakeAdapter({ failUpsertAfter: 0 });
  const rec = recorder();
  const before = {
    entries: [entry('a@x.com', '2026-12-01', 'O', { note: 'keep me' })],
    holidayNames: { '2026-12-01': '舊名' },
  };
  const result = await runTeamChange({
    adapter,
    ...before,
    plan: (state) =>
      planTeamHoliday({
        ...state,
        members,
        date: '2026-12-01',
        name: '新名',
        overwrite: true,
      }),
    commit: rec.commit,
  });

  assert.equal(result.ok, false);
  assert.match(result.error.message, /write failed/);
  assert.equal(rec.calls.length, 2);
  assert.equal(rec.calls[1].entries[0].code, 'O');
  assert.equal(rec.calls[1].entries[0].note, 'keep me');
  assert.deepEqual(rec.calls[1].holidayNames, { '2026-12-01': '舊名' });
});

test('runTeamChange re-syncs after a partially successful batch', async () => {
  const adapter = fakeAdapter({ failUpsertAfter: 1 });
  const rec = recorder();
  const before = {
    entries: [entry('a@x.com', '2026-12-01', 'O')],
    holidayNames: {},
  };
  const partial = [entry('a@x.com', '2026-12-01', 'N')];

  const result = await runTeamChange({
    adapter,
    ...before,
    plan: (state) =>
      planTeamHoliday({
        ...state,
        members,
        date: '2026-12-01',
        overwrite: false,
      }),
    commit: rec.commit,
    resync: async ({ planned }) => ({
      entries: partial,
      holidayNames: planned.holidayNames,
    }),
  });

  assert.equal(result.ok, false);
  assert.equal(rec.calls.length, 3); // optimistic, rollback, resynced
  assert.equal(rec.calls[1].entries[0].code, 'O');
  assert.equal(rec.calls[2].entries[0].code, 'N');
  assert.equal(result.entries[0].code, 'N');
});

test('runTeamChange restores deleted holiday cells when delete fails', async () => {
  const adapter = fakeAdapter({ failDeleteAfter: 1 });
  const rec = recorder();
  const before = {
    entries: [
      entry('a@x.com', '2026-12-02', 'N'),
      entry('b@x.com', '2026-12-02', 'N'),
    ],
    holidayNames: { '2026-12-02': '假日' },
  };

  const result = await runTeamChange({
    adapter,
    ...before,
    plan: (state) =>
      planRemoveTeamHoliday({ ...state, members, date: '2026-12-02' }),
    commit: rec.commit,
    resync: async () => before,
  });

  assert.equal(result.ok, false);
  assert.equal(adapter.deletes.length, 1);
  assert.equal(rec.calls[1].entries.length, 2);
  assert.deepEqual(rec.calls[2].holidayNames, { '2026-12-02': '假日' });
});

test('rollback only touches planned keys and keeps concurrent successful edits', async () => {
  let screen = {
    entries: [
      entry('a@x.com', '2026-12-01', 'O'),
      entry('b@x.com', '2026-12-01', 'O'),
    ],
    holidayNames: { '2026-12-01': '既有假日' },
  };
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const adapter = {
    async upsertEntries() {
      await gate;
      throw new Error('write failed');
    },
    async deleteEntry() {},
  };

  const pending = runTeamChange({
    adapter,
    entries: screen.entries,
    holidayNames: screen.holidayNames,
    plan: (state) =>
      planTeamHoliday({
        ...state,
        members,
        date: '2026-12-02',
        name: '新假日',
      }),
    commit: (next) => {
      screen = {
        entries: next.entries.map((item) => ({ ...item })),
        holidayNames: { ...next.holidayNames },
      };
    },
    getCurrent: () => screen,
  });

  // Another cell was saved successfully while the holiday write was in flight.
  screen.entries.push(entry('c@x.com', '2026-12-03', 'H', { note: 'concurrent' }));
  screen.holidayNames['2026-12-03'] = '另一天';
  release();
  const result = await pending;

  assert.equal(result.ok, false);
  assert.ok(
    screen.entries.some(
      (item) =>
        item.memberUpn === 'c@x.com' &&
        item.date === '2026-12-03' &&
        item.code === 'H' &&
        item.note === 'concurrent',
    ),
  );
  assert.equal(screen.entries.some((item) => item.date === '2026-12-02'), false);
  assert.equal(screen.holidayNames['2026-12-01'], '既有假日');
  assert.equal(screen.holidayNames['2026-12-03'], '另一天');
  assert.equal(screen.holidayNames['2026-12-02'], undefined);
});

test('team holiday removal passes the original etag to deleteEntry', async () => {
  const holiday = {
    ...entry('a@x.com', '2026-12-02', 'N'),
    etag: 'W/"1"',
  };
  let seen;
  const adapter = {
    async upsertEntries() {},
    async deleteEntry(memberUpn, date, options) {
      seen = { memberUpn, date, options };
    },
  };
  const result = await runTeamChange({
    adapter,
    entries: [holiday],
    holidayNames: { '2026-12-02': '假日' },
    plan: (state) =>
      planRemoveTeamHoliday({ ...state, members, date: '2026-12-02' }),
    commit: () => {},
  });
  assert.equal(result.ok, true);
  assert.equal(seen.memberUpn, 'a@x.com');
  assert.equal(seen.options.expected.etag, 'W/"1"');
});

test('runTeamChange keeps the old state when the plan itself throws', async () => {
  const rec = recorder();
  const before = { entries: [], holidayNames: {} };
  const result = await runTeamChange({
    adapter: fakeAdapter(),
    ...before,
    plan: () => {
      throw new Error('bad plan');
    },
    commit: rec.commit,
  });
  assert.equal(result.ok, false);
  assert.equal(rec.calls.length, 0);
  assert.match(result.error.message, /bad plan/);
});
