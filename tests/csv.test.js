import test from 'node:test';
import assert from 'node:assert/strict';

import {
  BOM,
  LONG_COLUMNS,
  buildLongCsv,
  buildMatrixCsv,
  csvFileName,
  escapeCsvField,
} from '../src/csv.js';

const members = [
  { upn: 'a@x.com', name: '王小明' },
  { upn: 'b@x.com', name: '陳雅婷' },
];
const dates = ['2026-11-30', '2026-12-01'];
const entries = [
  {
    memberUpn: 'a@x.com',
    memberName: '王小明',
    date: '2026-11-30',
    code: 'B',
    location: 'Tokyo',
    leaveType: null,
    note: '',
  },
  {
    memberUpn: 'b@x.com',
    memberName: '陳雅婷',
    date: '2026-12-01',
    code: 'P',
    location: '',
    leaveType: 'annual',
    note: '回診',
  },
];

const bodyOf = (csv) => csv.slice(BOM.length);

test('long CSV has BOM, exact column order and one row per member per day', () => {
  const csv = buildLongCsv({ entries, members, dates });
  assert.ok(csv.startsWith(BOM));
  const lines = bodyOf(csv).trimEnd().split('\r\n');
  assert.equal(lines[0], LONG_COLUMNS.join(','));
  assert.equal(lines.length, 1 + members.length * dates.length);
  assert.equal(
    lines[1],
    '王小明,a@x.com,2026-11-30,週一,B,Tokyo,,',
  );
  assert.equal(lines[2], '王小明,a@x.com,2026-12-01,週二,,,,');
  assert.equal(lines[3], '陳雅婷,b@x.com,2026-11-30,週一,,,,');
  assert.equal(lines[4], '陳雅婷,b@x.com,2026-12-01,週二,P,,annual,回診');
});

test('long CSV can be built without BOM and in English', () => {
  const csv = buildLongCsv({ entries, members, dates, bom: false, lang: 'en' });
  assert.equal(csv.charCodeAt(0) === 0xfeff, false);
  assert.match(csv, /2026-11-30,Mon,/);
});

test('CSV escaping handles commas, quotes and newlines', () => {
  assert.equal(escapeCsvField('plain'), 'plain');
  assert.equal(escapeCsvField('a,b'), '"a,b"');
  assert.equal(escapeCsvField('he said "hi"'), '"he said ""hi"""');
  assert.equal(escapeCsvField('line1\nline2'), '"line1\nline2"');
  assert.equal(escapeCsvField(' padded '), '" padded "');
  assert.equal(escapeCsvField(null), '');

  const csv = buildLongCsv({
    entries: [
      {
        memberUpn: 'a@x.com',
        memberName: '王,小明',
        date: '2026-11-30',
        code: 'O',
        location: 'Taipei',
        leaveType: null,
        note: 'he said "hi"\nthen left',
      },
    ],
    members: [{ upn: 'a@x.com', name: '王,小明' }],
    dates: ['2026-11-30'],
  });
  assert.ok(csv.includes('"王,小明"'));
  assert.ok(csv.includes('"he said ""hi""\nthen left"'));
});

test('matrix CSV has dates as columns and formatted codes', () => {
  const csv = buildMatrixCsv({ entries, members, dates });
  assert.ok(csv.startsWith(BOM));
  const lines = bodyOf(csv).trimEnd().split('\r\n');
  assert.equal(lines[0], 'Member,UPN,11/30 (一),12/01 (二)');
  assert.equal(lines[1], '王小明,a@x.com,B@Tokyo,');
  assert.equal(lines[2], '陳雅婷,b@x.com,,P·特休');
});

test('matrix CSV in English', () => {
  const csv = buildMatrixCsv({ entries, members, dates, lang: 'en', bom: false });
  const lines = csv.trimEnd().split('\r\n');
  assert.equal(lines[0], 'Member,UPN,11/30 (Mon),12/01 (Tue)');
  assert.equal(lines[2], '陳雅婷,b@x.com,,P·Annual');
});

test('csv file name uses the visible range', () => {
  assert.equal(csvFileName(dates), 'teamcast-2026-11-30_2026-12-01.csv');
  assert.equal(csvFileName(dates, 'forecast'), 'forecast-2026-11-30_2026-12-01.csv');
});

test('a blank range still exports headers', () => {
  const csv = buildLongCsv({ entries: [], members: [], dates: [] });
  assert.equal(bodyOf(csv).trimEnd(), LONG_COLUMNS.join(','));
});
