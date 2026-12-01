/**
 * Modal dialogs: bulk fill, holidays, export, settings.
 * All state changes go through `ctx` (see app.js); this module only builds DOM.
 */

import { t } from '../i18n.js';
import { LEAVE_TYPES } from '../codes.js';
import { workdaysBetween } from '../holidays.js';
import { todayISO } from '../dates.js';
import { buildCodePicker } from './code-picker.js';
import { el, option } from './dom.js';

const state = {
  bulkPicker: null,
};

/* ------------------------------------------------------------------ bulk */

export function openBulk(ctx, { upn, from, to } = {}) {
  const dialog = document.getElementById('bulk-dialog');
  const form = dialog.querySelector('form');
  const memberSelect = document.getElementById('bulk-member');
  const teamRow = document.getElementById('bulk-team-row');
  const teamCheck = document.getElementById('bulk-team');
  const fromInput = document.getElementById('bulk-from');
  const toInput = document.getElementById('bulk-to');
  const preview = document.getElementById('bulk-preview');
  const pickerHost = document.getElementById('bulk-codes');
  const locationRow = document.getElementById('bulk-location-row');
  const leaveRow = document.getElementById('bulk-leave-row');
  const leaveSelect = document.getElementById('bulk-leave');
  const noteInput = document.getElementById('bulk-note');
  const locationInput = document.getElementById('bulk-location');

  const members = ctx.members();
  memberSelect.replaceChildren(
    ...members.map((m) => option(m.upn, m.name || m.upn, m.upn === (upn ?? ctx.me().upn))),
  );

  const canManage = ctx.canManage();
  teamRow.hidden = !canManage;
  teamCheck.checked = false;
  document.getElementById('bulk-member-row').hidden = false;
  if (!canManage) {
    const me = ctx.me();
    memberSelect.replaceChildren(option(me.upn, me.name || me.upn, true));
    memberSelect.disabled = true;
  } else {
    memberSelect.disabled = false;
  }

  const rangeStart = ctx.rangeStart();
  const rangeEnd = ctx.rangeEnd();
  fromInput.value = from || rangeStart;
  toInput.value = to || rangeEnd;
  locationInput.value = '';
  noteInput.value = '';
  leaveSelect.replaceChildren(
    option('', t('leave.none'), true),
    ...LEAVE_TYPES.map((type) => option(type, t(`leave.${type}`))),
  );

  let code = 'O';
  state.bulkPicker = buildCodePicker(pickerHost, {
    selected: code,
    includeClear: false,
    onSelect(next) {
      code = next;
      syncRows();
    },
  });

  function syncRows() {
    locationRow.hidden = code !== 'B';
    leaveRow.hidden = code !== 'P';
    updatePreview();
  }

  function updatePreview() {
    const { from: f, to: t2 } = { from: fromInput.value, to: toInput.value };
    if (!f || !t2 || f > t2) {
      preview.textContent = '';
      return;
    }
    preview.textContent = t('bulk.preview', { n: workdaysBetween(f, t2).length });
  }

  fromInput.onchange = updatePreview;
  toInput.onchange = updatePreview;
  teamCheck.onchange = () => {
    document.getElementById('bulk-member-row').hidden = teamCheck.checked;
    if (teamCheck.checked) memberSelect.value = ctx.me().upn;
  };
  syncRows();

  if (!form.__bound) {
    form.__bound = true;
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const action = event.submitter?.value ?? 'cancel';
      const dialogEl = document.getElementById('bulk-dialog');
      const saved = dialogEl.__ctx;
      dialogEl.close();
      if (action !== 'apply' || !saved) return;

      const team = document.getElementById('bulk-team').checked && saved.canManage;
      const member = document.getElementById('bulk-member');
      const fromValue = document.getElementById('bulk-from').value;
      const toValue = document.getElementById('bulk-to').value;
      const chosen = state.bulkPicker.getSelected();
      if (!fromValue || !toValue || !chosen) return;
      if (fromValue > toValue) {
        saved.ctx.toast(t('bulk.invalidRange'), 'error');
        return;
      }
      const upns = team ? saved.ctx.members().map((m) => m.upn) : [member.value];
      saved.ctx.bulkFill({
        upns,
        from: fromValue,
        to: toValue,
        code: chosen,
        location: document.getElementById('bulk-location').value.trim(),
        leaveType: document.getElementById('bulk-leave').value || null,
        note: document.getElementById('bulk-note').value.trim(),
        skipFilled: document.getElementById('bulk-skip-filled').checked,
        skipHoliday: document.getElementById('bulk-skip-holiday').checked,
      });
    });
  }

  dialog.__ctx = { ctx, canManage };
  dialog.showModal();
}

