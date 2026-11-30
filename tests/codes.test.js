import test from 'node:test';
import assert from 'node:assert/strict';

import {
  CODE_IDS,
  InvalidCodeError,
  formatCode,
  describeCode,
  normalizeCodeFields,
  parseCode,
  tryParseCode,
} from '../src/codes.js';

test('parseCode: single codes are case-insensitive', () => {
  assert.deepEqual(parseCode('O'), { code: 'O', location: '', leaveType: null });
  assert.deepEqual(parseCode('o'), { code: 'O', location: '', leaveType: null });
  assert.deepEqual(parseCode(' h '), { code: 'H', location: '', leaveType: null });
  assert.deepEqual(parseCode('N'), { code: 'N', location: '', leaveType: null });
});

test('parseCode: business trip with location', () => {
  assert.deepEqual(parseCode('B@Tokyo'), { code: 'B', location: 'Tokyo', leaveType: null });
  assert.deepEqual(parseCode('B @ Tokyo'), { code: 'B', location: 'Tokyo', leaveType: null });
  assert.deepEqual(parseCode('b@ Tokyo '), { code: 'B', location: 'Tokyo', leaveType: null });
  assert.deepEqual(parseCode('B@New   York'), {
    code: 'B',
    location: 'New York',
    leaveType: null,
  });
  assert.deepEqual(parseCode('B'), { code: 'B', location: '', leaveType: null });
});

test('parseCode: blank input', () => {
  for (const value of ['', '   ', null, undefined]) {
    assert.deepEqual(parseCode(value), { code: null, location: '', leaveType: null });
  }
});

test('parseCode: leave sub-types', () => {
  assert.deepEqual(parseCode('P'), { code: 'P', location: '', leaveType: null });
  assert.deepEqual(parseCode('p·特休'), { code: 'P', location: '', leaveType: 'annual' });
  assert.deepEqual(parseCode('P 病假'), { code: 'P', location: '', leaveType: 'sick' });
  assert.deepEqual(parseCode('P·其他'), { code: 'P', location: '', leaveType: 'other' });
});

test('parseCode: invalid input throws, never silently stored', () => {
  for (const value of ['X', 'OO', 'O@Tokyo', 'B@', 'B-Tokyo', 'P·未知', '1']) {
    assert.throws(() => parseCode(value), InvalidCodeError, `expected throw for ${value}`);
  }
  assert.equal(tryParseCode('X'), null);
  assert.equal(tryParseCode('O').code, 'O');
});

test('formatCode: display strings', () => {
  assert.equal(formatCode({ code: 'O' }), 'O');
  assert.equal(formatCode({ code: 'B', location: 'Tokyo' }), 'B@Tokyo');
  assert.equal(formatCode({ code: 'B' }), 'B');
  assert.equal(formatCode({ code: 'P', leaveType: 'annual' }), 'P·特休');
  assert.equal(formatCode({ code: 'P', leaveType: 'sick' }, { lang: 'en' }), 'P·Sick');
  assert.equal(formatCode({ code: 'P' }), 'P');
  assert.equal(formatCode(null), '');
  assert.equal(formatCode({ code: null }), '');
});

test('describeCode: localized tooltips', () => {
  assert.equal(describeCode({ code: 'B', location: 'Tokyo' }), '出差 · Tokyo');
  assert.equal(describeCode({ code: 'P', leaveType: 'annual' }, 'en'), 'Personal leave · Annual');
  assert.equal(describeCode(null), '未填');
  assert.equal(describeCode(null, 'en'), 'Not filled');
});

test('normalizeCodeFields: drops irrelevant fields', () => {
  assert.deepEqual(normalizeCodeFields({ code: 'O', location: 'Tokyo', leaveType: 'sick' }), {
    code: 'O',
    location: '',
    leaveType: null,
    note: '',
  });
  assert.equal(normalizeCodeFields({ code: 'B', location: ' Tokyo ' }).location, 'Tokyo');
  assert.equal(normalizeCodeFields({ code: 'P', leaveType: 'sick' }).leaveType, 'sick');
  assert.throws(() => normalizeCodeFields({ code: 'Z' }), InvalidCodeError);
  assert.throws(() => normalizeCodeFields({ code: 'P', leaveType: 'holiday' }), InvalidCodeError);
  assert.deepEqual(CODE_IDS, ['O', 'H', 'B', 'N', 'P']);
});
