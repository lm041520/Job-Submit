import { formatDateForSite } from '../siteHints';
import type { FieldAdapter, FillableElement } from './shared';
import {
  dismissOpenPopups,
  dispatchTrustedClick,
  findVisibleDropdown,
  parseDateParts,
  realClick,
  setNativeValue,
  wait,
} from './shared';

function controlHint(element: FillableElement): string {
  return [
    element.getAttribute('placeholder') || '',
    element.getAttribute('aria-label') || '',
    element.getAttribute('name') || '',
    element.id || '',
    element.querySelector?.('[placeholder]')?.getAttribute('placeholder') || '',
    (
      element.querySelector?.(
        '[class*="placeholder"], [class*="Placeholder"]'
      ) as HTMLElement | null
    )?.textContent || '',
    element.className?.toString?.() || '',
  ].join(' ');
}

function preferMonthOnly(element: FillableElement): boolean {
  if (element instanceof HTMLInputElement && element.type === 'month') return true;
  const hint = controlHint(element);
  if (/YYYY\s*[-/]\s*MM\s*[-/]\s*DD|yyyy\s*[-/]\s*mm\s*[-/]\s*dd/i.test(hint)) {
    return false;
  }
  return /年月|YYYY\s*[-/]\s*MM|yyyy\s*[-/]\s*mm|YYYY\s*-\s*MM|不选日|仅月/i.test(hint);
}

function dateValueForElement(element: FillableElement, value: string): string {
  if (preferMonthOnly(element)) {
    const parts = parseDateParts(value);
    if (!parts) return value;
    return `${parts.year}-${String(parts.month).padStart(2, '0')}`;
  }
  return formatDateForSite(value) || value;
}

type DateParts = { year: number; month: number; day: number };

function isVisible(el: HTMLElement): boolean {
  const style = window.getComputedStyle(el);
  return (
    style.display !== 'none' &&
    style.visibility !== 'hidden' &&
    style.opacity !== '0' &&
    el.getClientRects().length > 0
  );
}

function findOpenDatePanel(): HTMLElement | null {
  return findVisibleDropdown([
    '.ant-picker-dropdown:not(.ant-picker-dropdown-hidden)',
    '.ant-calendar-picker-container',
    '.el-picker__popper:not([style*="display: none"])',
    '.el-date-picker',
    '.el-picker-panel',
    '.ud__picker__panel',
    '.ud__picker-dropdown',
    '.arco-picker-container',
    '.arco-panel-date',
    '[class*="datepicker"]',
    '[class*="DatePicker"]',
    '[class*="picker-dropdown"]',
    '[class*="picker__popper"]',
    '[class*="calendar-panel"]',
    '[class*="month-picker"]',
    '[class*="MonthPicker"]',
    '[class*="year-month"]',
    '[role="dialog"]',
  ]);
}

function cellOwnText(node: HTMLElement): string {
  let own = '';
  for (const child of Array.from(node.childNodes)) {
    if (child.nodeType === Node.TEXT_NODE) own += child.textContent || '';
  }
  own = own.replace(/\s+/g, '').trim();
  if (own) return own;
  // 单层包裹：<li><span>2024</span></li>
  if (node.children.length === 1) {
    const only = node.children[0] as HTMLElement;
    if (only.children.length === 0) {
      return (only.textContent || '').replace(/\s+/g, '').trim();
    }
  }
  const full = (node.textContent || '').replace(/\s+/g, '').trim();
  return full.length <= 4 ? full : '';
}

function leafPickerCells(panel: HTMLElement): HTMLElement[] {
  return Array.from(
    panel.querySelectorAll<HTMLElement>(
      'li, td, [role="option"], [role="gridcell"], div, span, a, button'
    )
  ).filter(node => {
    if (!isVisible(node)) return false;
    const text = cellOwnText(node);
    if (!text || text.length > 4) return false;
    // 只要叶子文案节点，避免点到整列容器
    if (node.querySelector('li, td, [role="option"], [role="gridcell"]')) return false;
    return true;
  });
}

/** 截图这类：左侧年份列表 + 右侧月份列表（YYYY-MM） */
function detectYearMonthColumns(panel: HTMLElement): {
  years: HTMLElement[];
  months: HTMLElement[];
} {
  const cells = leafPickerCells(panel);
  const years = cells.filter(node => /^\d{4}$/.test(cellOwnText(node)));
  const months = cells.filter(node => {
    const text = cellOwnText(node);
    return /^(0?[1-9]|1[0-2])$/.test(text) || /^(0?[1-9]|1[0-2])月$/.test(text);
  });
  return { years, months };
}