/* --------------------------------------------------------------- holidays */

export function openHoliday(ctx) {
  if (!ctx.canManage()) {
    ctx.toast(t('editor.noPermission'), 'error');
    return;
  }
  const dialog = document.getElementById('holiday-dialog');
  const dateInput = document.getElementById('holiday-date');
  const nameInput = document.getElementById('holiday-name');
  const yearSelect = document.getElementById('holiday-year');
  const scope = document.getElementById('holiday-scope');
  const source = document.getElementById('holiday-source');

  const start = ctx.rangeStart();
  const today = todayISO();
  dateInput.value = today >= start && today <= ctx.rangeEnd() ? today : start;
  nameInput.value = '';

  const preset = ctx.preset();
  const years = preset ? [...new Set(preset.holidays.map((h) => h.date.slice(0, 4)))] : [];
  yearSelect.replaceChildren(...years.map((y) => option(y, y, y === String(new Date().getFullYear()))));
  if (!years.length) {
    yearSelect.replaceChildren(option('', '—'));
  }
  source.replaceChildren();
  if (preset) {
    const link = el('a', '', t('holiday.source', { source: preset.source || 'data/holidays-tw-2026-2027.json' }));
    if (preset.sourceUrl) {
      link.href = preset.sourceUrl;
      link.target = '_blank';
      link.rel = 'noopener';
    }
    source.append(link);
    if (preset.verified && preset.updated) {
      source.append(document.createTextNode(` · ${t('holiday.verified', { date: preset.updated })}`));
    } else if (preset.updated) {
      source.append(document.createTextNode(` · ${preset.updated}`));
    }
  }

  document.getElementById('holiday-set').onclick = async () => {
    if (!dateInput.value) return;
    dialog.close();
    await ctx.setTeamHoliday({
      date: dateInput.value,
      name: nameInput.value.trim(),
      overwrite: document.getElementById('holiday-overwrite').checked,
    });
  };

  document.getElementById('holiday-remove').onclick = async () => {
    if (!dateInput.value) return;
    if (!window.confirm(t('holiday.confirmRemove', { date: dateInput.value }))) return;
    dialog.close();
    await ctx.removeTeamHoliday(dateInput.value);
  };

  document.getElementById('holiday-apply-preset').onclick = async () => {
    const year = yearSelect.value;
    if (!year) return;
    dialog.close();
    await ctx.applyPreset({
      year,
      onlyRange: scope.checked,
      overwrite: document.getElementById('holiday-overwrite').checked,
    });
  };
  dialog.showModal();
}

/* ----------------------------------------------------------------- export */

export function openExport(ctx) {
  const dialog = document.getElementById('export-dialog');
  document.getElementById('export-long').onclick = () => {
    dialog.close();
    ctx.exportCsv('long');
  };
  document.getElementById('export-matrix').onclick = () => {
    dialog.close();
    ctx.exportCsv('matrix');
  };
  dialog.showModal();
}

/* --------------------------------------------------------------- settings */

export function openSettings(ctx) {
  const dialog = document.getElementById('settings-dialog');
  const body = document.getElementById('settings-body');
  const build = () => renderSettings(ctx, body, build);
  build();
  dialog.showModal();
}

