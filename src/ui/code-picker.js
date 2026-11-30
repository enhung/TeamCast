/** Reusable status-code picker (dialog + bulk fill). */

import { CODE_IDS } from '../codes.js';
import { t } from '../i18n.js';
import { el } from './dom.js';

export const CLEAR = '__clear__';

/**
 * @param {HTMLElement} container
 * @param {{selected?: string|null, onSelect?: (code:string|null)=>void, includeClear?: boolean}} opts
 * @returns {{setSelected:(code:string|null)=>void, getSelected:()=>string|null}}
 */
export function buildCodePicker(container, { selected = null, onSelect, includeClear = true } = {}) {
  container.replaceChildren();
  let current = selected;
  const buttons = new Map();

  const make = (code) => {
    const isClear = code === null;
    const button = el('button', `chip ${isClear ? 'chip-clear' : `code-${code}`}`);
    button.type = 'button';
    if (isClear) {
      button.append(el('b', '', '—'), el('span', '', t('action.clear')));
    } else {
      button.append(el('b', '', code), el('span', '', t(`code.${code}`)));
    }
    button.setAttribute('aria-pressed', String(false));
    button.addEventListener('click', () => {
      current = code;
      paint();
      onSelect?.(code);
    });
    buttons.set(isClear ? CLEAR : code, button);
    container.append(button);
    return button;
  };

  for (const code of CODE_IDS) make(code);
  if (includeClear) make(null);

  function paint() {
    for (const [key, button] of buttons) {
      const active = (current === null && key === CLEAR) || key === current;
      button.classList.toggle('is-selected', active);
      button.setAttribute('aria-pressed', String(active));
    }
  }

  paint();

  return {
    setSelected(code) {
      current = code;
      paint();
    },
    getSelected() {
      return current;
    },
  };
}