async function scrollCellIntoColumn(
  cell: HTMLElement | undefined,
  direction: 1 | -1
): Promise<void> {
  const scroller =
    cell?.closest<HTMLElement>(
      '[class*="scroll"], [class*="list"], ul, ol, div[style*="overflow"]'
    ) || cell?.parentElement;
  if (!scroller) return;
  scroller.scrollTop += direction * 96;
  await wait(90);
}

function clickPickerCell(node: HTMLElement): void {
  realClick(node);
}

/** 在页面上找「左侧年 + 右侧月」浮层（不依赖组件 class） */
function findYearMonthDualPanel(): HTMLElement | null {
  const known = findOpenDatePanel();
  if (known) {
    const cols = detectYearMonthColumns(known);
    if (cols.years.length >= 3 && cols.months.length >= 3) return known;
  }

  const candidates = Array.from(document.querySelectorAll<HTMLElement>('div, ul, section, aside'));
  let best: { el: HTMLElement; score: number } | null = null;
  for (const el of candidates) {
    if (!isVisible(el)) continue;
    const rect = el.getBoundingClientRect();
    if (rect.width < 100 || rect.height < 80 || rect.width > 640 || rect.height > 560) continue;
    const { years, months } = detectYearMonthColumns(el);
    if (years.length < 3 || months.length < 3) continue;
    const style = window.getComputedStyle(el);
    const floating = /absolute|fixed/.test(style.position) ? 20 : 0;
    // 偏好刚好包住两列的较小容器，避免点到整页
    const score =
      years.length +
      months.length +
      floating -
      Math.min(rect.width, 400) / 40 -
      Math.min(rect.height, 400) / 40;
    if (!best || score > best.score) best = { el, score };
  }
  return best?.el || null;
}

async function clickYearCell(panel: HTMLElement, year: number): Promise<boolean> {
  for (let attempt = 0; attempt < 40; attempt++) {
    const scope = findYearMonthDualPanel() || findOpenDatePanel() || panel;
    const { years } = detectYearMonthColumns(scope);
    if (years.length < 2) return false;

    const yearNums = years
      .map(node => Number(cellOwnText(node)))
      .filter(n => Number.isFinite(n));
    const hit = years.find(node => Number(cellOwnText(node)) === year);
    if (hit) {
      clickPickerCell(hit);
      await wait(220);
      return true;
    }

    const minY = Math.min(...yearNums);
    const maxY = Math.max(...yearNums);
    // 常见 UI 年份倒序（2026→2018），滚动方向按可见区间判断
    if (year > maxY) await scrollCellIntoColumn(years[0], -1);
    else if (year < minY) await scrollCellIntoColumn(years[years.length - 1], 1);
    else await scrollCellIntoColumn(years[Math.floor(years.length / 2)], year > yearNums[0]! ? 1 : -1);
  }
  return false;
}

async function clickMonthCell(panel: HTMLElement, month: number): Promise<boolean> {
  for (let attempt = 0; attempt < 28; attempt++) {
    const scope = findYearMonthDualPanel() || findOpenDatePanel() || panel;
    const { months } = detectYearMonthColumns(scope);
    if (months.length < 2) {
      return selectMonthViaDropdown(scope, month);
    }

    const matched = months.find(node => {
      const text = cellOwnText(node).replace(/月$/, '');
      return Number(text) === month;
    });
    if (matched) {
      clickPickerCell(matched);
      await wait(220);
      return true;
    }

    await scrollCellIntoColumn(months[0], month > 6 ? 1 : -1);
  }
  return false;
}

/** 全页精确点选可见年月文案（双列选择器的兜底） */
function findExactVisibleToken(token: string, scope: ParentNode = document): HTMLElement | null {
  const nodes = Array.from(
    scope.querySelectorAll<HTMLElement>('li, td, div, span, a, button, [role="option"], [role="gridcell"]')
  );
  const exact = nodes.find(node => {
    if (!isVisible(node)) return false;
    return cellOwnText(node) === token || (node.textContent || '').replace(/\s+/g, '').trim() === token;
  });
  if (exact) return exact;
  return (
    nodes.find(node => {
      if (!isVisible(node)) return false;
      const text = (node.textContent || '').replace(/\s+/g, '').trim();
      return text === token && text.length <= 4;
    }) || null
  );
}

