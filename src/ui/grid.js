/**
 * Grid + weekly stats rendering. Pure DOM building; no app state is mutated.
 */

import { entryKey } from '../entries.js';
import { formatDateHeader, formatWeekLabel, toISODate } from '../dates.js';
import { formatCode, describeCode, CODE_IDS } from '../codes.js';
import { summarizeDay, summarizeWeek, percent } from '../summary.js';
import { t, leaveLabel } from '../i18n.js';

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

let lastCell = null;

/**
 * @param {HTMLElement} container
 * @param {Object} ctx
 */
export function renderGrid(container, ctx) {
  const {
    weeks,
    members,
    entries,
    meUpn,
    canEdit,
    canManage,
    onlyUnfilled,
    saveErrors,
    today,
    holidayNames,
    lang,
    onOpen,
    onQuick,
    onShiftRange,
  } = ctx;

  const index = new Map();
  for (const entry of entries) index.set(entryKey(entry.memberUpn, entry.date), entry);

  container.replaceChildren();
  const table = el('table', 'grid');
  const caption = el('caption', 'sr-only', t('app.subtitle'));
  table.append(caption);

  const colgroup = el('colgroup');
  colgroup.append(el('col', 'col-member'));
  for (const week of weeks) {
    for (let i = 0; i < 5; i += 1) colgroup.append(el('col', 'col-day'));
  }
  table.append(colgroup);
  table.style.setProperty('--days', String(weeks.length * 5));

  /* ---------------- head ---------------- */
  const thead = el('thead');
  const weekRow = el('tr', 'week-row');
  const corner = el('th', 'corner', t('grid.corner'));
  corner.rowSpan = 2;
  corner.scope = 'col';
  weekRow.append(corner);
  for (const week of weeks) {
    const th = el('th', 'week-head');
    th.colSpan = 5;
    th.scope = 'colgroup';
    const label = el('span', 'week-label', formatWeekLabel(week, lang));
    const range = el('span', 'week-range', `${week.isoYear} · ${t('week.of', { n: week.isoWeek })}`);
    th.append(label, range);
    weekRow.append(th);
  }
  thead.append(weekRow);

  const dayRow = el('tr', 'day-row');
  for (const week of weeks) {
    week.days.forEach((day, dayIndex) => {
      const date = toISODate(day);
      const th = el('th', 'day-head');
      th.scope = 'col';
      if (date === today) th.classList.add('is-today');
      if (dayIndex === 0) th.classList.add('week-start');
      const dow = el('span', 'dow', formatDateHeader(day, lang));
      th.append(dow);
      if (date === today) th.append(el('span', 'today-flag', t('nav.today')));
      const name = holidayNames?.[date];
      if (name) {
        th.classList.add('is-holiday');
        th.title = t('aria.holiday', { name });
        th.append(el('span', 'holiday-name', name));
      }
      dayRow.append(th);
    });
  }
  thead.append(dayRow);
  table.append(thead);

  /* ---------------- body ---------------- */
  const tbody = el('tbody');
  if (!members.length) {
    const tr = el('tr');
    const td = el('td', 'empty-row', t('grid.empty'));
    td.colSpan = 1 + weeks.length * 5;
    tr.append(td);
    tbody.append(tr);
  }

  for (const member of members) {
    const tr = el('tr', 'member-row');
    const isMe = member.upn.toLowerCase() === String(meUpn).toLowerCase();
    if (isMe) tr.classList.add('is-me');
    const th = el('th', 'member');
    th.scope = 'row';
    const nameWrap = el('span', 'member-name');
    nameWrap.append(el('span', 'name', member.name || member.upn));
    if (isMe) nameWrap.append(el('span', 'me-tag', t('me.badge')));
    if (!canEdit(member.upn)) th.classList.add('readonly');
    th.append(nameWrap);
    tr.append(th);

    for (const week of weeks) {
      week.days.forEach((day, dayIndex) => {
        const date = toISODate(day);
        const entry = index.get(entryKey(member.upn, date)) ?? null;
        const td = el('td', 'cell-wrap');
        if (dayIndex === 0) td.classList.add('week-start');
        if (date === today) td.classList.add('is-today');

        const editable = canEdit(member.upn);
        const button = el('button', 'cell');
        button.type = 'button';
        button.dataset.upn = member.upn;
        button.dataset.date = date;
        button.dataset.member = member.name || member.upn;
        button.classList.add(entry ? `code-${entry.code}` : 'is-blank');
        if (!entry) {
          button.classList.add('is-unfilled');
          if (onlyUnfilled) button.classList.add('unfilled-strong');
        }
        if (!editable) {
          button.classList.add('is-locked');
          button.dataset.readonly = 'true';
        }

        const label = describeCode(entry, lang);
        button.setAttribute(
          'aria-label',
          t('aria.cell', {
            name: member.name || member.upn,
            date: formatDateHeader(day, lang),
            status: label,
          }),
        );
        button.title = entry
          ? `${formatCode(entry, { lang })} · ${label}${entry.note ? `\n${entry.note}` : ''}`
          : t('code.blank');
        if (!editable) button.title += ` — ${t('editor.readonly')}`;

        const failure = saveErrors?.get(entryKey(member.upn, date));
        if (failure) {
          button.classList.add('is-save-error');
          button.title += ` — ${failure.message}`;
        }
        if (entry?.note) button.classList.add('has-note');

        if (entry) {
          button.append(el('span', 'c-code', entry.code));
          if (entry.code === 'B' && entry.location) {
            button.append(el('span', 'c-extra', `@${entry.location}`));
          } else if (entry.code === 'P' && entry.leaveType) {
            button.append(el('span', 'c-extra', leaveLabel(entry.leaveType, lang)));
          }
          if (entry.note) {
            const dot = el('span', 'note-dot');
            dot.setAttribute('aria-hidden', 'true');
            button.append(dot);
          }
        }
        if (failure) {
          const mark = el('span', 'error-dot', '!');
          mark.setAttribute('aria-hidden', 'true');
          button.append(mark);
        }

        td.append(button);
        tr.append(td);
      });
    }
    tbody.append(tr);
  }
  table.append(tbody);

  /* ---------------- manager totals ---------------- */
  if (canManage) {
    const tfoot = el('tfoot');
    const days = weeks.flatMap((w) => w.days);
    const dates = days.map(toISODate);
    const upns = members.map((m) => m.upn);
    const perDay = dates.map((date) => summarizeDay(entries, date, upns));

    const rows = [
      ...CODE_IDS.map((code) => ({ code, label: t(`code.${code}`) })),
      { code: 'blank', label: t('code.blank') },
    ];

    for (const row of rows) {
      const tr = el('tr', `summary-row summary-${row.code}`);
      const th = el('th', 'summary-label');
      th.scope = 'row';
      th.append(el('span', `legend-dot code-${row.code}`), document.createTextNode(row.label));
      tr.append(th);
      perDay.forEach((counts, i) => {
        const td = el('td', 'summary-cell');
        if (dates[i] === today) td.classList.add('is-today');
        const value = counts[row.code] ?? 0;
        td.textContent = String(value);
        if (!value) td.classList.add('is-zero');
        tr.append(td);
      });
      tfoot.append(tr);
    }
    table.append(tfoot);
  }

  container.append(table);

  /* ---------------- interactions ---------------- */
  container.onclick = (event) => {
    const button = event.target.closest('.cell');
    if (!button || button.disabled) return;
    const upn = button.dataset.upn;
    const date = button.dataset.date;
    if (event.shiftKey && lastCell && lastCell.upn === upn) {
      event.preventDefault();
      onShiftRange?.(upn, lastCell.date, date);
      lastCell = null;
      return;
    }
    lastCell = { upn, date };
    onOpen?.(upn, date, button);
  };

  container.onkeydown = (event) => {
    const button = event.target.closest?.('.cell');
    if (!button) return;
    if (event.key.startsWith('Arrow')) {
      const all = [...container.querySelectorAll('.cell')];
      const cols = weeks.reduce((sum, week) => sum + week.days.length, 0);
      const current = all.indexOf(button);
      const rowStart = Math.floor(current / cols) * cols;
      let next = current;
      if (event.key === 'ArrowRight') next = Math.min(current + 1, rowStart + cols - 1);
      if (event.key === 'ArrowLeft') next = Math.max(current - 1, rowStart);
      if (event.key === 'ArrowDown') next = Math.min(current + cols, all.length - 1);
      if (event.key === 'ArrowUp') next = Math.max(current - cols, 0);
      if (next !== current && all[next]) {
        event.preventDefault();
        all[next].focus();
      }
      return;
    }
    if (button.dataset.readonly === 'true') return;
    const map = { o: 'O', h: 'H', b: 'B', n: 'N', p: 'P' };
    const key = event.key.toLowerCase();
    if (map[key]) {
      event.preventDefault();
      onQuick?.(button.dataset.upn, button.dataset.date, map[key]);
    } else if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault();
      onQuick?.(button.dataset.upn, button.dataset.date, '');
    }
  };

  return table;
}

