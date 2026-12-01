import test from 'node:test';
import assert from 'node:assert/strict';

import {
  DEMO_MEMBERS,
  LocalStorageAdapter,
  STORAGE_KEY,
  memoryStorage,
} from '../src/adapters/local-adapter.js';
import { planTeamHoliday, runTeamChange } from '../src/team-actions.js';
import { ConflictError, BatchWriteError } from '../src/adapters/errors.js';

const TODAY = new Date(2026, 10, 30); // Monday 2026-11-30

async function makeAdapter(opts = {}) {
  const storage = opts.storage ?? memoryStorage();
  const adapter = new LocalStorageAdapter({ storage, today: TODAY, ...opts });
  await adapter.init();
  return { adapter, storage };
}

test('seeds demo roster and sample data on first init', async () => {
  const { adapter } = await makeAdapter();
  const members = await adapter.listMembers();
  assert.equal(members.length, DEMO_MEMBERS.length);
  assert.ok(members.some((m) => m.name === '王小明'));

  const me = await adapter.getCurrentUser();
  assert.equal(me.upn, DEMO_MEMBERS[0].upn);

  const entries = await adapter.listEntries('2026-11-30', '2026-12-25');
  assert.ok(entries.length > 60);
  assert.ok(entries.every((e) => e.date >= '2026-11-30' && e.date <= '2026-12-25'));
  assert.ok(entries.some((e) => e.code === 'B' && e.location));
  assert.ok(entries.some((e) => e.code === 'P' && e.leaveType));
  assert.ok(entries.some((e) => e.note));
});

test('second init reuses stored state instead of reseeding', async () => {
  const storage = memoryStorage();
  const first = new LocalStorageAdapter({ storage, today: TODAY });
  await first.init();
  await first.deleteEntry(DEMO_MEMBERS[0].upn, '2026-11-30');
  const before = (await first.listEntries('2026-11-30', '2026-11-30')).length;

  const second = new LocalStorageAdapter({ storage, today: TODAY });
  await second.init();
  const after = await second.listEntries('2026-11-30', '2026-11-30');
  assert.equal(after.length, before);
});

test('listEntries filters by date range inclusive', async () => {
  const { adapter } = await makeAdapter();
  const oneDay = await adapter.listEntries('2026-12-01', '2026-12-01');
  assert.ok(oneDay.every((e) => e.date === '2026-12-01'));
  const empty = await adapter.listEntries('2030-01-01', '2030-01-31');
  assert.deepEqual(empty, []);
});

test('upsertEntry creates and then updates by member+date key', async () => {
  const { adapter } = await makeAdapter();
  const upn = DEMO_MEMBERS[2].upn;
  const entry = {
    memberUpn: upn,
    memberName: DEMO_MEMBERS[2].name,
    date: '2027-01-04',
    code: 'B',
    location: 'Tokyo',
    leaveType: null,
    note: 'kickoff',
  };
  await adapter.upsertEntry(entry);
  let rows = await adapter.listEntries('2027-01-04', '2027-01-04');
  const mine = rows.filter((e) => e.memberUpn === upn);
  assert.equal(mine.length, 1);
  assert.equal(mine[0].location, 'Tokyo');

  await adapter.upsertEntry({ ...entry, code: 'H', location: 'ignored' });
  rows = await adapter.listEntries('2027-01-04', '2027-01-04');
  const updated = rows.filter((e) => e.memberUpn === upn);
  assert.equal(updated.length, 1);
  assert.equal(updated[0].code, 'H');
  assert.equal(updated[0].location, '');
});

test('upsertEntries saves a batch, deleteEntry removes one cell', async () => {
  const { adapter } = await makeAdapter();
  const upn = DEMO_MEMBERS[1].upn;
  const dates = ['2027-02-01', '2027-02-02'];
  const saved = await adapter.upsertEntries(
    dates.map((date) => ({
      memberUpn: upn,
      memberName: DEMO_MEMBERS[1].name,
      date,
      code: 'H',
    })),
  );
  assert.equal(saved.length, 2);
  assert.equal((await adapter.listEntries('2027-02-01', '2027-02-02')).length, 2);

  await adapter.deleteEntry(upn, '2027-02-01');
  const rows = await adapter.listEntries('2027-02-01', '2027-02-02');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].date, '2027-02-02');
});

test('resetDemoData restores the seed', async () => {
  const { adapter } = await makeAdapter();
  await adapter.deleteEntry(DEMO_MEMBERS[0].upn, '2026-11-30');
  await adapter.addMember({ upn: 'new@x.com', name: '新人' });
  assert.ok((await adapter.listMembers()).some((m) => m.upn === 'new@x.com'));

  await adapter.resetDemoData();
  const members = await adapter.listMembers();
  assert.equal(members.length, DEMO_MEMBERS.length);
  assert.equal(members.some((m) => m.upn === 'new@x.com'), false);
  const day = await adapter.listEntries('2026-11-30', '2026-11-30');
  assert.ok(day.length > 0);
});