async function fillYearMonthDualColumn(
  panel: HTMLElement,
  parts: DateParts
): Promise<boolean> {
  let yearOk = await clickYearCell(panel, parts.year);
  if (!yearOk) {
    const yearNode =
      findExactVisibleToken(String(parts.year), panel) ||
      findExactVisibleToken(String(parts.year), document);
    if (yearNode) {
      clickPickerCell(yearNode);
      await wait(220);
      yearOk = true;
    }
  }
  if (!yearOk) return false;

  await wait(120);
  const nextPanel = findYearMonthDualPanel() || findOpenDatePanel() || panel;
  let monthOk = await clickMonthCell(nextPanel, parts.month);
  if (!monthOk) {
    const monthToken = String(parts.month).padStart(2, '0');
    const monthNode =
      findExactVisibleToken(monthToken, nextPanel) ||
      findExactVisibleToken(String(parts.month), nextPanel) ||
      findExactVisibleToken(monthToken, document) ||
      findExactVisibleToken(`${parts.month}月`, document);
    if (monthNode) {
      clickPickerCell(monthNode);
      await wait(220);
      monthOk = true;
    }
  }
  return monthOk;
}

/** 只有年份网格（如获奖时间点开后停在年面板）→ 点年再点月 */
async function fillYearGridThenMonth(panel: HTMLElement, parts: DateParts): Promise<boolean> {
  const { years, months } = detectYearMonthColumns(panel);
  if (years.length < 3 || months.length >= 3) return false;

  const yearOk = await clickYearCell(panel, parts.year);
  if (!yearOk) return false;

  await wait(220);
  const next = findYearMonthDualPanel() || findOpenDatePanel() || panel;
  const monthOk = await clickMonthCell(next, parts.month);
  if (monthOk) return true;
  return selectMonthViaDropdown(next, parts.month);
}

function parseHeaderYearMonth(panel: HTMLElement): { year: number; month: number } | null {
  const headerText = (
    panel.querySelector(
      '.ant-picker-header, .el-date-picker__header, .ud__picker__header, [class*="picker-header"], [class*="calendar-header"]'
    )?.textContent ||
    panel.textContent ||
    ''
  ).replace(/\s+/g, ' ');

  const cn = headerText.match(/(\d{4})\s*年\s*(\d{1,2})\s*月/);
  if (cn) return { year: Number(cn[1]), month: Number(cn[2]) };

  const en = headerText.match(/([A-Za-z]+)\s+(\d{4})/);
  if (en) {
    const months = [
      'jan',
      'feb',
      'mar',
      'apr',
      'may',
      'jun',
      'jul',
      'aug',
      'sep',
      'oct',
      'nov',
      'dec',
    ];
    const idx = months.findIndex(m => en[1].toLowerCase().startsWith(m));
    if (idx >= 0) return { year: Number(en[2]), month: idx + 1 };
  }

  const y = headerText.match(/(\d{4})/);
  const m = headerText.match(/(?:^|[^\d])(\d{1,2})\s*月/);
  if (y && m) return { year: Number(y[1]), month: Number(m[1]) };
  return null;
}

function findClickableByText(scope: ParentNode, patterns: RegExp[]): HTMLElement | null {
  const nodes = Array.from(
    scope.querySelectorAll<HTMLElement>('button, a, span, div, td, li, [role="button"], [role="gridcell"]')
  );
  for (const node of nodes) {
    if (!isVisible(node)) continue;
    const text = (node.textContent || '').trim();
    if (!text || text.length > 24) continue;
    if (node.querySelector('input, textarea, table')) continue;
    if (patterns.some(p => p.test(text))) return node;
  }
  return null;
}

