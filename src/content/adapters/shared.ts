import type { ControlKind } from '../../shared/types';

/** 含自定义 combobox / 日期触发器（不一定是 input） */
export type FillableElement = HTMLElement;

export interface FieldAdapter {
  kind: ControlKind;
  match(element: FillableElement): boolean;
  fill(element: FillableElement, value: string): Promise<boolean>;
  readBack(element: FillableElement): string;
}

export function wait(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

export function normalizeText(value: string): string {
  return value.replace(/\s+/g, '').trim().toLowerCase();
}

export function textsMatch(a: string, b: string): boolean {
  const left = normalizeText(a);
  const right = normalizeText(b);
  if (!left || !right) return false;
  return left === right || left.includes(right) || right.includes(left);
}

export function dispatchTrustedClick(element: HTMLElement): void {
  realClick(element);
}

/** 带坐标的真实点击，自定义下拉/年月列表更吃这套事件 */
export function realClick(element: HTMLElement): void {
  element.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  const rect = element.getBoundingClientRect();
  const clientX = rect.left + Math.max(rect.width / 2, 1);
  const clientY = rect.top + Math.max(rect.height / 2, 1);
  const common = {
    bubbles: true,
    cancelable: true,
    view: window,
    clientX,
    clientY,
    screenX: clientX,
    screenY: clientY,
    button: 0,
    buttons: 1,
  };

  element.dispatchEvent(new PointerEvent('pointerover', { ...common, pointerId: 1, pointerType: 'mouse' }));
  element.dispatchEvent(new MouseEvent('mouseover', common));
  element.dispatchEvent(new PointerEvent('pointerenter', { ...common, pointerId: 1, pointerType: 'mouse' }));
  element.dispatchEvent(new MouseEvent('mouseenter', common));
  element.dispatchEvent(new PointerEvent('pointerdown', { ...common, pointerId: 1, pointerType: 'mouse' }));
  element.dispatchEvent(new MouseEvent('mousedown', common));
  element.dispatchEvent(new PointerEvent('pointerup', { ...common, pointerId: 1, pointerType: 'mouse' }));
  element.dispatchEvent(new MouseEvent('mouseup', common));
  element.dispatchEvent(new MouseEvent('click', common));
  try {
    element.click();
  } catch {
    /* ignore */
  }
}

export type DismissPopupOptions = {
  /** true 时才发 Escape；选中后立刻 Escape 会把学历/年月选择取消 */
  hard?: boolean;
};

/**
 * 关闭残留的日期面板 / 下拉层。
 * 成功选中后请用 soft（默认）；失败再 hard。
 */
export async function dismissOpenPopups(options: DismissPopupOptions = {}): Promise<void> {
  const hard = Boolean(options.hard);

  if (hard) {
    const active = document.activeElement;
    if (active instanceof HTMLElement) {
      try {
        active.blur();
      } catch {
        /* ignore */
      }
    }
    document.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Escape',
        code: 'Escape',
        keyCode: 27,
        which: 27,
        bubbles: true,
        cancelable: true,
      })
    );
    await wait(40);
  }

  // 点页面空白触发 outside click（多数组件靠这个关，且不会取消已选值）
  const spot = document.elementFromPoint(8, 8);
  const unsafe = spot?.closest(
    'a, button, input, textarea, select, [role="button"], [onclick]'
  );
  const clickTarget = !unsafe && spot instanceof HTMLElement ? spot : document.body;
  for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'] as const) {
    clickTarget.dispatchEvent(
      new MouseEvent(type, {
        bubbles: true,
        cancelable: true,
        view: window,
        clientX: 8,
        clientY: 8,
        button: 0,
      })
    );
  }
  await wait(60);

  if (hard) {
    const stillOpen = document.querySelector(
      [
        '.ant-picker-dropdown:not(.ant-picker-dropdown-hidden)',
        '.ant-select-dropdown:not(.ant-select-dropdown-hidden)',
        '.el-picker__popper:not([style*="display: none"])',
        '.el-select-dropdown:not([style*="display: none"])',
        '[class*="picker-dropdown"]:not([class*="hidden"])',
        '[class*="select-dropdown"]:not([class*="hidden"])',
      ].join(',')
    );
    if (stillOpen) {
      document.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'Escape',
          code: 'Escape',
          keyCode: 27,
          bubbles: true,
          cancelable: true,
        })
      );
      await wait(40);
    }
  }
}

