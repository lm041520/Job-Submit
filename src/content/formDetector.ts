import type { DetectedField } from '../shared/types';
import { FieldType } from '../shared/types';
import { FieldMatcher } from '../utils/fieldMatcher';
import { detectControlKind } from './adapters';

export interface UnmatchedField {
  element: HTMLElement;
  identifiers: ReturnType<typeof FieldMatcher.extractIdentifiers>;
}

const NATIVE_CONTROL_SELECTOR =
  'input:not([type="hidden"]):not([type="submit"]):not([type="button"]):not([type="checkbox"]):not([type="radio"]):not([type="file"]), textarea, select';

const WIDGET_SELECTOR = [
  '[role="combobox"]',
  '[aria-haspopup="listbox"]',
  '.ant-select',
  '.ant-picker',
  '.el-select',
  '.el-date-editor',
  '.ud__select',
  '.ud__picker',
  '.arco-select',
  '.arco-picker',
  '[class*="DatePicker"]',
  '[class*="date-picker"]',
  '[class*="month-picker"]',
  '[class*="MonthPicker"]',
].join(',');

/** 标签驱动发现：这些字段常是自定义下拉/年月，原生 input 可能隐藏 */
const DISCOVERY_LABEL_RE =
  /^(学历|学位|起止时间|开始时间|结束时间|入学时间|毕业时间|就读时间|性别|政治面貌|民族)$/;

export class FormDetector {
  private observer: MutationObserver | null = null;
  private detectedFields: DetectedField[] = [];
  private unmatchedFields: UnmatchedField[] = [];
  private seenElements = new Set<HTMLElement>();

  // 检测页面中的所有表单字段
  detectFields(): DetectedField[] {
    this.detectedFields = [];
    this.unmatchedFields = [];
    this.seenElements = new Set();

    const natives = document.querySelectorAll<HTMLElement>(NATIVE_CONTROL_SELECTOR);
    natives.forEach(el => this.tryAnalyze(el));

    // 自定义 combobox / 日期触发器（含隐藏 input 的外壳）
    document.querySelectorAll<HTMLElement>(WIDGET_SELECTOR).forEach(widget => {
      const fillable = this.resolveFillableFromWidget(widget);
      if (fillable) this.tryAnalyze(fillable);
    });

    // 按标签补检：学历、起止时间等常被漏掉
    this.discoverByLabels();

    if (this.unmatchedFields.length > 0) {
      const sample = this.unmatchedFields.slice(0, 8).map(f => ({
        label: f.identifiers.labelText,
        name: f.identifiers.name,
        placeholder: f.identifiers.placeholder,
        section: f.identifiers.section,
      }));
      console.log(
        `Detected ${this.detectedFields.length} form fields, ${this.unmatchedFields.length} unmatched`,
        sample
      );
    } else {
      console.log(
        `Detected ${this.detectedFields.length} form fields, ${this.unmatchedFields.length} unmatched`
      );
    }
    return this.detectedFields;
  }

  private tryAnalyze(element: HTMLElement): void {
    if (this.seenElements.has(element)) return;
    // 已有更具体的内层控件时，跳过外壳
    for (const existing of this.seenElements) {
      if (element.contains(existing) && element !== existing) return;
    }
    // 用更具体的内层替换已收录的外壳
    for (const existing of [...this.seenElements]) {
      if (existing.contains(element) && existing !== element) {
        this.seenElements.delete(existing);
        this.detectedFields = this.detectedFields.filter(f => f.element !== existing);
        this.unmatchedFields = this.unmatchedFields.filter(f => f.element !== existing);
      }
    }
    if (!this.isInteractableControl(element)) return;
    this.seenElements.add(element);
    this.analyzeElement(element);
  }

  private isElementVisible(element: HTMLElement): boolean {
    const style = window.getComputedStyle(element);
    if (style.display === 'none' || style.visibility === 'hidden') return false;
    if (element.getClientRects().length > 0) return true;
    // 部分站点用 opacity:0 / 1x1 隐藏真实 input，但外壳仍可见
    return false;
  }

