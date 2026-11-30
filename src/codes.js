/**
 * Status codes and their parsing / formatting rules.
 *
 *   O  in office / 進辦公室
 *   H  home office / 在家工作
 *   B  business trip / 出差, optional `@location`
 *   N  national holiday / 國定假日
 *   P  personal leave / 休假, optional leave type
 *   (blank) not filled
 */

export const CODE_IDS = ['O', 'H', 'B', 'N', 'P'];

export const LEAVE_TYPES = ['annual', 'sick', 'other'];

export const CODE_META = {
  O: { key: 'O', zh: '進辦公室', en: 'In office', shortZh: '進辦公室', shortEn: 'Office' },
  H: { key: 'H', zh: '在家工作', en: 'Home office', shortZh: '在家', shortEn: 'Home' },
  B: { key: 'B', zh: '出差', en: 'Business trip', shortZh: '出差', shortEn: 'Trip' },
  N: { key: 'N', zh: '國定假日', en: 'National holiday', shortZh: '假日', shortEn: 'Holiday' },
  P: { key: 'P', zh: '休假', en: 'Personal leave', shortZh: '休假', shortEn: 'Leave' },
};

export const LEAVE_META = {
  annual: { zh: '特休', en: 'Annual' },
  sick: { zh: '病假', en: 'Sick' },
  other: { zh: '其他', en: 'Other' },
};

const LEAVE_ALIASES = new Map([
  ['特休', 'annual'],
  ['年假', 'annual'],
  ['annual', 'annual'],
  ['vacation', 'annual'],
  ['病假', 'sick'],
  ['sick', 'sick'],
  ['其他', 'other'],
  ['事假', 'other'],
  ['other', 'other'],
]);

export class InvalidCodeError extends Error {
  constructor(input) {
    super(`Invalid status code: ${JSON.stringify(input)}`);
    this.name = 'InvalidCodeError';
    this.input = input;
  }
}

export function blankCode() {
  return { code: null, location: '', leaveType: null };
}

export function isBlank(parsed) {
  return !parsed || !parsed.code;
}

function normalizeLeaveType(raw) {
  const key = String(raw).trim().toLowerCase();
  return LEAVE_ALIASES.get(key) ?? null;
}

/**
 * Parse a status string.
 * Blank input → `{code:null}`. Invalid input throws InvalidCodeError.
 * @param {string|null|undefined} input
 */
export function parseCode(input) {
  if (input === null || input === undefined) return blankCode();
  const raw = String(input).trim();
  if (!raw) return blankCode();

  const head = raw[0].toUpperCase();
  const rest = raw.slice(1).trim();

  if (head === 'O' || head === 'H' || head === 'N') {
    if (rest) throw new InvalidCodeError(input);
    return { code: head, location: '', leaveType: null };
  }

  if (head === 'B') {
    if (!rest) return { code: 'B', location: '', leaveType: null };
    if (rest[0] !== '@') throw new InvalidCodeError(input);
    const location = rest.slice(1).trim().replace(/\s+/g, ' ');
    if (!location) throw new InvalidCodeError(input);
    return { code: 'B', location, leaveType: null };
  }

  if (head === 'P') {
    if (!rest) return { code: 'P', location: '', leaveType: null };
    const suffix = rest.replace(/^[·:：\-–—\s]+/, '').trim();
    if (!suffix) return { code: 'P', location: '', leaveType: null };
    const leaveType = normalizeLeaveType(suffix);
    if (!leaveType) throw new InvalidCodeError(input);
    return { code: 'P', location: '', leaveType };
  }

  throw new InvalidCodeError(input);
}

/** Like parseCode but returns null instead of throwing. */
export function tryParseCode(input) {
  try {
    return parseCode(input);
  } catch {
    return null;
  }
}

/**
 * Format a parsed code / entry back to a display string.
 * @param {{code?:string|null, location?:string, leaveType?:string|null}} entry
 * @param {{lang?: string}} [opts]
 */
export function formatCode(entry, opts = {}) {
  if (!entry || !entry.code) return '';
  const lang = opts.lang === 'en' ? 'en' : 'zh-TW';
  if (entry.code === 'B') {
    const location = (entry.location ?? '').trim();
    return location ? `B@${location}` : 'B';
  }
  if (entry.code === 'P') {
    const leave = entry.leaveType ? LEAVE_META[entry.leaveType] : null;
    return leave ? `P·${leave[lang === 'en' ? 'en' : 'zh']}` : 'P';
  }
  return entry.code;
}

/** Human readable description used in tooltips / ARIA labels. */
export function describeCode(entry, lang = 'zh-TW') {
  if (!entry || !entry.code) return lang === 'en' ? 'Not filled' : '未填';
  const meta = CODE_META[entry.code];
  if (!meta) return '';
  let text = lang === 'en' ? meta.en : meta.zh;
  if (entry.code === 'B' && entry.location) text += ` · ${entry.location}`;
  if (entry.code === 'P' && entry.leaveType) {
    const leave = LEAVE_META[entry.leaveType];
    text += ` · ${lang === 'en' ? leave.en : leave.zh}`;
  }
  return text;
}

/**
 * Validate + normalize the code-related fields of an entry.
 * Throws on invalid code / leave type.
 */
export function normalizeCodeFields({ code, location = '', leaveType = null, note = '' } = {}) {
  if (!CODE_IDS.includes(code)) throw new InvalidCodeError(code);
  const out = { code, location: '', leaveType: null, note: String(note ?? '').trim() };
  if (code === 'B') out.location = String(location ?? '').trim().replace(/\s+/g, ' ');
  if (code === 'P' && leaveType) {
    if (!LEAVE_TYPES.includes(leaveType)) throw new InvalidCodeError(`P·${leaveType}`);
    out.leaveType = leaveType;
  }
  return out;
}