/** 点年/月标题打开下拉式年/月面板，再点对应项 */
async function selectYearViaDropdown(panel: HTMLElement, year: number): Promise<boolean> {
  const yearTriggers = Array.from(
    panel.querySelectorAll<HTMLElement>(
      [
        '.ant-picker-year-btn',
        '.ant-calendar-year-select',
        '.el-date-picker__header-label',
        '.arco-picker-header-label',
        'button',
        'span',
        'div',
        'a',
      ].join(',')
    )
  ).filter(node => {
    if (!isVisible(node)) return false;
    const text = (node.textContent || '').trim();
    return /^\d{4}$/.test(text) || /\d{4}\s*年/.test(text) || /年/.test(text) && /\d{4}/.test(text);
  });

  // Element 有两个 header-label：年、月；优先点带 4 位年份的
  const yearBtn =
    yearTriggers.find(n => /\d{4}/.test(n.textContent || '')) ||
    findClickableByText(panel, [/\d{4}\s*年/, /^\d{4}$/]);

  if (!yearBtn) return false;
  dispatchTrustedClick(yearBtn);
  await wait(220);

  for (let attempt = 0; attempt < 48; attempt++) {
    const cells = Array.from(
      document.querySelectorAll<HTMLElement>(
        [
          '.ant-picker-year-panel .ant-picker-cell',
          '.ant-picker-cell-inner',
          '.ant-calendar-year-panel-cell',
          '.el-year-table td .cell',
          '.el-year-table td',
          '.arco-panel-year-cell',
          '[class*="year"] td',
          '[class*="year"] [class*="cell"]',
          'td',
          'li',
          'div[role="option"]',
          '[role="gridcell"]',
        ].join(',')
      )
    ).filter(isVisible);

    const target = cells.find(cell => {
      const text = (cell.textContent || '').trim();
      if (cell.className.toString().includes('disabled')) return false;
      return text === String(year) || text === `${year}年` || new RegExp(`^${year}$`).test(text);
    });
    if (target) {
      dispatchTrustedClick(target);
      await wait(200);
      return true;
    }

    const next =
      panel.querySelector<HTMLElement>(
        '.ant-picker-header-super-next-btn, .el-picker-panel__icon-btn.arrow-right, .el-date-picker__next-btn, [class*="super-next"], [class*="next-year"], [aria-label*="下一年"], [aria-label*="next year"]'
      ) || findClickableByText(panel, [/^»$/, /^>>$/, /^››$/]);
    const prev =
      panel.querySelector<HTMLElement>(
        '.ant-picker-header-super-prev-btn, .el-picker-panel__icon-btn.arrow-left, .el-date-picker__prev-btn, [class*="super-prev"], [class*="prev-year"], [aria-label*="上一年"], [aria-label*="prev year"]'
      ) || findClickableByText(panel, [/^«$/, /^<<$/, /^‹‹$/]);

    const header = parseHeaderYearMonth(panel);
    if (header && next && year > header.year) {
      dispatchTrustedClick(next);
    } else if (prev) {
      dispatchTrustedClick(prev);
    } else if (next) {
      dispatchTrustedClick(next);
    } else {
      break;
    }
    await wait(140);
  }
  return false;
}

async function selectMonthViaDropdown(panel: HTMLElement, month: number): Promise<boolean> {
  const monthBtn =
    Array.from(
      panel.querySelectorAll<HTMLElement>(
        '.ant-picker-month-btn, .ant-calendar-month-select, .el-date-picker__header-label, .arco-picker-header-label, button, span, div'
      )
    ).find(node => {
      if (!isVisible(node)) return false;
      const text = (node.textContent || '').trim();
      return /^\d{1,2}\s*月$/.test(text) || /月/.test(text) && !/\d{4}/.test(text);
    }) || findClickableByText(panel, [/^\d{1,2}\s*月$/, /^[一二三四五六七八九十]+月$/]);

  if (monthBtn) {
    dispatchTrustedClick(monthBtn);
    await wait(200);
  }

  const monthNames = [
    '一月',
    '二月',
    '三月',
    '四月',
    '五月',
    '六月',
    '七月',
    '八月',
    '九月',
    '十月',
    '十一月',
    '十二月',
  ];
  const cells = Array.from(
    document.querySelectorAll<HTMLElement>(
      [
        '.ant-picker-month-panel .ant-picker-cell',
        '.ant-calendar-month-panel-cell',
        '.el-month-table td .cell',
        '.el-month-table td',
        '.arco-panel-month-cell',
        '[class*="month"] td',
        '[class*="month"] [class*="cell"]',
        'td',
        'li',
        '[role="gridcell"]',
      ].join(',')
    )
  ).filter(isVisible);

  const target = cells.find(cell => {
    if (cell.className.toString().includes('disabled')) return false;
    const text = (cell.textContent || '').replace(/\s+/g, '');
    return (
      text === `${month}月` ||
      text === monthNames[month - 1] ||
      text === String(month) ||
      text === String(month).padStart(2, '0')
    );
  });
  if (!target) return false;
  dispatchTrustedClick(target);
  await wait(200);
  return true;
}

