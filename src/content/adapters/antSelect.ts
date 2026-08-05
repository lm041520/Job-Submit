import type { FieldAdapter } from './shared';
import {
  clickMatchingOption,
  collectVisibleSelectOptions,
  dismissOpenPopups,
  realClick,
  findVisibleDropdown,
  setNativeValue,
  wait,
  textsMatch,
} from './shared';

function getAntSelectRoot(element: HTMLElement): HTMLElement | null {
  return element.closest<HTMLElement>('.ant-select');
}

export const antSelectAdapter: FieldAdapter = {
  kind: 'ant-select',
  match(element) {
    // 勿把日期选择器误判成下拉
    if (element.closest('.ant-picker, .ant-calendar-picker')) return false;
    return Boolean(getAntSelectRoot(element) || element.closest('.ant-select-selector'));
  },
  async fill(element, value) {
    const root = getAntSelectRoot(element) || element.closest<HTMLElement>('.ant-select-selector');
    if (!root) return false;
    const opener =
      root.querySelector<HTMLElement>('.ant-select-selector') ||
      (root.classList.contains('ant-select-selector') ? root : null) ||
      root;

    let ok = false;
    try {
      realClick(opener);
      await wait(350);

      const search = document.querySelector<HTMLInputElement>(
        '.ant-select-dropdown:not(.ant-select-dropdown-hidden) input.ant-select-selection-search-input, .ant-select-dropdown:not(.ant-select-dropdown-hidden) input'
      );
      if (search && !search.readOnly) {
        setNativeValue(search, value);
        await wait(200);
      }

      const dropdown = findVisibleDropdown([
        '.ant-select-dropdown:not(.ant-select-dropdown-hidden)',
        '.rc-virtual-list',
        '.ant-select-item-option',
      ]);
      const scope =
        dropdown?.closest<HTMLElement>('.ant-select-dropdown') || dropdown || document.body;

      for (let attempt = 0; attempt < 12; attempt++) {
        const scoped = collectVisibleSelectOptions(scope);
        const pool = scoped.length > 0 ? scoped : collectVisibleSelectOptions(document);
        ok = await clickMatchingOption(pool, value);
        if (ok) break;
        const holder =
          scope.querySelector<HTMLElement>('.rc-virtual-list-holder') ||
          document.querySelector<HTMLElement>(
            '.ant-select-dropdown:not(.ant-select-dropdown-hidden) .rc-virtual-list-holder'
          );
        if (!holder) break;
        holder.scrollTop += 140;
        await wait(120);
      }

      if (ok) {
        // 等选中值落盘，再 soft 关闭；不要 Escape
        for (let i = 0; i < 10; i++) {
          await wait(80);
          if (textsMatch(antSelectAdapter.readBack(element), value)) break;
        }
      }
      return ok;
    } finally {
      await dismissOpenPopups({ hard: !ok });
    }
  },
  readBack(element) {
    const root = getAntSelectRoot(element);
    const text = (
      root?.querySelector('.ant-select-selection-item')?.textContent ||
      root?.querySelector('.ant-select-selection-overflow-item')?.textContent ||
      (element instanceof HTMLInputElement ? element.value : '') ||
      ''
    ).trim();
    return text;
  },
};
