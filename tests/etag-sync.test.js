import test from 'node:test';
import assert from 'node:assert/strict';

import { GraphAdapter } from '../src/adapters/graph-adapter.js';
import { ConflictError } from '../src/adapters/errors.js';
import {
  planHolidayPreset,
  planRemoveTeamHoliday,
  planTeamHoliday,
  runTeamChange,
} from '../src/team-actions.js';
import { createStatefulGraph } from './helpers/stateful-graph.js';

const members = [
  { upn: 'a@x.com', name: 'A' },
  { upn: 'b@x.com', name: 'B' },
];

function entry(memberUpn, date, code) {
  return {
    memberUpn,
    memberName: memberUpn,
    date,
    code,
    location: '',
    leaveType: null,
    note: '',
  };
}

async function setup(initialEntries) {
  const mock = createStatefulGraph(initialEntries);
  const adapter = new GraphAdapter({
    siteId: 'site-1',
    listName: 'TeamCast',
    getToken: async () => 'token',
    fetchImpl: mock.fetchImpl,
  });
  await adapter.init();
  let state = {
    entries: await adapter.listEntries('2026-01-01', '2027-12-31'),
    holidayNames: {},
  };
  const commit = (next) => {
    state = {
      entries: next.entries.map((item) => ({ ...item })),
      holidayNames: { ...next.holidayNames },
    };
  };
  return { adapter, mock, commit, getState: () => state };
}

test('stateful Graph: two consecutive single-cell edits use the fresh etag', async () => {
  const { adapter, mock } = await setup([entry('a@x.com', '2027-01-04', 'O')]);
  const [loaded] = await adapter.listEntries('2027-01-04', '2027-01-04');
  assert.equal(loaded.etag, 'W/"1"');

  const first = await adapter.upsertEntry(
    { ...loaded, code: 'H' },
    { expected: loaded },
  );
  assert.equal(first.etag, 'W/"2"');

  const second = await adapter.upsertEntry(
    { ...first, code: 'P' },
    { expected: first },
  );
  assert.equal(second.etag, 'W/"3"');
  assert.equal(mock.entryFor('a@x.com|2027-01-04').etag, 'W/"3"');

  await assert.rejects(
    () => adapter.upsertEntry({ ...first, code: 'O' }, { expected: loaded }),
    ConflictError,
  );
});

test('stateful Graph: set holiday then immediately remove it', async () => {
  const { adapter, commit, getState, mock } = await setup([
    entry('a@x.com', '2027-01-05', 'O'),
    entry('b@x.com', '2027-01-05', 'H'),
  ]);
  const state = getState();
  const date = '2027-01-05';

  const applied = await runTeamChange({
    adapter,
    entries: state.entries,
    holidayNames: state.holidayNames,
    plan: (current) =>
      planTeamHoliday({
        ...current,
        members,
        date,
        name: '測試假日',
      }),
    commit,
    getCurrent: getState,
  });
  assert.equal(applied.ok, true);
  const afterSet = getState();
  const nCells = afterSet.entries.filter((item) => item.date === date && item.code === 'N');
  assert.equal(nCells.length, 2);
  assert.ok(nCells.every((item) => item.etag));
  assert.ok(nCells.every((item) => item.etag !== 'W/"1"'));
  assert.equal(mock.entryFor('a@x.com|2027-01-05').fields.Code, 'N');

  const removed = await runTeamChange({
    adapter,
    entries: afterSet.entries,
    holidayNames: afterSet.holidayNames,
    plan: (current) =>
      planRemoveTeamHoliday({ ...current, members, date }),
    commit,
    getCurrent: getState,
  });
  assert.equal(removed.ok, true);
  assert.equal(
    getState().entries.filter((item) => item.date === date && item.code === 'N').length,
    0,
  );
  assert.equal(mock.entryFor('a@x.com|2027-01-05'), undefined);
});

test('stateful Graph: apply preset then remove one of its days', async () => {
  const date1 = '2027-02-04';
  const date2 = '2027-02-05';
  const { adapter, commit, getState, mock } = await setup([
    entry('a@x.com', date2, 'O'),
  ]);

  const applied = await runTeamChange({
    adapter,
    entries: getState().entries,
    holidayNames: getState().holidayNames,
    plan: (current) =>
      planHolidayPreset({
        ...current,
        members,
        presetDates: [
          { date: date1, name: '小年夜' },
          { date: date2, name: '除夕' },
        ],
      }),
    commit,
    getCurrent: getState,
  });
  assert.equal(applied.ok, true);
  assert.ok(
    getState()
      .entries.filter((item) => item.code === 'N')
      .every((item) => item.etag),
  );

  const removed = await runTeamChange({
    adapter,
    entries: getState().entries,
    holidayNames: getState().holidayNames,
    plan: (current) =>
      planRemoveTeamHoliday({ ...current, members, date: date1 }),
    commit,
    getCurrent: getState,
  });
  assert.equal(removed.ok, true);
  assert.equal(mock.entryFor(`a@x.com|${date1}`), undefined);
  assert.equal(mock.entryFor(`a@x.com|${date2}`).fields.Code, 'N');
});

test('stateful Graph: bulk fill then a single edit of the same cell', async () => {
  const { adapter } = await setup([
    entry('a@x.com', '2027-03-01', 'O'),
    entry('b@x.com', '2027-03-01', 'H'),
  ]);
  const [first, second] = await adapter.listEntries('2027-03-01', '2027-03-01');
  const targets = [
    { ...first, code: 'N' },
    { ...second, code: 'N' },
  ];

  const result = await adapter.upsertEntries(targets, { detailed: true });
  assert.equal(result.failures.length, 0);
  assert.equal(result.saved.length, 2);
  assert.ok(result.saved.every((item) => item.etag));
  assert.ok(result.saved.every((item) => item.etag !== first.etag));

  const changed = await adapter.upsertEntry(
    { ...result.saved[0], code: 'P' },
    { expected: result.saved[0] },
  );
  assert.ok(changed.etag);
  assert.notEqual(changed.etag, result.saved[0].etag);
});

test('stateful Graph: another writer still causes a conflict', async () => {
  const { adapter, mock } = await setup([entry('a@x.com', '2027-04-01', 'O')]);
  const [loaded] = await adapter.listEntries('2027-04-01', '2027-04-01');
  mock.bumpEtag('a@x.com|2027-04-01');

  await assert.rejects(
    () =>
      adapter.upsertEntry({ ...loaded, code: 'H' }, { expected: loaded }),
    ConflictError,
  );
  assert.equal(mock.entryFor('a@x.com|2027-04-01').fields.Code, 'O');
});
