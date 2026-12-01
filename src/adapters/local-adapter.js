/**
 * Demo-mode storage adapter backed by `localStorage`.
 *
 * Ships a seeded roster and ~4 weeks of sample data so the app is usable
 * offline the moment it is opened. Also implements the demo-only extras the UI
 * needs: editable roster, role switch and "act as" member.
 */

import { normalizeEntry, entryKey, sameEntry } from '../entries.js';
import { addDays, startOfWeek, toISODate } from '../dates.js';
import { ConflictError, BatchWriteError } from './errors.js';

export const STORAGE_KEY = 'teamcast.demo.v1';

export const DEMO_MEMBERS = [
  { upn: 'wang.xiaoming@contoso.com', name: '王小明' },
  { upn: 'chen.yating@contoso.com', name: '陳雅婷' },
  { upn: 'li.junhong@contoso.com', name: '李俊宏' },
  { upn: 'chang.meihui@contoso.com', name: '張美惠' },
  { upn: 'lin.zhihao@contoso.com', name: '林志豪' },
  { upn: 'chou.manager@contoso.com', name: '周經理' },
];

export const DEMO_MANAGERS = ['chou.manager@contoso.com'];

export function memoryStorage(initial = {}) {
  const data = new Map(Object.entries(initial));
  return {
    getItem: (key) => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => void data.set(key, String(value)),
    removeItem: (key) => void data.delete(key),
    clear: () => data.clear(),
    key: (i) => [...data.keys()][i] ?? null,
    get length() {
      return data.size;
    },
  };
}

const TRIPS = ['Tokyo', 'Singapore', 'Hsinchu', 'Kaohsiung', 'Shanghai', 'Bangkok'];

function seedEntries(members, today) {
  const start = startOfWeek(today);
  const entries = [];
  const pattern = ['O', 'O', 'H', 'H', 'O'];

  members.forEach((member, mi) => {
    for (let week = 0; week < 4; week += 1) {
      for (let day = 0; day < 5; day += 1) {
        const date = toISODate(addDays(start, week * 7 + day));
        const slot = (mi * 2 + week * 3 + day) % 19;
        // leave a few gaps so the unfilled highlight is visible
        if (slot === 7 || slot === 13) continue;
        let entry;
        if (slot === 4) {
          entry = { code: 'B', location: TRIPS[(mi + day) % TRIPS.length] };
        } else if (slot === 9) {
          entry = { code: 'P', leaveType: ['annual', 'sick', 'other'][(mi + week) % 3] };
        } else if (slot === 11 && mi % 2 === 0) {
          entry = { code: 'H', note: '上午線上會議' };
        } else {
          entry = { code: pattern[(mi + day + week) % pattern.length] };
        }
        entries.push({
          memberUpn: member.upn,
          memberName: member.name,
          date,
          code: entry.code,
          location: entry.location ?? '',
          leaveType: entry.leaveType ?? null,
          note: entry.note ?? '',
        });
      }
    }
  });
  return entries;
}

export function createDemoState(today = new Date()) {
  return {
    version: 1,
    members: DEMO_MEMBERS.map((m) => ({ ...m })),
    entries: seedEntries(DEMO_MEMBERS, today),
    currentUser: { ...DEMO_MEMBERS[0] },
    role: 'member', // "member" | "manager"
    holidayNames: {},
  };
}

export class LocalStorageAdapter {
  /**
   * @param {{storage?: Storage, key?: string, today?: Date, seed?: boolean}} [opts]
   */
  constructor({ storage = globalThis.localStorage, key = STORAGE_KEY, today = new Date(), seed = true } = {}) {
    if (!storage) throw new Error('localStorage is not available');
    this.storage = storage;
    this.key = key;
    this.today = today;
    this.shouldSeed = seed;
    this.state = null;
  }

  async init() {
    this.state = this._read();
    if (!this.state) {
      const seeded = createDemoState(this.today);
      this.storage.setItem(this.key, JSON.stringify(seeded));
      this.state = seeded;
    }
  }

