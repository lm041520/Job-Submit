import type { DetectedField } from '../shared/types';
import { FieldType } from '../shared/types';
import { FieldMatcher } from '../utils/fieldMatcher';

export interface UnmatchedField {
  element: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
  identifiers: ReturnType<typeof FieldMatcher.extractIdentifiers>;
}

export class FormDetector {
  private observer: MutationObserver | null = null;
  private detectedFields: DetectedField[] = [];
  private unmatchedFields: UnmatchedField[] = [];

  // 检测页面中的所有表单字段
  detectFields(): DetectedField[] {
    this.detectedFields = [];
    this.unmatchedFields = [];

    // 查找所有输入元素
    const inputs = document.querySelectorAll<HTMLInputElement>(
      'input:not([type="hidden"]):not([type="submit"]):not([type="button"])'
    );
    const textareas = document.querySelectorAll<HTMLTextAreaElement>('textarea');
    const selects = document.querySelectorAll<HTMLSelectElement>('select');

    // 处理 input 元素
    inputs.forEach((input) => {
      this.analyzeElement(input);
    });

    // 处理 textarea 元素
    textareas.forEach((textarea) => {
      this.analyzeElement(textarea);
    });

    // 处理 select 元素
    selects.forEach((select) => {
      this.analyzeElement(select);
    });

    console.log(`Detected ${this.detectedFields.length} form fields, ${this.unmatchedFields.length} unmatched`);
    return this.detectedFields;
  }

  // 分析单个元素
  private analyzeElement(
    element: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement
  ): void {
    const isCombobox = element.getAttribute('role') === 'combobox';

    // 跳过不可见或禁用的元素
    if (
      element.offsetParent === null ||
      element.disabled ||
      ('readOnly' in element && element.readOnly && !isCombobox)
    ) {
      return;
    }

    // 提取元素标识符
    const identifiers = FieldMatcher.extractIdentifiers(element);

    // 匹配字段类型（带区块上下文，避免跨模块乱填）
    const { fieldType, confidence } = FieldMatcher.matchFieldType(
      identifiers.name,
      identifiers.id,
      identifiers.placeholder,
      identifiers.labelText,
      identifiers.type,
      identifiers.autocomplete,
      identifiers.section
    );

    if (confidence >= 0.5 && fieldType !== FieldType.UNKNOWN) {
      this.detectedFields.push({
        element,
        fieldType,
        confidence,
        value: element.value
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

    this.observer = new MutationObserver((mutations) => {
      let shouldRedetect = false;

      for (const mutation of mutations) {
        // 检查是否添加了新的表单元素
        if (mutation.addedNodes.length > 0) {
          for (const node of Array.from(mutation.addedNodes)) {
            if (node.nodeType === Node.ELEMENT_NODE) {
              const element = node as Element;
              if (
                element.tagName === 'INPUT' ||
                element.tagName === 'TEXTAREA' ||
                element.tagName === 'SELECT' ||
                element.querySelector('input, textarea, select')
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
      subtree: true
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
    return this.detectedFields.filter((field) => field.fieldType === fieldType);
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
        const nearby = (
          input.closest('div,section,li,form')?.textContent || ''
        )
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