function renderSettings(ctx, body, rebuild) {
  body.replaceChildren();
  const { mode, role } = ctx.state;

  if (mode === 'demo') {
    const roster = el('section', 'settings-section');
    roster.append(el('h3', '', t('settings.roster')));

    const list = el('div', 'roster-list');
    for (const member of ctx.members()) {
      const row = el('div', 'roster-row');
      const input = el('input', 'input');
      input.type = 'text';
      input.value = member.name;
      input.setAttribute('aria-label', `${t('settings.name')} ${member.upn}`);
      input.onchange = async () => {
        const name = input.value.trim();
        if (!name || name === member.name) {
          input.value = member.name;
          return;
        }
        await ctx.renameMember(member.upn, name);
        rebuild();
      };
      input.onkeydown = (e) => {
        if (e.key === 'Enter') e.preventDefault();
      };
      const remove = el('button', 'link-btn', t('action.remove'));
      remove.type = 'button';
      remove.onclick = async () => {
        if (!window.confirm(t('settings.removeConfirm', { name: member.name }))) return;
        await ctx.removeMember(member.upn);
        rebuild();
      };
      remove.disabled = ctx.members().length <= 1;
      row.append(input, remove);
      list.append(row);
    }
    roster.append(list);

    const addTitle = el('h3', '', t('settings.addMember'));
    const addName = el('input', 'input');
    addName.type = 'text';
    addName.placeholder = t('settings.name');
    addName.autocomplete = 'off';
    const addUpn = el('input', 'input');
    addUpn.type = 'email';
    addUpn.placeholder = t('settings.upn');
    addUpn.autocomplete = 'off';
    const addButton = el('button', 'btn btn-primary', t('action.add'));
    addButton.type = 'button';
    const addError = el('p', 'error-text');
    addError.hidden = true;
    addButton.onclick = async () => {
      try {
        if (!addName.value.trim() || !addUpn.value.trim()) throw new Error(t('settings.name'));
        await ctx.addMember({ upn: addUpn.value, name: addName.value });
        rebuild();
      } catch (error) {
        addError.textContent = error.message;
        addError.hidden = false;
      }
    };
    const addRow = el('div', 'field-row');
    addRow.append(addName, addUpn);
    roster.append(addTitle, addRow, addButton, addError);

    const roleSection = el('section', 'settings-section');
    roleSection.append(el('h3', '', t('settings.role')));
    const segmented = el('div', 'segmented');
    for (const value of ['member', 'manager']) {
      const button = el('button', '', t(`role.${value}`));
      button.type = 'button';
      if (role === value) button.classList.add('is-active');
      button.onclick = async () => {
        await ctx.setRole(value);
        rebuild();
      };
      segmented.append(button);
    }
    roleSection.append(segmented);

    const actAsLabel = el('label', 'field-label', t('settings.actAs'));
    const actAs = el('select', 'select');
    for (const member of ctx.members()) {
      actAs.append(
        option(member.upn, `${member.name} (${member.upn})`, member.upn === ctx.me().upn),
      );
    }
    actAs.onchange = async () => {
      await ctx.setCurrentUser(actAs.value);
      rebuild();
    };
    roleSection.append(actAsLabel, actAs);

    const reset = el('button', 'btn btn-danger', t('settings.resetDemo'));
    reset.type = 'button';
    reset.onclick = async () => {
      if (!window.confirm(t('settings.resetConfirm'))) return;
      await ctx.resetDemo();
      rebuild();
    };
    roleSection.append(reset);
    roleSection.append(el('p', 'muted small', t('settings.demoHint')));

    body.append(roster, roleSection);
    return;
  }

  const section = el('section', 'settings-section');
  section.append(el('h3', '', t('settings.m365')));
  const dl = el('dl', 'info-grid');
  dl.append(
    el('dt', '', t('settings.account')),
    el('dd', '', state.me.upn ? `${state.me.name} (${state.me.upn})` : t('settings.signedOut')),
  );
  dl.append(el('dt', '', t('settings.list')), el('dd', '', state.config?.listName ?? 'TeamCast'));
  dl.append(
    el('dt', '', t('settings.site')),
    el('dd', '', state.config?.siteId ?? state.config?.siteUrl ?? '—'),
  );
  section.append(dl);
  section.append(el('p', 'muted small', t('settings.managerHint')));
  const signOut = el('button', 'btn', t('action.logout'));
  signOut.type = 'button';
  signOut.onclick = async () => {
    document.getElementById('settings-dialog').close();
    await ctx.signOut();
  };
  section.append(signOut);
  body.append(section);
}