test('demo role switch and act-as member', async () => {
  const { adapter } = await makeAdapter();
  assert.equal(adapter.role, 'member');
  assert.equal(adapter.isManager(DEMO_MEMBERS[0].upn), false);

  await adapter.setRole('manager');
  assert.equal(adapter.role, 'manager');

  const target = DEMO_MEMBERS[3];
  await adapter.setCurrentUser(target.upn);
  assert.equal((await adapter.getCurrentUser()).upn, target.upn);

  await adapter.setRole('member');
  assert.equal((await adapter.getCurrentUser()).upn, target.upn);
});

test('editable roster: add, rename, remove', async () => {
  const { adapter } = await makeAdapter();
  await adapter.addMember({ upn: 'New.Member@X.com', name: '新成員' });
  const added = (await adapter.listMembers()).find((m) => m.upn === 'new.member@x.com');
  assert.ok(added);

  await adapter.upsertEntry({
    memberUpn: added.upn,
    memberName: added.name,
    date: '2026-12-02',
    code: 'O',
  });
  await adapter.renameMember(added.upn, '改名後');
  const entries = await adapter.listEntries('2026-12-02', '2026-12-02');
  assert.equal(entries.find((e) => e.memberUpn === added.upn).memberName, '改名後');

  await adapter.removeMember(added.upn);
  assert.equal((await adapter.listMembers()).some((m) => m.upn === added.upn), false);
  assert.equal(
    (await adapter.listEntries('2026-12-02', '2026-12-02')).some((e) => e.memberUpn === added.upn),
    false,
  );

  await assert.rejects(() => adapter.addMember({ upn: DEMO_MEMBERS[0].upn, name: 'dup' }));
});

test('holiday names persist', async () => {
  const { adapter } = await makeAdapter();
  assert.deepEqual(await adapter.getHolidayNames(), {});
  await adapter.setHolidayNames({ '2027-01-01': '開國紀念日' });
  assert.deepEqual(await adapter.getHolidayNames(), { '2027-01-01': '開國紀念日' });
});

function quotaStorage() {
  const base = memoryStorage();
  let writesLeft = Infinity;
  return {
    base,
    storage: {
      getItem: (key) => base.getItem(key),
      setItem: (key, value) => {
        if (writesLeft <= 0) {
          const error = new Error('QuotaExceededError');
          error.name = 'QuotaExceededError';
          throw error;
        }
        writesLeft -= 1;
        base.setItem(key, value);
      },
      removeItem: (key) => base.removeItem(key),
    },
    failAfter(writes) {
      writesLeft = writes;
    },
  };
}

test('a failed write keeps the previous in-memory and persisted state', async () => {
  const q = quotaStorage();
  const adapter = new LocalStorageAdapter({ storage: q.storage, today: TODAY });
  await adapter.init();

  const upn = DEMO_MEMBERS[0].upn;
  const date = '2027-01-04';
  await adapter.upsertEntry({
    memberUpn: upn,
    memberName: DEMO_MEMBERS[0].name,
    date,
    code: 'H',
  });

  q.failAfter(0);
  await assert.rejects(
    () =>
      adapter.upsertEntry({
        memberUpn: upn,
        memberName: DEMO_MEMBERS[0].name,
        date,
        code: 'N',
      }),
    (error) => error.name === 'QuotaExceededError',
  );

  const rows = await adapter.listEntries(date, date);
  assert.equal(rows.find((entry) => entry.memberUpn === upn).code, 'H');

  const persisted = JSON.parse(q.base.getItem(STORAGE_KEY));
  const persistedEntry = persisted.entries.find(
    (entry) => entry.memberUpn === upn && entry.date === date,
  );
  assert.equal(persistedEntry.code, 'H');

  const reloaded = new LocalStorageAdapter({ storage: q.base, today: TODAY });
  await reloaded.init();
  const afterReload = await reloaded.listEntries(date, date);
  assert.equal(
    afterReload.find((entry) => entry.memberUpn === upn && entry.date === date).code,
    'H',
  );
});

test('a failed holiday-name write keeps the previous names', async () => {
  const q = quotaStorage();
  const adapter = new LocalStorageAdapter({ storage: q.storage, today: TODAY });
  await adapter.init();
  await adapter.setHolidayNames({ '2027-01-01': '開國紀念日' });

  q.failAfter(0);
  await assert.rejects(() => adapter.setHolidayNames({ '2027-02-04': '小年夜' }), {
    name: 'QuotaExceededError',
  });
  assert.deepEqual(await adapter.getHolidayNames(), { '2027-01-01': '開國紀念日' });
});

test('a failed batch leaves only the entries that were written', async () => {
  const q = quotaStorage();
  const adapter = new LocalStorageAdapter({ storage: q.storage, today: TODAY });
  await adapter.init();
  const upn = DEMO_MEMBERS[0].upn;

  q.failAfter(1);
  await assert.rejects(
    () =>
      adapter.upsertEntries(
        ['2027-03-01', '2027-03-02', '2027-03-03'].map((date) => ({
          memberUpn: upn,
          memberName: DEMO_MEMBERS[0].name,
          date,
          code: 'O',
        })),
      ),
    (error) => {
      assert.ok(error instanceof BatchWriteError);
      assert.equal(error.saved.length, 1);
      assert.equal(error.failures.length, 2);
      assert.equal(error.failures[0].reason, 'QuotaExceededError');
      return true;
    },
  );

  const rows = await adapter.listEntries('2027-03-01', '2027-03-03');
  assert.deepEqual(rows.map((entry) => entry.date), ['2027-03-01']);
  const persisted = JSON.parse(q.base.getItem(STORAGE_KEY));
  assert.equal(
    persisted.entries.filter((entry) => entry.date.startsWith('2027-03-')).length,
    1,
  );
});