  /** 自定义下拉/日期多为隐藏/readonly input；外壳可见即可交互 */
  private isInteractableControl(element: HTMLElement): boolean {
    if ((element as HTMLInputElement).disabled) return false;
    if (element.getAttribute('aria-disabled') === 'true') return false;

    if (this.isElementVisible(element)) {
      if (!(element instanceof HTMLInputElement) || !element.readOnly) return true;
      return this.isWidgetLikeControl(element);
    }

    const widget = element.closest<HTMLElement>(WIDGET_SELECTOR);
    if (widget && this.isElementVisible(widget)) return true;

    // 标签旁的触发器：父级可见且像选择/日期框
    let parent = element.parentElement;
    for (let i = 0; i < 4 && parent; i++) {
      if (this.isElementVisible(parent) && this.looksLikeSelectOrPicker(parent)) {
        return true;
      }
      parent = parent.parentElement;
    }
    return false;
  }

  private isWidgetLikeControl(element: HTMLElement): boolean {
    if (element.getAttribute('role') === 'combobox') return true;
    if (/listbox|dialog|true/i.test(element.getAttribute('aria-haspopup') || '')) return true;
    if (element.closest(WIDGET_SELECTOR)) return true;

    const hint = `${element.getAttribute('placeholder') || ''} ${element.getAttribute('aria-label') || ''}`;
    if (/YYYY|yyyy|选择|请选择|日期|年月|月日|时间|学历|学位/.test(hint)) return true;

    return this.looksLikeSelectOrPicker(element.parentElement);
  }

  private looksLikeSelectOrPicker(element: HTMLElement | null): boolean {
    if (!element) return false;
    const cls = element.className?.toString?.() || '';
    return /select|picker|dropdown|datepicker|combobox|date-?input/i.test(cls);
  }

  private resolveFillableFromWidget(widget: HTMLElement): HTMLElement | null {
    if (!this.isElementVisible(widget) && widget.getClientRects().length === 0) {
      // 继续：可能是 role=combobox 挂在不可见节点上，试子节点
    }

    const input = widget.querySelector<HTMLInputElement>(
      'input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"]):not([type="file"])'
    );
    if (input) {
      const host =
        input.closest<HTMLElement>(WIDGET_SELECTOR) ||
        (this.isElementVisible(widget) ? widget : null);
      if (host && (this.isElementVisible(host) || this.isElementVisible(input))) {
        return input;
      }
      if (this.isElementVisible(widget)) return input;
    }

    if (widget.getAttribute('role') === 'combobox') {
      return this.isElementVisible(widget) || widget.getClientRects().length > 0 ? widget : null;
    }

    if (
      widget.matches(
        '.ant-select, .el-select, .ud__select, .arco-select, .ant-picker, .el-date-editor, .ud__picker, .arco-picker'
      )
    ) {
      if (!this.isElementVisible(widget)) return null;
      return (
        widget.querySelector<HTMLElement>('[role="combobox"]') ||
        widget.querySelector<HTMLElement>('input:not([type="hidden"])') ||
        widget
      );
    }

    return null;
  }

  private discoverByLabels(): void {
    const candidates = document.querySelectorAll<HTMLElement>(
      'label, legend, [class*="label"], [class*="Label"], [class*="form-item"], [class*="FormItem"], div, span, p, th, td'
    );

    for (const node of candidates) {
      const label = this.getShallowLabelText(node);
      if (!label || label.length > 14) continue;
      if (!DISCOVERY_LABEL_RE.test(label) && !/起止时间|学历|学位/.test(label)) continue;

      const controls = this.findControlsNearLabel(node, label);
      for (const control of controls) {
        this.tryAnalyze(control);
      }
    }
  }