  _read() {
    try {
      const raw = this.storage.getItem(this.key);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || !Array.isArray(parsed.members) || !Array.isArray(parsed.entries)) return null;
      return parsed;
    } catch {
      return null;
    }
  }

  _ensure() {
    if (!this.state) throw new Error('Adapter not initialized');
  }

  /** Pick up writes made by other tabs before reading. */
  _syncFromStorage() {
    const stored = this._read();
    if (stored) this.state = stored;
  }

  /**
   * Apply a mutation on a clone of the *latest* stored state, persist it, and
   * only then swap it in. This keeps changes made by other tabs.
   *
   * `guard(latest)` runs before the clone is mutated; it may throw to reject
   * the write (e.g. an optimistic-concurrency conflict).
   */
  _mutate(mutator, guard) {
    this._ensure();
    const latest = this._read() ?? this.state;
    if (guard) guard(latest);
    const next = JSON.parse(JSON.stringify(latest));
    const result = mutator(next);
    this.storage.setItem(this.key, JSON.stringify(next));
    this.state = next;
    return result;
  }

  async getCurrentUser() {
    this._ensure();
    this._syncFromStorage();
    return { ...this.state.currentUser };
  }

  async listMembers() {
    this._ensure();
    this._syncFromStorage();
    return this.state.members.map((m) => ({ ...m }));
  }

  async listEntries(fromDate, toDate) {
    this._ensure();
    this._syncFromStorage();
    return this.state.entries
      .filter((e) => e.date >= fromDate && e.date <= toDate)
      .map((e) => ({ ...e }));
  }

  async upsertEntry(entry, options = {}) {
    this._ensure();
    const next = normalizeEntry(entry);
    const key = entryKey(next.memberUpn, next.date);
    const hasExpected = Object.prototype.hasOwnProperty.call(options, 'expected');
    const expected = options.expected ?? null;
    this._mutate(
      (state) => {
        const index = state.entries.findIndex(
          (e) => entryKey(e.memberUpn, e.date) === key,
        );
        if (index >= 0) state.entries[index] = next;
        else state.entries.push(next);
      },
      hasExpected
        ? (state) => {
            const current = state.entries.find(
              (e) => entryKey(e.memberUpn, e.date) === key,
            ) ?? null;
            if (!sameEntry(current, expected)) {
              throw new ConflictError('This cell was changed in another tab');
            }
          }
        : undefined,
    );
    return { ...next };
  }

  async upsertEntries(entries, options = {}) {
    const saved = [];
    const failures = [];
    for (const entry of entries) {
      try {
        saved.push(await this.upsertEntry(entry));
      } catch (error) {
        failures.push({
          key: entryKey(entry.memberUpn, entry.date),
          status: error?.name === 'ConflictError' ? 409 : 507,
          reason: error.message,
        });
      }
    }
    if (failures.length && !options.detailed) {
      throw new BatchWriteError(`${failures.length} entries failed`, { saved, failures });
    }
    return options.detailed ? { saved, failures } : saved;
  }

  async deleteEntry(memberUpn, date, options = {}) {
    this._ensure();
    const key = entryKey(memberUpn, date);
    const hasExpected = Object.prototype.hasOwnProperty.call(options, 'expected');
    const expected = options.expected ?? null;
    this._mutate(
      (state) => {
        state.entries = state.entries.filter(
          (e) => entryKey(e.memberUpn, e.date) !== key,
        );
      },
      hasExpected
        ? (state) => {
            const current = state.entries.find(
              (e) => entryKey(e.memberUpn, e.date) === key,
            ) ?? null;
            if (!sameEntry(current, expected)) {
              throw new ConflictError('This cell was changed in another tab');
            }
          }
        : undefined,
    );
  }

  /* ---------------- demo-only extras ---------------- */

  get role() {
    this._ensure();
    return this.state.role;
  }

  async setRole(role) {
    this._mutate((state) => {
      state.role = role === 'manager' ? 'manager' : 'member';
      if (state.role === 'member' && this.isManager(state.currentUser.upn)) {
        const firstMember = state.members.find((m) => !this.isManager(m.upn));
        if (firstMember) state.currentUser = { ...firstMember };
      }
    });
  }

  isManager(upn) {
    return DEMO_MANAGERS.includes(String(upn).toLowerCase());
  }

  async setCurrentUser(upn) {
    this._mutate((state) => {
      const found = state.members.find((m) => m.upn === upn);
      if (!found) throw new Error(`Unknown member: ${upn}`);
      state.currentUser = { ...found };
    });
  }

  async addMember({ upn, name }) {
    const member = this._mutate((state) => {
      const cleanUpn = String(upn ?? '').trim().toLowerCase();
      const cleanName = String(name ?? '').trim();
      if (!cleanUpn || !cleanName) throw new Error('Member needs a UPN and a name');
      if (state.members.some((m) => m.upn.toLowerCase() === cleanUpn)) {
        throw new Error('Member already exists');
      }
      const added = { upn: cleanUpn, name: cleanName };
      state.members.push(added);
      return { ...added };
    });
    return member;
  }

  async renameMember(upn, name) {
    return this._mutate((state) => {
      const member = state.members.find((m) => m.upn === upn);
      if (!member) throw new Error(`Unknown member: ${upn}`);
      member.name = String(name).trim() || member.name;
      for (const entry of state.entries) {
        if (entry.memberUpn === upn) entry.memberName = member.name;
      }
      return { ...member };
    });
  }

  async removeMember(upn) {
    this._mutate((state) => {
      state.members = state.members.filter((m) => m.upn !== upn);
      state.entries = state.entries.filter((e) => e.memberUpn !== upn);
      if (state.currentUser.upn === upn) {
        state.currentUser = { ...(state.members[0] ?? { upn: '', name: '' }) };
      }
    });
  }

  async getHolidayNames() {
    this._ensure();
    return { ...(this.state.holidayNames ?? {}) };
  }

  async setHolidayNames(names) {
    this._mutate((state) => {
      state.holidayNames = { ...names };
    });
  }

  async resetDemoData() {
    this._ensure();
    const next = createDemoState(this.today);
    this.storage.setItem(this.key, JSON.stringify(next));
    this.state = next;
    return this.state;
  }
}