/** 用 << < > >> 翻到目标年月（截图这类日历） */
async function navigateToYearMonthByArrows(panel: HTMLElement, parts: DateParts): Promise<boolean> {
  for (let i = 0; i < 36; i++) {
    const header = parseHeaderYearMonth(panel);
    if (!header) return false;
    if (header.year === parts.year && header.month === parts.month) return true;

    const current = header.year * 12 + header.month;
    const target = parts.year * 12 + parts.month;
    const diff = target - current;

    if (Math.abs(diff) >= 12) {
      const btn =
        diff > 0
          ? panel.querySelector<HTMLElement>(
              '.ant-picker-header-super-next-btn, .el-date-picker__next-btn, [class*="d-arrow-right"], [class*="super-next"], button[aria-label*="年"]'
            ) || findClickableByText(panel, [/^»$/, /^>>$/])
          : panel.querySelector<HTMLElement>(
              '.ant-picker-header-super-prev-btn, .el-date-picker__prev-btn, [class*="d-arrow-left"], [class*="super-prev"]'
            ) || findClickableByText(panel, [/^«$/, /^<<$/]);
      // 双箭头找不到时退化为单箭头连点
      if (btn) {
        const steps = Math.min(Math.abs(diff) >= 12 ? Math.floor(Math.abs(diff) / 12) : 1, 3);
        for (let s = 0; s < steps; s++) {
          dispatchTrustedClick(btn);
          await wait(100);
        }
        continue;
      }
    }

    const monthBtn =
      diff > 0
        ? panel.querySelector<HTMLElement>(
            '.ant-picker-header-next-btn, .el-icon-arrow-right, .el-picker-panel__icon-btn:last-child, [class*="arrow-right"], [aria-label*="下个月"], [aria-label*="next month"]'
          ) || findClickableByText(panel, [/^>$/, /^›$/, /^＞$/])
        : panel.querySelector<HTMLElement>(
            '.ant-picker-header-prev-btn, .el-icon-arrow-left, .el-picker-panel__icon-btn:first-child, [class*="arrow-left"], [aria-label*="上个月"], [aria-label*="prev month"]'
          ) || findClickableByText(panel, [/^<$/, /^‹$/, /^＜$/]);

    if (!monthBtn) return false;
    dispatchTrustedClick(monthBtn);
    await wait(110);
  }
  return false;
}

async function clickDayCell(panel: HTMLElement, day: number): Promise<boolean> {
  const cells = Array.from(
    panel.querySelectorAll<HTMLElement>(
      [
        '.ant-picker-cell:not(.ant-picker-cell-disabled):not(.ant-picker-cell-in-view) .ant-picker-cell-inner',
        '.ant-picker-cell-in-view:not(.ant-picker-cell-disabled) .ant-picker-cell-inner',
        '.ant-picker-cell:not(.ant-picker-cell-disabled) .ant-picker-cell-inner',
        '.ant-calendar-date',
        '.el-date-table td.available:not(.prev-month):not(.next-month) span',
        '.el-date-table td.available span',
        '.el-date-table td:not(.disabled):not(.prev-month):not(.next-month) span',
        '.ud__picker__cell-interactive-area',
        '.arco-picker-cell:not(.arco-picker-cell-disabled) .arco-picker-date',
        'td:not([class*="disabled"]):not([class*="prev"]):not([class*="next"]) span',
        'td:not([class*="disabled"]) div',
        '[role="gridcell"]:not([aria-disabled="true"])',
      ].join(',')
    )
  ).filter(isVisible);

  // 优先「本月」格子：排除 prev/next month class
  const inMonth = cells.filter(cell => {
    const cls = `${cell.className} ${cell.parentElement?.className || ''}`;
    return !/prev-month|next-month|ant-picker-cell-out|other-month|not-current/i.test(cls);
  });

  const pool = inMonth.length ? inMonth : cells;
  const target = pool.find(cell => {
    const text = (cell.textContent || '').trim();
    return Number(text) === day;
  });
  if (!target) return false;
  dispatchTrustedClick(target);
  await wait(160);
  return true;
}