  private getShallowLabelText(node: HTMLElement): string {
    // 含控件的容器：只取自身文本节点 / 不含控件的子节点
    if (node.querySelector(NATIVE_CONTROL_SELECTOR + ', [role="combobox"], ' + WIDGET_SELECTOR)) {
      let text = '';
      for (const child of Array.from(node.childNodes)) {
        if (child.nodeType === Node.TEXT_NODE) {
          text += child.textContent || '';
        } else if (child instanceof HTMLElement) {
          if (
            child.matches(NATIVE_CONTROL_SELECTOR) ||
            child.matches(WIDGET_SELECTOR) ||
            child.querySelector(NATIVE_CONTROL_SELECTOR + ', ' + WIDGET_SELECTOR)
          ) {
            continue;
          }
          const t = (child.textContent || '').replace(/\s+/g, '').replace(/\*/g, '').trim();
          if (t && t.length <= 14) text += t;
        }
      }
      return text.replace(/\s+/g, '').replace(/\*/g, '').trim();
    }
    return (node.textContent || '').replace(/\s+/g, '').replace(/\*/g, '').trim();
  }

  private findControlsNearLabel(labelNode: HTMLElement, labelText: string): HTMLElement[] {
    let container: HTMLElement | null = labelNode.parentElement;
    for (let depth = 0; depth < 7 && container; depth++) {
      const controls = this.collectControlsIn(container);
      const following = controls.filter(control => {
        const pos = labelNode.compareDocumentPosition(control);
        return Boolean(pos & Node.DOCUMENT_POSITION_FOLLOWING);
      });
      const pool = following.length > 0 ? following : controls;

      if (/起止时间/.test(labelText)) {
        const dates = pool.filter(el => this.isDateLikeControl(el));
        if (dates.length >= 2 && pool.length <= 6) {
          return dates
            .slice()
            .sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left)
            .slice(0, 2);
        }
      }

      if (pool.length === 1 && controls.length <= 4) {
        return pool;
      }

      if (pool.length >= 1 && pool.length <= 3 && controls.length <= 5) {
        if (/学历|学位|性别|政治|民族/.test(labelText)) {
          const preferred =
            pool.find(el => el.getAttribute('role') === 'combobox') ||
            pool.find(el => el.closest('.ant-select, .el-select, .ud__select, [class*="select"]')) ||
            pool[0];
          return preferred ? [preferred] : [];
        }
        if (/开始|结束|入学|毕业|就读/.test(labelText)) {
          const dates = pool.filter(el => this.isDateLikeControl(el));
          if (dates[0]) return [dates[0]];
        }
      }

      if (controls.length > 10) break;
      container = container.parentElement;
    }
    return [];
  }

  private collectControlsIn(container: HTMLElement): HTMLElement[] {
    const result: HTMLElement[] = [];
    const pushUnique = (el: HTMLElement) => {
      if (result.some(item => item === el || item.contains(el) || el.contains(item))) return;
      if (!this.isInteractableControl(el) && !this.resolveFillableFromWidget(el)) return;
      const fillable =
        el.matches(WIDGET_SELECTOR) && !(el instanceof HTMLInputElement)
          ? this.resolveFillableFromWidget(el) || el
          : el;
      if (!this.isInteractableControl(fillable)) return;
      if (result.some(item => item === fillable || item.contains(fillable) || fillable.contains(item))) {
        return;
      }
      result.push(fillable);
    };

    container.querySelectorAll<HTMLElement>(NATIVE_CONTROL_SELECTOR).forEach(pushUnique);
    container.querySelectorAll<HTMLElement>(WIDGET_SELECTOR).forEach(widget => {
      const fillable = this.resolveFillableFromWidget(widget);
      if (fillable) pushUnique(fillable);
    });
    return result;
  }

  private isDateLikeControl(element: HTMLElement): boolean {
    if (element instanceof HTMLInputElement) {
      if (element.type === 'date' || element.type === 'month' || element.type === 'datetime-local') {
        return true;
      }
    }
    const hint = [
      element.getAttribute('placeholder') || '',
      element.getAttribute('aria-label') || '',
      element.querySelector?.('[placeholder]')?.getAttribute('placeholder') || '',
      element.querySelector?.('[class*="placeholder"]')?.textContent || '',
      element.className?.toString?.() || '',
    ].join(' ');
    if (/YYYY|yyyy|年月|日期|时间/.test(hint)) return true;
    return Boolean(
      element.closest(
        '.ant-picker, .el-date-editor, .ud__picker, .arco-picker, [class*="datepicker"], [class*="date-picker"], [class*="month-picker"]'
      )
    );
  }

  // 分析单个元素
  private analyzeElement(element: HTMLElement): void {
    const identifiers = FieldMatcher.extractIdentifiers(element);
    const { fieldType, confidence } = FieldMatcher.matchFieldType(
      identifiers.name,
      identifiers.id,
      identifiers.placeholder,
      identifiers.labelText,
      identifiers.type,
      identifiers.autocomplete,
      identifiers.section
    );

    const value =
      element instanceof HTMLInputElement ||
      element instanceof HTMLTextAreaElement ||
      element instanceof HTMLSelectElement
        ? element.value
        : (element.textContent || '').trim();

    if (confidence >= 0.5 && fieldType !== FieldType.UNKNOWN) {
      this.detectedFields.push({
        element,
        fieldType,
        confidence,
        value,
        controlKind: detectControlKind(element),
      });
    } else {
      this.unmatchedFields.push({ element, identifiers });
    }
  }

  // 开始监听DOM变化
  startObserving(callback: (fields: DetectedField[]) => void): void {
    if (this.observer) {
      return;
    }

    this.observer = new MutationObserver(mutations => {
      let shouldRedetect = false;

      for (const mutation of mutations) {
        if (mutation.addedNodes.length > 0) {
          for (const node of Array.from(mutation.addedNodes)) {
            if (node.nodeType === Node.ELEMENT_NODE) {
              const element = node as Element;
              if (
                element.tagName === 'INPUT' ||
                element.tagName === 'TEXTAREA' ||
                element.tagName === 'SELECT' ||
                element.getAttribute?.('role') === 'combobox' ||
                element.querySelector?.(
                  'input, textarea, select, [role="combobox"], .ant-select, .ant-picker, .el-select, .ud__select'
                )
              ) {
                shouldRedetect = true;
                break;
              }
            }
          }
        }

        if (shouldRedetect) break;
      }

      if (shouldRedetect) {
        const fields = this.detectFields();
        callback(fields);
      }
    });

    this.observer.observe(document.body, {
      childList: true,
      subtree: true,
    });

    console.log('Started observing DOM changes');
  }

  // 停止监听
  stopObserving(): void {
    if (this.observer) {
      this.observer.disconnect();
      this.observer = null;
      console.log('Stopped observing DOM changes');
    }
  }

  // 获取已检测的字段
  getDetectedFields(): DetectedField[] {
    return this.detectedFields;
  }

  // 获取未匹配的字段（供 LLM 语义匹配使用）
  getUnmatchedFields(): UnmatchedField[] {
    return this.unmatchedFields;
  }

  // 根据字段类型查找元素
  findFieldsByType(fieldType: FieldType): DetectedField[] {
    return this.detectedFields.filter(field => field.fieldType === fieldType);
  }

  // 查找文件上传控件（含隐藏 input；米哈游常把 input 藏在「上传简历」按钮下）
  findFileInputs(): HTMLInputElement[] {
    const fileInputs = Array.from(
      document.querySelectorAll<HTMLInputElement>('input[type="file"]')
    );

    const scored = fileInputs
      .map(input => {
        const accept = (input.getAttribute('accept') || '').toLowerCase();
        const identifiers = FieldMatcher.extractIdentifiers(input);
        const nearby = (input.closest('div,section,li,form')?.textContent || '')
          .replace(/\s+/g, ' ')
          .slice(0, 200);
        const searchText =
          `${identifiers.name} ${identifiers.id} ${identifiers.placeholder} ${identifiers.labelText} ${nearby} ${accept}`.toLowerCase();

        let score = 0;
        if (/简历|resume|\bcv\b/.test(searchText)) score += 5;
        if (/pdf|doc|docx|wps/.test(accept)) score += 3;
        if (/附件|attach/.test(searchText) && !/其他附件|作品/.test(searchText)) score += 1;
        if (identifiers.section === 'upload') score += 2;
        return { input, score };
      })
      .filter(item => item.score > 0)
      .sort((a, b) => b.score - a.score);

    if (scored.length > 0) return scored.map(item => item.input);

    // 页面上只有 1～2 个 file input 时兜底使用
    return fileInputs.length > 0 && fileInputs.length <= 2 ? fileInputs : [];
  }
}
