import type { FieldAdapter } from './shared';
import {
  clickMatchingOption,
  collectVisibleSelectOptions,
  dismissOpenPopups,
  findVisibleDropdown,
  realClick,
  setNativeValue,
  textsMatch,
  wait,
} from './shared';

function isDateLike(element: HTMLElement): boolean {
  if (element instanceof HTMLInputElement) {
    if (element.type === 'date' || element.type === 'month' || element.type === 'datetime-local') {
      return true;
    }
  }
  const hint = [
    element.getAttribute('placeholder') || '',
    element.getAttribute('aria-label') || '',
    element.querySelector?.('[placeholder]')?.getAttribute('placeholder') || '',
    element.className?.toString?.() || '',
  ].join(' ');
  if (/YYYY|yyyy-mm|日期|年月|出生|毕业|入职/i.test(hint)) return true;
  return Boolean(
    element.closest(
      '.ant-picker, .el-date-editor, .ud__picker, .arco-picker, [class*="datepicker"], [class*="date-picker"], [class*="DatePicker"], [class*="month-picker"]'
    )
  );
}

function getSelectRoot(element: HTMLElement): HTMLElement {
  return (
    element.closest<HTMLElement>(
      [
        '.ant-select',
        '.el-select',
        '.ud__select',
        '.arco-select',
        '[class*="select"]',
        '[class*="Select"]',
        '[role="combobox"]',
      ].join(',')
    ) || element
  );
}

/**
 * 通用自定义下拉：学历等 combobox / 无 ant|el 特征的站点组件。
 */
export const genericSelectAdapter: FieldAdapter = {
  kind: 'generic-select',
  match(element) {
    if (isDateLike(element)) return false;
    if (element instanceof HTMLSelectElement) return false;

    if (element.getAttribute('role') === 'combobox') return true;
    if (/listbox/i.test(element.getAttribute('aria-haspopup') || '')) return true;

    if (
      element.closest(
        '.ant-select, .el-select, .ud__select, .arco-select, [class*="Select"]'
      )
    ) {
      return true;
    }

    if (element instanceof HTMLInputElement && element.readOnly) {
      const hint = `${element.placeholder || ''} ${element.getAttribute('aria-label') || ''}`;
      if (/请选择|选择|学历|学位|性别|政治|民族/.test(hint)) return true;
      // 无 placeholder 的只读框 + 下拉外壳/箭头，常见于学历等自定义 select
      if (
        element.closest(
          '[class*="select"], [class*="Select"], [class*="dropdown"], [role="combobox"]'
        )
      ) {
        return true;
      }
      const wrap = element.parentElement;
      if (
        wrap?.querySelector(
          'svg, [class*="arrow"], [class*="suffix"], [class*="caret"], [class*="icon"]'
        )
      ) {
        return true;
      }
    }

    // 空的可点选择框：旁边有下拉箭头的自定义 select
    if (element instanceof HTMLInputElement) {
      const wrap = element.parentElement;
      if (wrap && /select|picker|dropdown/i.test(wrap.className?.toString?.() || '')) {
        return true;
      }
    }

    return false;
  },
  async fill(element, value) {
    const root = getSelectRoot(element);
    const opener =
      root.querySelector<HTMLElement>(
        '.ant-select-selector, .el-select__wrapper, .ud__select__selector, .arco-select-view, [class*="selector"], [class*="trigger"]'
      ) || root;

    let ok = false;
    try {
      realClick(opener);
      await wait(300);
      if (element instanceof HTMLInputElement) {
        realClick(element);
        await wait(200);
      }

      const searchInput =
        (document.querySelector(
          '.ant-select-dropdown:not(.ant-select-dropdown-hidden) input, .el-select-dropdown input, .rc-virtual-list input'
        ) as HTMLInputElement | null) ||
        (element instanceof HTMLInputElement && !element.readOnly ? element : null);

      if (searchInput) {
        try {
          searchInput.focus();
          setNativeValue(searchInput, value);
          await wait(220);
        } catch {
          /* ignore */
        }
      }

      const dropdown =
        findVisibleDropdown([
          '.ant-select-dropdown:not(.ant-select-dropdown-hidden)',
          '.el-select-dropdown:not([style*="display: none"])',
          '.ud__select__dropdown:not(.ud__select__dropdown-hidden)',
          '.arco-select-popup-inner',
          '[class*="select-dropdown"]',
          '[class*="Select-dropdown"]',
          '[class*="dropdown"]:not([class*="hidden"])',
          '[role="listbox"]',
        ]) || null;

      for (let attempt = 0; attempt < 12; attempt++) {
        const scope = dropdown || document;
        let options = collectVisibleSelectOptions(scope);
        if (options.length < 2) {
          options = collectVisibleSelectOptions(document);
        }
        ok = await clickMatchingOption(options, value);
        if (ok) break;

        const scroller =
          dropdown?.querySelector<HTMLElement>(
            '.rc-virtual-list-holder, .el-select-dropdown__wrap, [class*="virtual"], [class*="scroll"]'
          ) ||
          document.querySelector<HTMLElement>(
            '[class*="select-dropdown"] [class*="virtual"], [class*="select-dropdown"] [class*="scroll"]'
          );
        if (scroller) {
          scroller.scrollTop += 120;
          await wait(120);
        } else {
          break;
        }
      }

      if (ok) {
        for (let i = 0; i < 10; i++) {
          await wait(80);
          if (textsMatch(genericSelectAdapter.readBack(element), value)) break;
        }
      }
      return ok;
    } finally {
      await dismissOpenPopups({ hard: !ok });
    }
  },
  readBack(element) {
    const root = getSelectRoot(element);
    // 不用宽泛的 [class*=selected]，易误读到无关节点/占位
    const selected = (
      root.querySelector(
        '.ant-select-selection-item, .el-select__selected-item, .ud__select__selector__selectItem, .arco-select-view-value'
      )?.textContent || ''
    ).replace(/\s+/g, ' ').trim();
    if (selected && !/^请选择|^选择/.test(selected)) return selected;

    const own =
      element instanceof HTMLInputElement ||
      element instanceof HTMLTextAreaElement ||
      element instanceof HTMLSelectElement
        ? element.value.trim()
        : '';
    if (own && !/^请选择|^选择/.test(own)) return own;
    return '';
  },
};