test('a failed delete keeps the entry', async () => {
  const q = quotaStorage();
  const adapter = new LocalStorageAdapter({ storage: q.storage, today: TODAY });
  await adapter.init();
  const upn = DEMO_MEMBERS[0].upn;
  await adapter.upsertEntry({
    memberUpn: upn,
    memberName: DEMO_MEMBERS[0].name,
    date: '2027-04-01',
    code: 'O',
  });

  q.failAfter(0);
  await assert.rejects(() => adapter.deleteEntry(upn, '2027-04-01'), {
    name: 'QuotaExceededError',
  });
  const rows = await adapter.listEntries('2027-04-01', '2027-04-01');
  assert.equal(rows.length, 1);
});

test('concurrent tabs: a stale write is rejected and other cells are merged', async () => {
  const storage = memoryStorage();
  const tabA = new LocalStorageAdapter({ storage, today: TODAY });
  const tabB = new LocalStorageAdapter({ storage, today: TODAY });
  await tabA.init();
  await tabB.init();
  const upn = DEMO_MEMBERS[0].upn;
  const date = '2027-06-01';
  const otherDate = '2027-06-02';

  await tabA.upsertEntry(
    { memberUpn: upn, memberName: DEMO_MEMBERS[0].name, date, code: 'H' },
    { expected: null },
  );

  // Tab B still has the pre-tab-A snapshot (blank cell).
  await assert.rejects(
    () =>
      tabB.upsertEntry(
        { memberUpn: upn, memberName: DEMO_MEMBERS[0].name, date, code: 'O' },
        { expected: null },
      ),
    (error) => error instanceof ConflictError,
  );

  const afterConflict = await tabB.listEntries(date, date);
  assert.equal(afterConflict.find((entry) => entry.memberUpn === upn).code, 'H');

  // A different cell from the stale tab must still be written, not overwrite H.
  await tabB.upsertEntry(
    { memberUpn: upn, memberName: DEMO_MEMBERS[0].name, date: otherDate, code: 'O' },
    { expected: null },
  );
  const rows = await tabA.listEntries(date, otherDate);
  assert.equal(rows.find((entry) => entry.date === date).code, 'H');
  assert.equal(rows.find((entry) => entry.date === otherDate).code, 'O');
});

test('concurrent delete: a stale delete is rejected', async () => {
  const storage = memoryStorage();
  const tabA = new LocalStorageAdapter({ storage, today: TODAY });
  const tabB = new LocalStorageAdapter({ storage, today: TODAY });
  await tabA.init();
  await tabB.init();
  const upn = DEMO_MEMBERS[0].upn;
  const date = '2027-06-03';

  await tabA.upsertEntry({
    memberUpn: upn,
    memberName: DEMO_MEMBERS[0].name,
    date,
    code: 'O',
  });
  await assert.rejects(
    () => tabB.deleteEntry(upn, date, { expected: null }),
    (error) => error instanceof ConflictError,
  );
  const rows = await tabB.listEntries(date, date);
  assert.equal(rows.length, 1);

  const current = rows[0];
  await tabB.deleteEntry(upn, date, { expected: current });
  assert.deepEqual(await tabA.listEntries(date, date), []);
});

test('a failed team holiday leaves no unsaved N cells on screen or in storage', async () => {
  const q = quotaStorage();
  const adapter = new LocalStorageAdapter({ storage: q.storage, today: TODAY });
  await adapter.init();
  const members = await adapter.listMembers();
  const date = '2027-05-03';

  q.failAfter(0);
  const commits = [];
  const result = await runTeamChange({
    adapter,
    entries: await adapter.listEntries(date, date),
    holidayNames: {},
    plan: (state) =>
      planTeamHoliday({
        ...state,
        members,
        date,
        name: '測試假日',
      }),
    commit: (next) => commits.push(next),
    resync: async ({ planned }) => ({
      entries: await adapter.listEntries(planned.dates[0], planned.dates.at(-1)),
      holidayNames: {},
    }),
  });

  assert.equal(result.ok, false);
  const stored = await adapter.listEntries(date, date);
  assert.equal(stored.filter((entry) => entry.code === 'N').length, 0);
  const visible = commits.at(-1).entries.filter(
    (entry) => entry.date === date && entry.code === 'N',
  );
  assert.equal(visible.length, 0);
});

test('state is written to the configured storage key', async () => {
  const { storage } = await makeAdapter();
  assert.ok(storage.getItem(STORAGE_KEY));
  const parsed = JSON.parse(storage.getItem(STORAGE_KEY));
  assert.equal(parsed.version, 1);
});