export function setNativeValue(element: HTMLInputElement | HTMLTextAreaElement, value: string): void {
  const oldValue = element.value;
  const nativeInputValueSetter = Object.getOwnPropertyDescriptor(
    window.HTMLInputElement.prototype,
    'value'
  )?.set;
  const nativeTextAreaValueSetter = Object.getOwnPropertyDescriptor(
    window.HTMLTextAreaElement.prototype,
    'value'
  )?.set;

  if (element.tagName === 'INPUT' && nativeInputValueSetter) {
    nativeInputValueSetter.call(element, value);
  } else if (element.tagName === 'TEXTAREA' && nativeTextAreaValueSetter) {
    nativeTextAreaValueSetter.call(element, value);
  } else {
    element.value = value;
  }

  const tracked = element as HTMLInputElement & {
    _valueTracker?: { setValue: (value: string) => void };
  };
  tracked._valueTracker?.setValue(oldValue);
  triggerEvents(element);
}

export function triggerEvents(element: HTMLElement): void {
  const inputEvent = new Event('input', { bubbles: true, cancelable: true });
  element.dispatchEvent(inputEvent);
  triggerReactChange(element, inputEvent);

  for (const event of [
    new Event('change', { bubbles: true, cancelable: true }),
    new Event('blur', { bubbles: true, cancelable: true }),
  ]) {
    element.dispatchEvent(event);
  }
}

function triggerReactChange(element: HTMLElement, nativeEvent: Event): void {
  const reactKey = Object.keys(element).find(
    key => key.startsWith('__reactEventHandlers$') || key.startsWith('__reactProps$')
  );
  const handlers = reactKey ? (element as any)[reactKey] : null;
  if (typeof handlers?.onChange !== 'function') return;

  handlers.onChange({
    target: element,
    currentTarget: element,
    type: 'change',
    nativeEvent,
    bubbles: true,
    cancelable: true,
    defaultPrevented: false,
    isDefaultPrevented: () => false,
    isPropagationStopped: () => false,
    persist: () => {},
  });
}

export function findVisibleDropdown(selectors: string[]): HTMLElement | null {
  for (const selector of selectors) {
    const nodes = Array.from(document.querySelectorAll<HTMLElement>(selector));
    const visible = nodes.find(node => {
      const style = window.getComputedStyle(node);
      return (
        style.display !== 'none' &&
        style.visibility !== 'hidden' &&
        !node.className.toString().includes('hidden')
      );
    });
    if (visible) return visible;
  }
  return null;
}

/** 学历等选项的同义写法，便于点中站点文案 */
export function expandSelectValueAliases(value: string): string[] {
  const raw = value.trim();
  if (!raw) return [];
  const aliases = [raw];
  if (/^硕士|硕士研究生|master/i.test(raw) || raw === '研究生') {
    aliases.push('硕士', '硕士研究生', 'Master');
  }
  if (/本科|学士|bachelor/i.test(raw)) {
    aliases.push('本科', '学士', '大学本科', 'Bachelor');
  }
  if (/博士|phd|doctor/i.test(raw)) {
    aliases.push('博士', '博士研究生', 'PhD', 'Doctor', 'Doctorate');
  }
  if (/专科|大专|associate/i.test(raw)) {
    aliases.push('专科', '大专', 'Associate');
  }
  if (/高中|中专|high\s*school/i.test(raw)) {
    aliases.push('高中', '中专', '专职', 'High School');
  }
  if (/初中|middle/i.test(raw)) aliases.push('初中');
  if (/^MBA$/i.test(raw)) aliases.push('MBA');
  return Array.from(new Set(aliases.map(item => item.trim()).filter(Boolean)));
}

