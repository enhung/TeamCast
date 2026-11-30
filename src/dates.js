/**
 * Date helpers for TeamCast.
 *
 * Rules:
 *  - Day keys are ISO `YYYY-MM-DD` strings built from *local* calendar fields.
 *    Never use `toISOString()` for day keys (it shifts across time zones).
 *  - Weeks start on Monday (ISO 8601).
 */

const ISO_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** @param {string|Date} value @returns {Date} local midnight copy */
export function parseISODate(value) {
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) throw new TypeError('Invalid date');
    return new Date(value.getFullYear(), value.getMonth(), value.getDate());
  }
  if (typeof value !== 'string') throw new TypeError(`Invalid date: ${String(value)}`);
  const m = ISO_RE.exec(value.trim());
  if (!m) throw new TypeError(`Invalid date: ${value}`);
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const date = new Date(year, month - 1, day);
  if (
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day
  ) {
    throw new TypeError(`Invalid date: ${value}`);
  }
  return date;
}

export function isISODate(value) {
  if (typeof value !== 'string') return false;
  try {
    parseISODate(value);
    return true;
  } catch {
    return false;
  }
}

/** @param {Date} date @returns {string} `YYYY-MM-DD` in local time */
export function toISODate(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function todayISO(now = new Date()) {
  return toISODate(now);
}

/** @param {Date} date @param {number} amount @returns {Date} */
export function addDays(date, amount) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + amount);
}

export function addWeeks(date, amount) {
  return addDays(date, amount * 7);
}

/** Whole days between two local dates (DST safe). */
export function diffDays(a, b) {
  const utcA = Date.UTC(a.getFullYear(), a.getMonth(), a.getDate());
  const utcB = Date.UTC(b.getFullYear(), b.getMonth(), b.getDate());
  return Math.round((utcB - utcA) / 86400000);
}

/** Monday = 0 … Sunday = 6 */
export function weekdayIndex(date) {
  return (date.getDay() + 6) % 7;
}

export function isWeekend(date) {
  return weekdayIndex(date) > 4;
}

/** Monday of the week containing `date`. */
export function startOfWeek(date) {
  return addDays(date, -weekdayIndex(date));
}

export function endOfWeek(date) {
  return addDays(startOfWeek(date), 6);
}

/** Workdays (Mon–Fri) between two dates, inclusive. */
export function workdaysInRange(from, to) {
  const start = typeof from === 'string' ? parseISODate(from) : from;
  const end = typeof to === 'string' ? parseISODate(to) : to;
  const out = [];
  if (diffDays(start, end) < 0) return out;
  let cursor = start;
  while (diffDays(cursor, end) >= 0) {
    if (!isWeekend(cursor)) out.push(new Date(cursor));
    cursor = addDays(cursor, 1);
  }
  return out;
}

/** ISO-8601 week number + week-based year. */
export function isoWeek(date) {
  const d = startOfWeek(date);
  // Thursday of this week decides the ISO year.
  const thursday = addDays(d, 3);
  const year = thursday.getFullYear();
  const jan4 = new Date(year, 0, 4);
  const week1Monday = startOfWeek(jan4);
  const week = Math.floor(diffDays(week1Monday, d) / 7) + 1;
  return { week, year };
}

/**
 * Build consecutive week descriptors starting at `startMonday`.
 * @param {Date} startMonday
 * @param {number} count
 */
export function buildWeeks(startMonday, count) {
  const first = startOfWeek(startMonday);
  const weeks = [];
  for (let i = 0; i < count; i += 1) {
    const monday = addDays(first, i * 7);
    const days = [];
    for (let d = 0; d < 5; d += 1) days.push(addDays(monday, d));
    weeks.push({
      index: i,
      monday,
      friday: addDays(monday, 4),
      isoWeek: isoWeek(monday).week,
      isoYear: isoWeek(monday).year,
      days,
    });
  }
  return weeks;
}

/** Flat list of workday dates for `weeks`. */
export function datesOfWeeks(weeks) {
  return weeks.flatMap((w) => w.days);
}

const WEEKDAYS = {
  'zh-TW': ['一', '二', '三', '四', '五', '六', '日'],
  en: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'],
};

export function weekdayName(date, lang = 'zh-TW') {
  const names = WEEKDAYS[lang] ?? WEEKDAYS['zh-TW'];
  return names[weekdayIndex(date)];
}

export function formatMD(date) {
  return `${date.getMonth() + 1}/${String(date.getDate()).padStart(2, '0')}`;
}

/** `11/30 (一)` */
export function formatDateHeader(date, lang = 'zh-TW') {
  return `${formatMD(date)} (${weekdayName(date, lang)})`;
}

/** `W49 11/30–12/04` */
export function formatWeekLabel(week, lang = 'zh-TW') {
  return `W${week.isoWeek} ${formatMD(week.monday)}–${formatMD(week.friday)}`;
}

export function formatRangeLabel(weeks, lang = 'zh-TW') {
  if (!weeks.length) return '';
  const first = weeks[0].days[0];
  const last = weeks[weeks.length - 1].days[4];
  return `${formatMD(first)} – ${formatMD(last)}`;
}

/** Add months keeping the day when possible (clamped at month end). */
export function addMonths(date, amount) {
  const target = new Date(date.getFullYear(), date.getMonth() + amount, 1);
  const lastDay = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate();
  target.setDate(Math.min(date.getDate(), lastDay));
  return target;
}
