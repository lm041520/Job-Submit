import type { FieldAdapter } from './shared';
import {
  clickMatchingOption,
  dismissOpenPopups,
  dispatchTrustedClick,
  findVisibleDropdown,
  wait,
} from './shared';

function getElSelectRoot(element: HTMLElement): HTMLElement | null {
  return element.closest<HTMLElement>('.el-select, .el-select__wrapper');
}

export const elSelectAdapter: FieldAdapter = {
  kind: 'el-select',
  match(element) {
    if (element.closest('.el-date-editor, .el-date-picker')) return false;
    return Boolean(getElSelectRoot(element));
  },
  async fill(element, value) {
    const root = getElSelectRoot(element);
    if (!root) return false;
    const opener =
      root.querySelector<HTMLElement>('.el-select__wrapper, .select-trigger, .el-input__wrapper') ||
      root;
    let ok = false;
    try {
      dispatchTrustedClick(opener);
      await wait(350);

      const dropdown = findVisibleDropdown([
        '.el-select-dropdown:not([style*="display: none"])',
        '.el-popper:not([style*="display: none"])',
      ]);
      const options = Array.from(
        (dropdown || document).querySelectorAll<HTMLElement>(
          '.el-select-dropdown__item, li.el-select-dropdown__item, [role="option"]'
        )
      ).filter(node => {
        const style = window.getComputedStyle(node);
        return style.display !== 'none' && style.visibility !== 'hidden';
      });
      ok = await clickMatchingOption(options, value);
      if (ok) await wait(200);
      return ok;
    } finally {
      await dismissOpenPopups({ hard: !ok });
    }
  },
  readBack(element) {
    const root = getElSelectRoot(element);
    return (
      root?.querySelector('.el-select__selected-item, .el-select__placeholder, .el-input__inner')
        ?.textContent ||
      (element as HTMLInputElement).value ||
      ''
    ).trim();
  },
};