/**
 * Weekly totals table for the manager view.
 */
export function renderWeeklyStats(container, { weeks, entries, members, lang }) {
  const upns = members.map((m) => m.upn);
  container.replaceChildren();
  if (!upns.length) {
    container.append(el('p', 'muted', t('grid.empty')));
    return;
  }
  const table = el('table', 'stats-table');
  const thead = el('thead');
  const headRow = el('tr');
  const headers = [
    t('stats.week'),
    ...CODE_IDS.map((code) => `${code} ${t(`code.${code}`)}`),
    t('stats.blank'),
    t('stats.fillRate'),
  ];
  headers.forEach((text, i) => {
    const th = el('th', i === 0 ? 'week-col' : '', text);
    th.scope = 'col';
    headRow.append(th);
  });
  thead.append(headRow);
  table.append(thead);

  const tbody = el('tbody');
  weeks.forEach((week) => {
    const counts = summarizeWeek(entries, week, upns);
    const tr = el('tr');
    const th = el('th', 'week-col');
    th.scope = 'row';
    th.append(el('span', 'week-label', formatWeekLabel(week, lang)));
    tr.append(th);
    for (const code of CODE_IDS) {
      const td = el('td', 'num');
      td.textContent = String(counts[code]);
      if (!counts[code]) td.classList.add('is-zero');
      tr.append(td);
    }
    const blank = el('td', 'num');
    blank.textContent = String(counts.blank);
    if (counts.blank) blank.classList.add('has-blank');
    tr.append(blank);

    const rate = el('td', 'rate-cell');
    const bar = el('span', 'rate-bar');
    const fill = el('span', 'rate-fill');
    fill.style.width = `${Math.round(counts.fillRate * 100)}%`;
    bar.append(fill);
    rate.append(bar, el('span', 'rate-text', percent(counts.fillRate)));
    tr.append(rate);
    tbody.append(tr);
  });
  table.append(tbody);
  container.append(table);
}