/**
 * 精确日期填写：打开日历 → 年/月下拉点选（失败则箭头翻页）→ 点日。
 * 不再优先往 input 塞字符串。
 */
export async function fillDateByCalendarDropdown(
  element: FillableElement,
  value: string
): Promise<boolean> {
  const parts = parseDateParts(dateValueForElement(element, value));
  if (!parts) return false;

  const opener =
    element.closest<HTMLElement>(
      [
        '.ant-picker',
        '.ant-picker-input',
        '.el-date-editor',
        '.ud__picker-dateInput',
        '.ud__picker',
        '.arco-picker',
        '[class*="date-picker"]',
        '[class*="datepicker"]',
        '[class*="DatePicker"]',
        '[class*="month-picker"]',
        '[class*="MonthPicker"]',
        '[role="combobox"]',
      ].join(',')
    ) || element;

  realClick(opener);
  await wait(320);

  let panel = findYearMonthDualPanel() || findOpenDatePanel();
  if (!panel) {
    // 再点一次控件本体
    realClick(element);
    await wait(280);
    panel = findYearMonthDualPanel() || findOpenDatePanel();
  }
  if (!panel) return false;

  // 0) 双列年月面板（左侧年、右侧月，占位 YYYY-MM）——优先于日历点日
  let columns = detectYearMonthColumns(panel);
  const monthOnly = preferMonthOnly(element) || Boolean(value.match(/^\d{4}\D+\d{1,2}$/));
  if (columns.years.length >= 3 && columns.months.length >= 3) {
    const dualOk = await fillYearMonthDualColumn(panel, parts);
    if (dualOk) {
      await wait(80);
      return true;
    }
    panel = findYearMonthDualPanel() || findOpenDatePanel() || panel;
    columns = detectYearMonthColumns(panel);
  }

  // 0.5) 只有年份网格（获奖时间等）：先点年再进月
  if (columns.years.length >= 3 && columns.months.length < 3) {
    const gridOk = await fillYearGridThenMonth(panel, parts);
    if (gridOk) {
      await wait(80);
      return true;
    }
    panel = findOpenDatePanel() || panel;
  }

  // Ant/Element month panel：只有月网格、无日
  if (monthOnly || panel.querySelector('.ant-picker-month-panel, .el-month-table, [class*="month-panel"]')) {
    const yearOk = await selectYearViaDropdown(panel, parts.year);
    panel = findOpenDatePanel() || panel;
    if (yearOk || parseHeaderYearMonth(panel)?.year === parts.year || columns.years.length === 0) {
      const monthOk = await selectMonthViaDropdown(panel, parts.month);
      if (monthOk) {
        await wait(80);
        return true;
      }
    }
  }

  // 1) 年下拉
  const yearOk = await selectYearViaDropdown(panel, parts.year);
  panel = findOpenDatePanel() || panel;

  // 2) 月下拉
  let monthOk = false;
  if (yearOk || parseHeaderYearMonth(panel)?.year === parts.year) {
    monthOk = await selectMonthViaDropdown(panel, parts.month);
    panel = findOpenDatePanel() || panel;
  }

  // 3) 下拉失败则用箭头翻到目标年月
  const header = parseHeaderYearMonth(panel);
  if (!header || header.year !== parts.year || header.month !== parts.month) {
    await navigateToYearMonthByArrows(panel, parts);
    panel = findOpenDatePanel() || panel;
  }

  // 月选择器点完月即结束；不要再找「日」
  if (monthOnly && monthOk) {
    await wait(80);
    return true;
  }

  const dayOk = await clickDayCell(panel, parts.day);
  if (dayOk) {
    await wait(80);
    return true;
  }

  // 资料只有年月时：点当月 1 号（常见网申月选也会落到日）
  if (!value.match(/\d{4}\D+\d{1,2}\D+\d{1,2}/)) {
    const fallbackDay = await clickDayCell(panel, parts.day || 1);
    if (fallbackDay) return true;
  }

  return false;
}

