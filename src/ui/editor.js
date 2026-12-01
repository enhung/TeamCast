/** Cell editor sheet: one status per member per day, with location/leave/note. */

import { formatDateHeader, parseISODate } from '../dates.js';
import { describeCode, LEAVE_TYPES } from '../codes.js';
import { t, leaveLabel } from '../i18n.js';
import { buildCodePicker } from './code-picker.js';
import { option } from './dom.js';

let bound = false;

export function openCellEditor(ctx, upn, date) {
  if (!ctx.canEdit(upn)) {
    ctx.toast(t('editor.noPermission'), 'error');
    return;
  }
  const dialog = document.getElementById('cell-editor');
  const form = document.getElementById('cell-form');
  const title = document.getElementById('cell-title');
  const sub = document.getElementById('cell-sub');
  const locationRow = document.getElementById('cell-location-row');
  const locationInput = document.getElementById('cell-location');
  const leaveRow = document.getElementById('cell-leave-row');
  const leaveSelect = document.getElementById('cell-leave');
  const noteInput = document.getElementById('cell-note');
  const pickerHost = document.getElementById('cell-codes');

  const member = ctx.memberByUpn(upn);
  const day = parseISODate(date);
  const entry = ctx.getEntry(upn, date);
  const base = entry ? { ...entry } : null;

  title.textContent = t('editor.title', {
    name: member?.name ?? upn,
    date: formatDateHeader(day, ctx.lang()),
  });
  sub.textContent = entry ? describeCode(entry, ctx.lang()) : t('code.blank');

  leaveSelect.replaceChildren(
    option('', t('leave.none'), !entry?.leaveType),
    ...LEAVE_TYPES.map((type) => option(type, leaveLabel(type, ctx.lang()), entry?.leaveType === type)),
  );
  locationInput.value = entry?.location ?? '';
  locationInput.placeholder = t('editor.locationPlaceholder');
  noteInput.value = entry?.note ?? '';
  noteInput.placeholder = t('editor.notePlaceholder');

  let currentCode = entry?.code ?? null;

  const syncRows = () => {
    locationRow.hidden = currentCode !== 'B';
    leaveRow.hidden = currentCode !== 'P';
    sub.textContent = currentCode
      ? describeCode(
          {
            code: currentCode,
            location: locationInput.value.trim(),
            leaveType: leaveSelect.value || null,
          },
          ctx.lang(),
        )
      : t('code.blank');
  };

  const picker = buildCodePicker(pickerHost, {
    selected: currentCode,
    onSelect(code) {
      currentCode = code;
      syncRows();
    },
  });

  locationInput.oninput = syncRows;
  leaveSelect.onchange = syncRows;
  syncRows();

  if (!bound) {
    bound = true;
    for (const button of dialog.querySelectorAll('[data-close]')) {
      button.addEventListener('click', () => dialog.close());
    }
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const session = dialog.__teamcast;
      if (!session) return;
      dialog.close();
      const { ctx: savedCtx, upn: savedUpn, date: savedDate, picker: savedPicker, base: savedBase } =
        session;
      const code = savedPicker.getSelected();
      const memberNow = savedCtx.memberByUpn(savedUpn);
      if (!code) {
        savedCtx.clearEntry(savedUpn, savedDate, { base: savedBase });
        return;
      }
      savedCtx.saveEntry({
        memberUpn: savedUpn,
        memberName: memberNow?.name ?? '',
        date: savedDate,
        code,
        location: document.getElementById('cell-location').value.trim(),
        leaveType: document.getElementById('cell-leave').value || null,
        note: document.getElementById('cell-note').value.trim(),
        base: savedBase,
      });
    });
  }

  dialog.__teamcast = { ctx, upn, date, picker, base };
  dialog.showModal();
  requestAnimationFrame(() => {
    const selected = pickerHost.querySelector('.chip.is-selected');
    (selected ?? pickerHost.querySelector('.chip'))?.focus();
  });
}
