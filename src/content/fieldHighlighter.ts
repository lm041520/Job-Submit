import type { FillFieldResult, FillFieldStatus, FillFormSummary } from '../shared/types';

const STYLE_ID = 'job-submit-fill-highlight-style';
const MARK_ATTR = 'data-js-fill-status';

const STATUS_COLOR: Record<FillFieldStatus, string> = {
  success: 'rgba(34, 197, 94, 0.28)',
  skipped: 'rgba(34, 197, 94, 0.12)',
  unmatched: 'rgba(234, 179, 8, 0.35)',
  emptyValue: 'rgba(234, 179, 8, 0.22)',
  error: 'rgba(239, 68, 68, 0.35)',
};

function ensureStyle(): void {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    [${MARK_ATTR}] {
      transition: background-color 0.25s ease, outline-color 0.25s ease;
      outline: 2px solid transparent;
      outline-offset: 1px;
    }
    [${MARK_ATTR}="success"], [${MARK_ATTR}="skipped"] {
      outline-color: rgba(34, 197, 94, 0.55) !important;
    }
    [${MARK_ATTR}="unmatched"], [${MARK_ATTR}="emptyValue"] {
      outline-color: rgba(234, 179, 8, 0.7) !important;
    }
    [${MARK_ATTR}="error"] {
      outline-color: rgba(239, 68, 68, 0.75) !important;
      animation: js-fill-pulse 1.4s ease-in-out 2;
    }
    @keyframes js-fill-pulse {
      0%, 100% { outline-width: 2px; }
      50% { outline-width: 3px; }
    }
  `;
  document.head.appendChild(style);
}

function findLabelTarget(element: HTMLElement): HTMLElement {
  if (element.id) {
    const label = document.querySelector<HTMLLabelElement>(`label[for="${CSS.escape(element.id)}"]`);
    if (label) return label;
  }
  const wrapped = element.closest('label');
  if (wrapped) return wrapped;
  const field = element.closest<HTMLElement>(
    '[data-form-field-id], [data-form-field-name], [data-form-field-i18n-name], .ant-form-item, .el-form-item, .ud__form__item'
  );
  if (field) return field;
  return element;
}

export function clearFillHighlights(): void {
  document.querySelectorAll(`[${MARK_ATTR}]`).forEach(node => {
    const el = node as HTMLElement;
    el.removeAttribute(MARK_ATTR);
    el.style.removeProperty('background-color');
  });
}

export function markFillResult(result: FillFieldResult): void {
  if (!result.element?.isConnected) return;
  ensureStyle();
  const target = findLabelTarget(result.element);
  target.setAttribute(MARK_ATTR, result.status);
  target.style.backgroundColor = STATUS_COLOR[result.status];
}

export function applyFillHighlights(results: FillFieldResult[]): void {
  clearFillHighlights();
  for (const result of results) {
    markFillResult(result);
  }
}

export function getActionableResults(results: FillFieldResult[]): FillFieldResult[] {
  return results.filter(
    r =>
      (r.status === 'error' || r.status === 'unmatched' || r.status === 'emptyValue') &&
      r.element?.isConnected
  );
}

let unfilledCursor = 0;

export function scrollToNextUnfilled(results: FillFieldResult[]): FillFieldResult | null {
  const list = getActionableResults(results);
  if (list.length === 0) return null;
  unfilledCursor = unfilledCursor % list.length;
  const item = list[unfilledCursor];
  unfilledCursor += 1;
  item.element?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  if (item.element) {
    markFillResult(item);
  }
  return item;
}

export function resetUnfilledCursor(): void {
  unfilledCursor = 0;
}

export function formatFillSummary(summary: FillFormSummary): string {
  const parts = [
    `成功 ${summary.success}`,
    summary.skipped ? `跳过 ${summary.skipped}` : '',
    summary.unmatched ? `未匹配 ${summary.unmatched}` : '',
    summary.emptyValue ? `无资料 ${summary.emptyValue}` : '',
    summary.error ? `失败 ${summary.error}` : '',
  ].filter(Boolean);
  return `填充完成：${parts.join(' · ')}`;
}

export function summarizeResults(results: FillFieldResult[]): FillFormSummary {
  const summary: FillFormSummary = {
    total: results.length,
    success: 0,
    skipped: 0,
    unmatched: 0,
    emptyValue: 0,
    error: 0,
    results,
  };
  for (const item of results) {
    summary[item.status] += 1;
  }
  return summary;
}