async function fillDateWithFallback(element: FillableElement, value: string): Promise<boolean> {
  const normalized = dateValueForElement(element, value);
  let ok = false;

  try {
    // 原生 date/month 控件直接赋值最准
    if (
      element instanceof HTMLInputElement &&
      (element.type === 'date' || element.type === 'month' || element.type === 'datetime-local')
    ) {
      const parts = parseDateParts(normalized);
      if (!parts) return false;
      const nativeValue =
        element.type === 'month'
          ? `${parts.year}-${String(parts.month).padStart(2, '0')}`
          : `${parts.year}-${String(parts.month).padStart(2, '0')}-${String(parts.day).padStart(2, '0')}`;
      setNativeValue(element, nativeValue);
      await wait(40);
      ok = Boolean(element.value);
      return ok;
    }

    ok = await fillDateByCalendarDropdown(element, normalized);
    if (ok) {
      await wait(180);
      return true;
    }

    // 双列面板已打开但前面没点中：再直接按可见文案点一次
    const parts = parseDateParts(normalized);
    if (parts) {
      const panel = findYearMonthDualPanel() || findOpenDatePanel();
      if (panel) {
        ok = await fillYearMonthDualColumn(panel, parts);
        if (ok) {
          await wait(180);
          return true;
        }
      }
    }

    // 最后才退回写字符串（部分站点只认 input）
    if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) {
      setNativeValue(element, normalized);
      await wait(60);
      ok = Boolean(element.value);
      return ok;
    }
    return false;
  } finally {
    // 成功只用 outside click 关；失败才 Escape，避免刚选中就被取消
    await dismissOpenPopups({ hard: !ok });
  }
}

function isLikelyDateInput(element: FillableElement): boolean {
  if (element instanceof HTMLInputElement) {
    if (element.type === 'date' || element.type === 'month' || element.type === 'datetime-local') {
      return true;
    }
    if (
      element.readOnly &&
      element.closest('[class*="picker"], [class*="date"], [class*="calendar"]')
    ) {
      return true;
    }
  }
  const hint = controlHint(element);
  if (
    /YYYY\s*-\s*MM|yyyy-mm|date|time|日期|时间|年月|出生|毕业|入职|开始|结束|起止/i.test(hint)
  ) {
    return true;
  }
  return Boolean(
    element.closest(
      '.ant-picker, .el-date-editor, .ud__picker, .arco-picker, [class*="datepicker"], [class*="date-picker"], [class*="month-picker"]'
    )
  );
}

function readDateValue(element: FillableElement): string {
  const root = element.closest<HTMLElement>(
    '.ant-picker, .el-date-editor, .ud__picker, .arco-picker, [class*="date"], [class*="picker"]'
  );
  const shown = (
    root?.querySelector(
      '.ant-picker-input input, .el-input__inner, .ud__picker-dateInput input, input'
    ) as HTMLInputElement | null
  )?.value;
  const own =
    element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement
      ? element.value
      : '';
  const text = (root?.textContent || element.textContent || '').replace(/\s+/g, ' ').trim();
  const fromText = text.match(/\d{4}\s*[-/.年]\s*\d{1,2}/)?.[0] || '';
  return (shown || own || fromText || '').trim();
}

export const antDateAdapter: FieldAdapter = {
  kind: 'ant-date',
  match(element) {
    return Boolean(
      element.closest('.ant-picker, .ant-calendar-picker, .ant-picker-input') ||
        (element instanceof HTMLInputElement && element.className.toString().includes('ant-picker'))
    );
  },
  fill: fillDateWithFallback,
  readBack: readDateValue,
};

export const elDateAdapter: FieldAdapter = {
  kind: 'el-date',
  match(element) {
    return Boolean(element.closest('.el-date-editor, .el-date-picker'));
  },
  fill: fillDateWithFallback,
  readBack: readDateValue,
};

export const udDateAdapter: FieldAdapter = {
  kind: 'ud-date',
  match(element) {
    return Boolean(
      element.closest('.ud__picker-dateInput, .ud__picker, .throne-biz-date-range-picker-input')
    );
  },
  fill: fillDateWithFallback,
  readBack: readDateValue,
};

/** 通用日历日期：截图这类绿框日历也能走年/月下拉 + 点日 */
export const calendarDateAdapter: FieldAdapter = {
  kind: 'calendar-date',
  match(element) {
    if (antDateAdapter.match(element) || elDateAdapter.match(element) || udDateAdapter.match(element)) {
      return false;
    }
    return isLikelyDateInput(element);
  },
  fill: fillDateWithFallback,
  readBack: readDateValue,
};