function isVisibleNode(node: HTMLElement): boolean {
  const style = window.getComputedStyle(node);
  if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
    return false;
  }
  return node.getClientRects().length > 0;
}

export async function clickMatchingOption(
  options: HTMLElement[],
  value: string
): Promise<boolean> {
  const variants = expandSelectValueAliases(value);
  let best: { option: HTMLElement; score: number } | null = null;

  for (const option of options) {
    const text = (option.textContent || '').replace(/\s+/g, ' ').trim();
    if (!text || text.length > 40) continue;
    const cls = option.className?.toString?.() || '';
    if (/disabled|disable/i.test(cls) || option.getAttribute('aria-disabled') === 'true') {
      continue;
    }

    for (const variant of variants) {
      const exact = normalizeText(text) === normalizeText(variant);
      if (!exact && !textsMatch(text, variant)) continue;
      // 精确相等绝对优先，避免「硕士」点成「博士」这类邻近项
      const score =
        (exact ? 200 : 40) +
        (text.length === variant.length ? 20 : 0) -
        Math.min(text.length, 20);
      if (!best || score > best.score) best = { option, score };
    }
  }

  if (!best) return false;
  const target =
    best.option.closest<HTMLElement>(
      '[role="option"], .ant-select-item-option, .el-select-dropdown__item, li'
    ) || best.option;
  realClick(target);
  await wait(200);
  return true;
}

/** 打开后收集可见下拉选项（兼容 portal / 无 role 的自定义列表） */
export function collectVisibleSelectOptions(scope: ParentNode = document): HTMLElement[] {
  const nodes = Array.from(
    scope.querySelectorAll<HTMLElement>(
      [
        '[role="option"]',
        '.ant-select-item-option',
        '.el-select-dropdown__item',
        '.ud__select__list__item',
        '.arco-select-option',
        'li[class*="option"]',
        'div[class*="option"]',
        'li',
      ].join(',')
    )
  );

  const fromSelectors = nodes.filter(node => {
    if (!isVisibleNode(node)) return false;
    const text = (node.textContent || '').replace(/\s+/g, ' ').trim();
    if (!text || text.length > 40) return false;
    if (node.querySelector('input, textarea, select')) return false;
    return true;
  });

  // 自定义下拉：浮层里一排短文本 div（学历：博士/硕士/本科…）
  const panels = Array.from(
    (scope === document ? document : scope).querySelectorAll<HTMLElement>(
      [
        '[class*="dropdown"]',
        '[class*="Dropdown"]',
        '[class*="select-popup"]',
        '[class*="popover"]',
        '[class*="Popup"]',
        '[role="listbox"]',
      ].join(',')
    )
  ).filter(isVisibleNode);

  const fromPanels: HTMLElement[] = [];
  for (const panel of panels) {
    const rect = panel.getBoundingClientRect();
    if (rect.width < 60 || rect.height < 40) continue;
    const items = Array.from(panel.querySelectorAll<HTMLElement>('div, span, li, p, a'));
    for (const item of items) {
      if (!isVisibleNode(item)) continue;
      const text = (item.textContent || '').replace(/\s+/g, '').trim();
      // 学历/选项常见短文案；排除整块容器
      if (!text || text.length > 16) continue;
      if (item.querySelector('input, textarea, select, ul, table')) continue;
      if (item.querySelector('div, li') && (item.textContent || '').trim().length > 16) continue;
      fromPanels.push(item);
    }
  }

  const merged = [...fromSelectors, ...fromPanels];
  // 去重：保留最内层
  return merged.filter(
    (node, index, arr) => !arr.some((other, j) => j !== index && node.contains(other) && other !== node)
  );
}

export function parseDateParts(value: string): { year: number; month: number; day: number } | null {
  const match = value.trim().match(/(\d{4})\D+(\d{1,2})(?:\D+(\d{1,2}))?/);
  if (!match) return null;
  return {
    year: Number(match[1]),
    month: Number(match[2]),
    day: match[3] ? Number(match[3]) : 1,
  };
}
