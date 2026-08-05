import type { FieldAdapter } from './shared';
import {
  clickMatchingOption,
  collectVisibleSelectOptions,
  dismissOpenPopups,
  dispatchTrustedClick,
  findVisibleDropdown,
  wait,
} from './shared';

export const udSelectAdapter: FieldAdapter = {
  kind: 'ud-select',
  match(element) {
    if (element.closest('.ud__picker, .ud__picker-dateInput')) return false;
    return Boolean(element.closest('.ud__select'));
  },
  async fill(element, value) {
    const root = element.closest<HTMLElement>('.ud__select') || element;
    const selector =
      element.closest<HTMLElement>('.ud__select__selector') ||
      root.querySelector<HTMLElement>('.ud__select__selector') ||
      root;
    if (!selector) return false;

    let ok = false;
    try {
      dispatchTrustedClick(selector);
      await wait(450);

      const dropdown = findVisibleDropdown([
        '.ud__select__dropdown:not(.ud__select__dropdown-hidden)',
        '.ud__select__dropdown',
      ]);
      const options = Array.from(
        dropdown?.querySelectorAll<HTMLElement>('.ud__select__list__item, [role="option"]') || []
      );
      ok = await clickMatchingOption(options, value);
      if (!ok) {
        ok = await clickMatchingOption(
          collectVisibleSelectOptions(dropdown || document),
          value
        );
      }
      if (ok) await wait(200);
      return ok;
    } finally {
      await dismissOpenPopups({ hard: !ok });
    }
  },
  readBack(element) {
    const container = element.closest<HTMLElement>(
      '.ud__select, [data-form-field-id], [data-form-field-name], [data-form-field-i18n-name]'
    );
    const selected = (
      container?.querySelector('.ud__select__selector__selectItem')?.textContent ||
      (element instanceof HTMLInputElement ? element.value : '') ||
      ''
    ).trim();
    return selected;
  },
};
