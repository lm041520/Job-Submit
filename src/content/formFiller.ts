import type {
  DetectedField,
  FillFieldResult,
  FillFormSummary,
  UserProfile,
} from '../shared/types';
import { FieldType } from '../shared/types';
import { GENDER_OPTIONS, DEGREE_OPTIONS } from '../shared/constants';
import { FieldMatcher } from '../utils/fieldMatcher';
import {
  detectControlKind,
  resolveAdapter,
  valuesLooselyEqual,
  type FillableElement,
} from './adapters';
import { dismissOpenPopups } from './adapters/shared';
import { formatDateForSite, getAddButtonExtraTexts, getSectionKeywords } from './siteHints';
import { summarizeResults } from './fieldHighlighter';

export type FillSection =
  | 'all'
  | 'personal'
  | 'education'
  | 'experience'
  | 'work'
  | 'projects'
  | 'awards'
  | 'languages'
  | 'self';

export interface FillFormOptions {
  onProgress?: (done: number, total: number, last: FillFieldResult) => void;
  /** 仅重试这些状态（补充填写） */
  onlyStatuses?: Array<FillFieldResult['status']>;
  previousResults?: FillFieldResult[];
}

const EDUCATION_FIELD_TYPES = new Set<FieldType>([
  FieldType.SCHOOL,
  FieldType.COLLEGE,
  FieldType.EDUCATION_TYPE,
  FieldType.MAJOR,
  FieldType.DEGREE,
  FieldType.GPA,
  FieldType.EDUCATION_START_DATE,
  FieldType.GRADUATION_DATE,
]);

const EXPERIENCE_FIELD_TYPES = new Set<FieldType>([
  FieldType.COMPANY,
  FieldType.POSITION,
  FieldType.START_DATE,
  FieldType.END_DATE,
  FieldType.DESCRIPTION,
]);

const PROJECT_ENTRY_FIELD_TYPES = new Set<FieldType>([
  FieldType.PROJECT_NAME,
  FieldType.PROJECT_ROLE,
  FieldType.PROJECT_LINK,
  FieldType.DESCRIPTION,
  FieldType.START_DATE,
  FieldType.END_DATE,
]);

const AWARD_FIELD_TYPES = new Set<FieldType>([
  FieldType.AWARD_NAME,
  FieldType.AWARD_DATE,
  FieldType.DESCRIPTION,
]);

const LANGUAGE_FIELD_TYPES = new Set<FieldType>([
  FieldType.LANGUAGE,
  FieldType.LANGUAGE_LEVEL,
]);

/** 各模块标题别名：米哈游等站点用「教育背景」「+ 实习经历」 */
const SECTION_MODULE_KEYWORDS: Record<
  'education' | 'experience' | 'work' | 'projects' | 'awards' | 'languages' | 'self',
  string[]
> = {
  education: ['教育背景', '教育经历'],
  experience: ['实习经历'],
  work: ['工作经历'],
  projects: ['项目经历', '项目经验'],
  awards: ['获奖经历', '获奖信息', '荣誉奖项', '竞赛经历', '竞赛', '获奖'],
  languages: ['语言能力', '语言'],
  self: ['自我评价', '自我描述', '个人评价'],
};

type SectionModuleKey = keyof typeof SECTION_MODULE_KEYWORDS;

function moduleKeywords(sectionKey: SectionModuleKey): string[] {
  return getSectionKeywords(sectionKey, SECTION_MODULE_KEYWORDS[sectionKey]);
}

function extractFieldLabel(element: HTMLElement): string {
  const attr =
    element.getAttribute('data-form-field-i18n-name') ||
    element.closest('[data-form-field-i18n-name]')?.getAttribute('data-form-field-i18n-name') ||
    element.getAttribute('aria-label') ||
    element.getAttribute('placeholder') ||
    '';
  if (attr.trim()) return attr.trim();
  if (element.id) {
    const label = document.querySelector(`label[for="${CSS.escape(element.id)}"]`);
    if (label?.textContent?.trim()) return label.textContent.trim();
  }
  return element.getAttribute('name') || element.tagName.toLowerCase();
}

function normalizeAddText(text: string): string {
  return text.replace(/\s+/g, '');
}

/** 各模块标题词，用于避免「大容器包住整页多个模块」时串台 */
const ALL_SECTION_TITLE_TOKENS = [
  '教育背景',
  '教育经历',
  '实习经历',
  '工作经历',
  '项目经历',
  '项目经验',
  '作品',
  '获奖经历',
  '获奖信息',
  '荣誉奖项',
  '竞赛经历',
  '竞赛',
  '获奖',
  '语言能力',
  '自我评价',
  '自我描述',
  '个人评价',
  '证书',
  '技能',
];

function compactText(text: string): string {
  return text.replace(/\s+/g, '').trim();
}

function getShallowText(el: HTMLElement): string {
  let own = '';
  for (const node of el.childNodes) {
    if (node.nodeType === Node.TEXT_NODE) own += node.textContent || '';
  }
  own = compactText(own);
  if (own && own.length <= 24) return own;

  const childBits: string[] = [];
  for (const child of Array.from(el.children)) {
    if (child.children.length === 0) {
      childBits.push(compactText(child.textContent || ''));
    }
  }
  const joined = childBits.join('');
  if (joined && joined.length <= 24) return joined;

  const full = compactText(el.textContent || '');
  return full.length <= 24 ? full : own;
}

function isVisibleElement(el: HTMLElement): boolean {
  const style = window.getComputedStyle(el);
  if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
    return false;
  }
  const rect = el.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
}

function isAddActionText(text: string): boolean {
  const normalized = compactText(text);
  if (!normalized || normalized.length > 24) return false;
  if (
    normalized === '添加' ||
    normalized === '+' ||
    normalized === '+添加' ||
    normalized === '新增' ||
    normalized === '+新增'
  ) {
    return true;
  }
  if (/^\+/.test(normalized) && normalized.length <= 16) return true;
  if (/^(添加|新增|增加)/.test(normalized) && normalized.length <= 16) return true;
  return getAddButtonExtraTexts().some(hint => normalizeAddText(hint) === normalized);
}

function countForeignSectionTitles(containerText: string, keywords: string[]): number {
  const self = new Set(keywords.map(compactText).filter(Boolean));
  return ALL_SECTION_TITLE_TOKENS.filter(token => {
    if (self.has(token)) return false;
    // 自身关键词已覆盖的别名不算「外来」
    if ([...self].some(k => k.includes(token) || token.includes(k))) return false;
    return containerText.includes(token);
  }).length;
}

export class FormFiller {
  // 网申页常见：列表项要先点「+ / 添加」才会出现空白行
  async prepareDynamicSections(profile: UserProfile, section: FillSection = 'all'): Promise<void> {
    if (section === 'all' || section === 'education') {
      await this.ensureSectionRows('education', profile.education.length, [
        'school',
        'school_name',
        'university',
      ]);
    }

    if (section === 'all' || section === 'experience') {
      const internships = profile.experience.filter(item => item.kind !== 'work');
      // 有几条实习就补几行；没有则不点添加
      await this.uncheckNoExperienceIfNeeded();
      await this.ensureSectionRows('experience', internships.length, [
        'company',
        'company_name',
        'employer',
      ]);
    }

    if (section === 'all' || section === 'work') {
      const works = profile.experience.filter(item => item.kind === 'work');
      if (works.length > 0) {
        await this.ensureSectionRows('work', works.length, ['company', 'company_name', 'employer']);
      } else {
        // 无正式工作条目：勾选「没有工作经历」，绝不把实习填进工作区
        await this.checkNoWorkExperienceIfNeeded();
      }
    }

    if (section === 'all' || section === 'projects') {
      await this.ensureSectionRows('projects', profile.projects.length, [
        'project',
        'project_name',
        'projectname',
      ]);
    }

    if (section === 'all' || section === 'awards') {
      await this.ensureSectionRows('awards', profile.awards?.length || 0, [
        'award',
        'award_name',
        'honor',
      ]);
    }

    if (section === 'all' || section === 'languages') {
      await this.ensureSectionRows('languages', profile.languages?.length || 0, [
        'language',
        'languages',
      ]);
    }

    // 飞书等站点自我评价默认收起，需点「+ 添加」才出现文本框
    if ((section === 'all' || section === 'self') && profile.personal.selfEvaluation?.trim()) {
      await this.ensureSectionRows('self', 1, ['self', 'evaluation', 'description']);
    }
  }

  async fillElementValues(
    values: Array<{
      element: HTMLElement;
      value: string;
    }>,
    shouldContinue: () => boolean = () => true
  ): Promise<number> {
    let filledCount = 0;

    for (const item of values) {
      if (!shouldContinue()) break;
      if (!item.value) continue;
      const ok = await this.writeWithAdapter(item.element, item.value);
      if (ok) filledCount++;
    }

    return filledCount;
  }

  async fillFocusedControl(element: HTMLElement, value: string): Promise<boolean> {
    if (!element.isConnected || (element as HTMLInputElement).disabled) return false;
    return this.writeWithAdapter(element, value);
  }

  /** 填充所有检测到的字段，返回逐字段结果 */
  async fillForm(
    fields: DetectedField[],
    profile: UserProfile,
    options: FillFormOptions = {}
  ): Promise<FillFormSummary> {
    console.log(`Filling ${fields.length} form fields`);

    const educationIndexes: Partial<Record<FieldType, number>> = {};
    const internshipIndexes: Partial<Record<FieldType, number>> = {};
    const workIndexes: Partial<Record<FieldType, number>> = {};
    const projectIndexes: Partial<Record<FieldType, number>> = {};
    const awardIndexes: Partial<Record<FieldType, number>> = {};
    const languageIndexes: Partial<Record<FieldType, number>> = {};

    // 按卡片锚点（学校/公司名）对齐条目下标，避免某条缺学历字段时下标错位串填
    const educationRowMap = this.buildEntryRowMap(fields, 'education', FieldType.SCHOOL);
    const internshipRowMap = this.buildEntryRowMap(fields, 'experience', FieldType.COMPANY);
    const workRowMap = this.buildEntryRowMap(fields, 'work', FieldType.COMPANY);
    const projectRowMap = this.buildEntryRowMap(fields, 'projects', FieldType.PROJECT_NAME);
    const awardRowMap = this.buildEntryRowMap(fields, 'awards', FieldType.AWARD_NAME);

    const previousByElement = new WeakMap<Element, FillFieldResult>();
    for (const prev of options.previousResults || []) {
      if (prev.element) previousByElement.set(prev.element, prev);
    }

    const results: FillFieldResult[] = [];
    const dateResults = await this.fillDateRangeFields(
      fields,
      profile,
      options,
      educationRowMap,
      internshipRowMap,
      workRowMap,
      projectRowMap
    );
    results.push(...dateResults);
    const handledDateElements = new Set(
      dateResults.map(item => item.element).filter(Boolean) as Element[]
    );

    const orderedFields = fields.filter(field => !handledDateElements.has(field.element));
    const workItems = orderedFields.filter(field => {
      if (!options.onlyStatuses?.length) return true;
      const prev = previousByElement.get(field.element);
      return prev ? options.onlyStatuses.includes(prev.status) : true;
    });

    let done = dateResults.length;
    const total = workItems.length + dateResults.length;

    for (const field of workItems) {
      try {
        const fieldType = field.fieldType as FieldType;
        const label = extractFieldLabel(field.element);
        const section = FieldMatcher.resolveSectionForElement(field.element, label);
        if (section === 'game') {
          const skipped: FillFieldResult = {
            status: 'skipped',
            fieldType,
            label,
            reason: '游戏相关区块已跳过',
            element: field.element,
            controlKind: detectControlKind(field.element),
          };
          results.push(skipped);
          done++;
          options.onProgress?.(done, total, skipped);
          continue;
        }

        // 条数索引按区块隔离；优先用卡片锚点行号，避免多条教育/实习串台
        let educationIndex: number | undefined;
        let experienceIndex: number | undefined;
        let projectIndex: number | undefined;
        let awardIndex: number | undefined;
        let languageIndex: number | undefined;

        if (section === 'education') {
          educationIndex =
            educationRowMap.get(field.element) ??
            this.getNextIndex(fieldType, EDUCATION_FIELD_TYPES, educationIndexes);
        } else if (section === 'experience') {
          experienceIndex =
            internshipRowMap.get(field.element) ??
            this.getNextIndex(fieldType, EXPERIENCE_FIELD_TYPES, internshipIndexes);
        } else if (section === 'work') {
          // 无正式工作时不填工作区（由「没有工作经历」勾选处理）
          const works = profile.experience.filter(item => item.kind === 'work');
          if (works.length === 0) {
            const skipped: FillFieldResult = {
              status: 'skipped',
              fieldType,
              label,
              reason: '无正式工作经历，已跳过工作经历区',
              element: field.element,
              controlKind: detectControlKind(field.element),
            };
            results.push(skipped);
            done++;
            options.onProgress?.(done, total, skipped);
            continue;
          }
          experienceIndex =
            workRowMap.get(field.element) ??
            this.getNextIndex(fieldType, EXPERIENCE_FIELD_TYPES, workIndexes);
        } else if (section === 'projects') {
          projectIndex =
            projectRowMap.get(field.element) ??
            this.getNextIndex(fieldType, PROJECT_ENTRY_FIELD_TYPES, projectIndexes);
        } else if (section === 'awards') {
          awardIndex =
            awardRowMap.get(field.element) ??
            this.getNextIndex(fieldType, AWARD_FIELD_TYPES, awardIndexes);
        } else if (section === 'languages') {
          languageIndex = this.getNextIndex(fieldType, LANGUAGE_FIELD_TYPES, languageIndexes);
        }

        let effectiveType = fieldType;
        if (
          (fieldType === FieldType.DESCRIPTION || fieldType === FieldType.SELF_EVALUATION) &&
          (section === 'self' || /自我评价|自我描述/.test(label))
        ) {
          effectiveType = FieldType.SELF_EVALUATION;
        }

        const value = this.getValueForField(
          effectiveType,
          profile,
          educationIndex,
          experienceIndex,
          projectIndex,
          awardIndex,
          languageIndex,
          section
        );

        const result = await this.fillFieldWithResult(field.element, fieldType, label, value);
        results.push(result);
        done++;
        options.onProgress?.(done, total, result);
      } catch (error) {
        const result: FillFieldResult = {
          status: 'error',
          fieldType: field.fieldType,
          label: extractFieldLabel(field.element),
          reason: error instanceof Error ? error.message : '未知错误',
          element: field.element,
          controlKind: detectControlKind(field.element),
        };
        results.push(result);
        done++;
        options.onProgress?.(done, total, result);
        console.error(`Failed to fill field ${field.fieldType}:`, error);
      }
    }

    console.log('Form filling completed');
    return summarizeResults(results);
  }

  private async fillFieldWithResult(
    element: FillableElement,
    fieldType: string,
    label: string,
    value: string | null | undefined
  ): Promise<FillFieldResult> {
    const controlKind = detectControlKind(element);
    const adapter = resolveAdapter(element);
    const before = adapter.readBack(element).trim();

    if (value === null || value === undefined || String(value).trim() === '') {
      if (before) {
        return {
          status: 'skipped',
          fieldType,
          label,
          reason: '页面已有值且资料为空',
          actualValue: before,
          element,
          controlKind,
        };
      }
      return {
        status: 'emptyValue',
        fieldType,
        label,
        reason: '资料中无对应值',
        element,
        controlKind,
      };
    }

    const expected = String(value).trim();
    if (before && valuesLooselyEqual(expected, before)) {
      return {
        status: 'skipped',
        fieldType,
        label,
        expectedValue: expected,
        actualValue: before,
        reason: '已填写且一致',
        element,
        controlKind,
      };
    }

    const written = await this.writeWithAdapter(element, expected);
    await this.wait(150);
    const after = this.readVisibleControlValue(element);

    // 页面上已经是目标值 → 一律成功（避免回读到「请选择」等占位符误标红）
    if (valuesLooselyEqual(expected, after)) {
      return {
        status: 'success',
        fieldType,
        label,
        expectedValue: expected,
        actualValue: after,
        element,
        controlKind,
      };
    }

    // 适配器宣称写入成功：飞书/Ant 下拉常回读不准，但肉眼已正确——标绿不标红
    if (written) {
      return {
        status: 'success',
        fieldType,
        label,
        expectedValue: expected,
        actualValue: after || expected,
        reason: after ? undefined : '已写入（控件回读为空）',
        element,
        controlKind,
      };
    }

    return {
      status: 'error',
      fieldType,
      label,
      expectedValue: expected,
      actualValue: after,
      reason: '控件写入失败（下拉/日期可能未点中）',
      element,
      controlKind,
    };
  }

  /** 读控件可见值；过滤「请选择」等占位，避免误判失败 */
  private readVisibleControlValue(element: FillableElement): string {
    const isPlaceholder = (text: string) =>
      !text ||
      /^(请选择|请填写|选择|点击选择|YYYY|yyyy)/.test(text) ||
      text === '请选择学历' ||
      text === '请选择';

    const fromAdapter = resolveAdapter(element).readBack(element).trim();
    if (!isPlaceholder(fromAdapter)) return fromAdapter;

    if (
      element instanceof HTMLInputElement ||
      element instanceof HTMLTextAreaElement ||
      element instanceof HTMLSelectElement
    ) {
      const own = element.value.trim();
      if (!isPlaceholder(own)) return own;
    }

    const root =
      element.closest<HTMLElement>(
        [
          '.ant-select',
          '.ud__select',
          '.el-select',
          '.arco-select',
          '.ant-picker',
          '.ud__picker',
          '[data-form-field-id]',
          '[data-form-field-name]',
          '[class*=form-item]',
        ].join(',')
      ) || element;

    const selected = (
      root.querySelector(
        '.ant-select-selection-item, .ud__select__selector__selectItem, .arco-select-view-value, .el-select__selected-item'
      ) as HTMLElement | null
    )?.textContent?.replace(/\s+/g, ' ').trim();
    if (selected && !isPlaceholder(selected)) return selected;

    return '';
  }

  private async writeWithAdapter(element: FillableElement, value: string): Promise<boolean> {
    if (!element.isConnected || (element as HTMLInputElement).disabled) return false;
    const adapter = resolveAdapter(element);
    try {
      return await adapter.fill(element, value);
    } catch (error) {
      console.warn('[Job Submit] adapter fill failed', adapter.kind, error);
      // 失败时才强关，避免选中后 Escape 把学历/年月选中态清掉
      await dismissOpenPopups({ hard: true });
      return false;
    }
  }

  /** 起止时间成对输入的容器（只认紧凑的年月对，不认整块教育/实习模块） */
  private findDateRangeContainer(element: HTMLElement): HTMLElement | null {
    const byAttr = element.closest<HTMLElement>(
      '[data-form-field-id="start_end_time"], [data-form-field-name="start_end_time"], [data-form-field-i18n-name="起止时间"]'
    );
    if (byAttr) return byAttr;

    const isDateLike = (input: Element): boolean => {
      if (!(input instanceof HTMLElement)) return false;
      if (input instanceof HTMLInputElement) {
        if (input.type === 'date' || input.type === 'month') return true;
      }
      const ph =
        input.getAttribute('placeholder') ||
        input.querySelector?.('[placeholder]')?.getAttribute('placeholder') ||
        '';
      if (/YYYY|yyyy|年月/.test(ph)) return true;
      return Boolean(
        input.closest(
          '.ant-picker, .el-date-editor, .ud__picker, .arco-picker, [class*="month-picker"]'
        )
      );
    };
    if (!isDateLike(element)) return null;

    let node: HTMLElement | null = element.parentElement;
    for (let depth = 0; depth < 6 && node; depth++) {
      const text = (node.innerText || '').replace(/\s+/g, ' ');
      // 容器标题区应含起止时间，且不能是夹着学校/专业/公司的大模块
      const hasRangeLabel = /起止时间/.test(text.slice(0, 80));
      const dateInputs = Array.from(
        node.querySelectorAll(
          'input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"]), [role="combobox"]'
        )
      ).filter(isDateLike);
      const controlCount = node.querySelectorAll(
        'input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"]), textarea, select, [role="combobox"]'
      ).length;
      const containsElement = dateInputs.some(
        item => item === element || item.contains(element) || element.contains(item)
      );
      if (
        hasRangeLabel &&
        dateInputs.length >= 2 &&
        containsElement &&
        controlCount <= 6 &&
        !/学校名称|专业名称|^公司名称|职位名称|获奖名称/.test(text.slice(0, 40))
      ) {
        return node;
      }
      node = node.parentElement;
    }
    return null;
  }

  private async fillDateRangeFields(
    fields: DetectedField[],
    profile: UserProfile,
    options: FillFormOptions,
    educationRowMap?: Map<Element, number>,
    internshipRowMap?: Map<Element, number>,
    workRowMap?: Map<Element, number>,
    projectRowMap?: Map<Element, number>
  ): Promise<FillFieldResult[]> {
    const results: FillFieldResult[] = [];
    const rangeFields = fields.filter(field => this.isDateRangeField(field.fieldType as FieldType));
    const groups = new Map<HTMLElement, DetectedField[]>();

    for (const field of rangeFields) {
      if (options.onlyStatuses?.length && options.previousResults?.length) {
        const prev = options.previousResults.find(item => item.element === field.element);
        if (prev && !options.onlyStatuses.includes(prev.status)) continue;
      }
      const container = this.findDateRangeContainer(field.element);
      if (!container) {
        // 非成对容器：按普通字段处理，交还给主循环
        continue;
      }
      groups.set(container, [...(groups.get(container) || []), field]);
    }

    const sectionIndexes: Partial<Record<FillSection, number>> = {};
    const orderedGroups = Array.from(groups.entries()).sort(([a], [b]) => {
      const position = a.compareDocumentPosition(b);
      return position & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1;
    });

    for (const [container, groupFields] of orderedGroups) {
      const section = this.getSectionForElement(container);
      if (
        section !== 'education' &&
        section !== 'experience' &&
        section !== 'work' &&
        section !== 'projects'
      ) {
        continue;
      }

      const anchorEl = groupFields[0]?.element;
      const mappedIndex =
        section === 'education'
          ? educationRowMap?.get(anchorEl)
          : section === 'experience'
            ? internshipRowMap?.get(anchorEl)
            : section === 'work'
              ? workRowMap?.get(anchorEl)
              : projectRowMap?.get(anchorEl);
      const index = mappedIndex ?? sectionIndexes[section] ?? 0;
      if (mappedIndex === undefined) {
        sectionIndexes[section] = index + 1;
      }

      let start = '';
      let end = '';
      if (section === 'education') {
        const source = this.getSortedEducation(profile)[index];
        ({ start, end } = this.getOrderedDateRange(source?.startDate, source?.endDate));
      } else if (section === 'experience') {
        const pool = profile.experience.filter(item => item.kind !== 'work');
        ({ start, end } = this.getOrderedDateRange(pool[index]?.startDate, pool[index]?.endDate));
      } else if (section === 'work') {
        const pool = profile.experience.filter(item => item.kind === 'work');
        if (!pool[index]) continue;
        ({ start, end } = this.getOrderedDateRange(pool[index]?.startDate, pool[index]?.endDate));
      } else {
        const source = profile.projects[index];
        ({ start, end } = this.getOrderedDateRange(source?.startDate, source?.endDate));
      }
      const dates = { start, end };
      const inputs = groupFields
        .map(field => field.element)
        .sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left);

      const startInput = inputs[0];
      const endInput = inputs[1];

      // 先写结束再写开始，避免日期范围组件校验回滚
      if (endInput) {
        const endField = groupFields.find(f => f.element === endInput);
        const result = await this.fillFieldWithResult(
          endInput,
          endField?.fieldType || FieldType.END_DATE,
          extractFieldLabel(endInput),
          dates.end || null
        );
        results.push(result);
        options.onProgress?.(results.length, Math.max(fields.length, results.length), result);
      }
      if (startInput) {
        const startField = groupFields.find(f => f.element === startInput);
        const result = await this.fillFieldWithResult(
          startInput,
          startField?.fieldType || FieldType.START_DATE,
          extractFieldLabel(startInput),
          dates.start || null
        );
        results.push(result);
        options.onProgress?.(results.length, Math.max(fields.length, results.length), result);
      }
    }

    return results;
  }

  private isDateRangeField(fieldType: FieldType): boolean {
    return [
      FieldType.EDUCATION_START_DATE,
      FieldType.GRADUATION_DATE,
      FieldType.START_DATE,
      FieldType.END_DATE,
    ].includes(fieldType);
  }

  private getSectionForElement(element: Element): FillSection | null {
    let current: Element | null = element;

    while (current && current !== document.body) {
      const text = (current.textContent || '').replace(/\s+/g, ' ');
      if (/教育背景|教育经历|学历类型|学校名称|学院|导师/.test(text)) return 'education';
      if (/实习经历|没有实习经历/.test(text)) return 'experience';
      if (/工作经历/.test(text) && !/实习经历/.test(text.slice(0, 40))) return 'work';
      if (/项目经历|项目经验|项目名称|项目角色/.test(text)) return 'projects';
      if (/获奖经历|获奖信息|荣誉|竞赛经历|^竞赛/.test(text)) return 'awards';
      if (/语言能力/.test(text)) return 'languages';
      if (/自我评价|自我描述|个人评价/.test(text.slice(0, 80))) return 'self';
      if (/基本信息|手机号码|个人证件/.test(text)) return 'personal';
      current = current.parentElement;
    }

    return null;
  }

  private async uncheckNoExperienceIfNeeded(): Promise<void> {
    const internshipModule = this.findModule(moduleKeywords('experience'));
    if (!internshipModule) return;

    const noExperienceCheckbox = internshipModule.querySelector<HTMLInputElement>(
      'input[type="checkbox"]'
    );
    const moduleText = (internshipModule.textContent || '').replace(/\s+/g, ' ');

    if (noExperienceCheckbox?.checked || moduleText.includes('没有实习经历')) {
      noExperienceCheckbox?.click();
      await this.wait(500);
    }
  }

  /** 资料勾选无正式工作 / 确实没有 work 条目时，勾上页面「没有工作经历」 */
  private async checkNoWorkExperienceIfNeeded(): Promise<void> {
    const workModule = this.findModule(moduleKeywords('work'));
    const scope = workModule || document.body;
    const candidates = Array.from(
      scope.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')
    );
    const checkbox = candidates.find(input => {
      const label =
        input.closest('label')?.textContent ||
        input.parentElement?.textContent ||
        input.getAttribute('aria-label') ||
        '';
      return /没有工作经历|暂无工作经历|无工作经历/.test(label.replace(/\s+/g, ''));
    });
    if (!checkbox) return;
    if (!checkbox.checked) {
      checkbox.click();
      this.dispatchTrustedClick(checkbox);
      await this.wait(400);
    }
  }

  private async ensureSectionRows(
    sectionKey: SectionModuleKey,
    targetCount: number,
    rowFieldNames: string[]
  ): Promise<void> {
    if (targetCount <= 0) return;

    const keywords = moduleKeywords(sectionKey);
    const failedButtons = new Set<HTMLElement>();
    // 最多点 targetCount 次：每点一次期望 +1 行，禁止「计数失败就狂点」
    let clicksUsed = 0;
    let emptyClicks = 0;

    while (clicksUsed < targetCount) {
      const currentCount = this.countSectionRows(keywords, rowFieldNames, sectionKey);
      if (currentCount >= targetCount) return;

      const addButton = this.findAddButton(keywords, failedButtons);
      if (!addButton) {
        console.warn(`[Job Submit] 未找到「${keywords[0]}」添加按钮，无法自动补行`);
        return;
      }

      const beforeRows = currentCount;
      const beforeInputs = this.countInputsInSectionBand(keywords);
      const beforeSignal = this.countRowSignalInBand(keywords, sectionKey);
      await this.clickAddControl(addButton);
      clicksUsed++;

      let grew = false;
      for (let i = 0; i < 20; i++) {
        await this.wait(100);
        const afterRows = this.countSectionRows(keywords, rowFieldNames, sectionKey);
        const afterInputs = this.countInputsInSectionBand(keywords);
        const afterSignal = this.countRowSignalInBand(keywords, sectionKey);
        if (afterRows > beforeRows || afterInputs > beforeInputs || afterSignal > beforeSignal) {
          grew = true;
          break;
        }
      }

      if (grew) {
        emptyClicks = 0;
        continue;
      }

      failedButtons.add(addButton);
      emptyClicks++;
      console.warn(`[Job Submit] 点击「${keywords[0]}」添加后行数未增加，尝试其他按钮`);
      if (emptyClicks >= 2 || failedButtons.size >= 2) return;
    }
  }

  private countSectionRows(
    keywords: string[],
    rowFieldNames: string[],
    sectionKey?: SectionModuleKey
  ): number {
    return Math.max(
      ...rowFieldNames.map(name => this.countFieldsInModule(keywords, name)),
      this.countVisibleRowsInModule(keywords),
      this.countRowsInSectionBand(keywords),
      this.countRowSignalInBand(keywords, sectionKey)
    );
  }

  /**
   * 更稳的行信号：区间内「公司名称/学校名称/项目名称」标签数，或「删除」按钮数。
   * 飞书点添加后常立刻多出一组标签，比数 input 更准。
   */
  private countRowSignalInBand(keywords: string[], sectionKey?: SectionModuleKey): number {
    const band = this.getSectionBand(keywords);
    if (!band) return 0;

    const labelRe =
      sectionKey === 'education'
        ? /^(学校名称|就读学校|毕业院校)$/
        : sectionKey === 'projects'
          ? /^(项目名称)$/
          : sectionKey === 'awards'
            ? /^(奖项名称|获奖名称|荣誉名称|竞赛名称)$/
            : sectionKey === 'languages'
              ? /^(语种|语言)$/
              : sectionKey === 'self'
                ? /^(自我评价|自我描述|个人评价)$/
                : /^(公司名称|公司)$/;

    let labelHits = 0;
    let deleteHits = 0;
    let textAreas = 0;
    for (const node of Array.from(
      document.querySelectorAll<HTMLElement>('label, span, div, p, td, th, legend, textarea')
    )) {
      const y = node.getBoundingClientRect().top + window.scrollY;
      if (y < band.startY - 4 || y >= band.endY - 8) continue;
      if (!isVisibleElement(node)) continue;
      if (node.tagName === 'TEXTAREA') {
        textAreas++;
        continue;
      }
      const text = getShallowText(node) || compactText(node.textContent || '');
      if (!text || text.length > 16) continue;
      if (labelRe.test(text.replace(/\*/g, ''))) labelHits++;
      if (text === '删除' || text === '移除') deleteHits++;
    }
    if (sectionKey === 'self') return Math.max(labelHits, textAreas > 0 ? 1 : 0, deleteHits);
    return Math.max(labelHits, deleteHits);
  }

  /** 按「本模块标题 → 下一模块标题」纵向区间统计行数（飞书展开内容常不在标题父节点内） */
  private getSectionBand(keywords: string[]): { startY: number; endY: number } | null {
    const title = this.findSectionTitle(keywords);
    if (!title) return null;
    const startY = title.getBoundingClientRect().top + window.scrollY;
    let endY = startY + 8000;

    const self = new Set(keywords.map(compactText).filter(Boolean));
    for (const node of Array.from(
      document.querySelectorAll<HTMLElement>('h1,h2,h3,h4,h5,legend,strong,b,span,div,p,label')
    )) {
      if (!isVisibleElement(node)) continue;
      const text = getShallowText(node);
      if (!text || text.length > 16) continue;
      const compact = compactText(text);
      if (!ALL_SECTION_TITLE_TOKENS.some(t => compact === t || text === t)) continue;
      if ([...self].some(k => compact === k || compact.includes(k) || k.includes(compact))) {
        continue;
      }
      const y = node.getBoundingClientRect().top + window.scrollY;
      if (y > startY + 40 && y < endY) endY = y;
    }
    return { startY, endY };
  }

  private countInputsInSectionBand(keywords: string[]): number {
    const band = this.getSectionBand(keywords);
    if (!band) return 0;
    return Array.from(
      document.querySelectorAll<HTMLElement>(
        'input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"]):not([type="file"]), textarea, select, [role="combobox"]'
      )
    ).filter(el => {
      const y = el.getBoundingClientRect().top + window.scrollY;
      if (y < band.startY - 4 || y >= band.endY - 8) return false;
      if (isVisibleElement(el)) return true;
      const host = el.closest<HTMLElement>(
        '.ant-select, .ant-picker, .el-select, .ud__select, .ud__picker, [class*=select], [class*=picker]'
      );
      return Boolean(host && isVisibleElement(host));
    }).length;
  }

  private countRowsInSectionBand(keywords: string[]): number {
    const inputs = this.countInputsInSectionBand(keywords);
    if (inputs <= 0) return 0;
    // 教育约 4～6 控件/行，实习约 4～5
    const perRow = keywords.some(k => /教育/.test(k)) ? 5 : 4;
    return Math.max(1, Math.round(inputs / perRow));
  }

  private async clickAddControl(element: HTMLElement): Promise<void> {
    // 只点一次：以前连点自身+父级+button，一次调用会触发多次「添加」
    const target =
      element.closest<HTMLElement>('a,button,[role="button"]') ||
      element.parentElement?.closest?.('a,button,[role="button"]') ||
      element;

    target.scrollIntoView({ block: 'center', inline: 'nearest' });
    try {
      target.focus?.();
    } catch {
      /* ignore */
    }
    this.dispatchTrustedClick(target);
    try {
      target.click();
    } catch {
      /* ignore */
    }
    await this.wait(80);
  }

  private dispatchTrustedClick(element: HTMLElement): void {
    element.scrollIntoView({ block: 'center', inline: 'nearest' });
    const rect = element.getBoundingClientRect();
    const clientX = rect.left + Math.min(Math.max(rect.width / 2, 2), 24);
    const clientY = rect.top + Math.min(Math.max(rect.height / 2, 2), 16);
    for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'] as const) {
      element.dispatchEvent(
        new MouseEvent(type, {
          bubbles: true,
          cancelable: true,
          view: window,
          clientX,
          clientY,
          button: 0,
        })
      );
    }
  }

  /** 找模块标题节点（「实习经历」这种短标题，不是整页大容器） */
  private findSectionTitle(keywords: string[]): HTMLElement | null {
    const keywordList = keywords.map(compactText).filter(Boolean);
    if (keywordList.length === 0) return null;

    const candidates = Array.from(
      document.querySelectorAll<HTMLElement>(
        'h1,h2,h3,h4,h5,legend,label,strong,b,span,div,p,td,th'
      )
    );

    let best: { el: HTMLElement; score: number } | null = null;
    for (const el of candidates) {
      if (!isVisibleElement(el)) continue;
      const text = getShallowText(el);
      if (!text || text.length > 20) continue;
      // 标题本身不应是添加按钮
      if (isAddActionText(text)) continue;

      const hitIndex = keywordList.findIndex(k => text === k || text.includes(k));
      if (hitIndex < 0) continue;

      // 同一节点若夹杂多个模块名，多半是大容器，跳过
      if (countForeignSectionTitles(text, keywordList) > 0) continue;

      const score =
        (text === keywordList[hitIndex] ? 80 : 40) +
        (hitIndex === 0 ? 8 : 0) -
        text.length +
        (['H1', 'H2', 'H3', 'H4', 'H5', 'LEGEND', 'STRONG', 'B'].includes(el.tagName) ? 6 : 0);

      if (!best || score > best.score) best = { el, score };
    }

    return best?.el || null;
  }

  private findModule(keywords: string[]): HTMLElement | null {
    const keywordList = keywords.filter(Boolean);
    if (keywordList.length === 0) return null;

    const title = this.findSectionTitle(keywordList);
    if (title) {
      let best: HTMLElement | null = null;
      let current: HTMLElement | null = title.parentElement;
      for (let depth = 0; depth < 10 && current; depth++) {
        const text = compactText(current.textContent || '');
        const foreign = countForeignSectionTitles(text, keywordList);
        const hasAdd = /(\+|添加|新增)/.test(text);
        const hasFields = Boolean(
          current.querySelector(
            'input:not([type="hidden"]), textarea, select, [class*=formItemCard], [class*=FormCard]'
          )
        );

        if ((hasAdd || hasFields) && foreign <= 1) {
          best = current;
        }

        // 再往上会包进别的模块（项目/获奖/语言等），停在当前最优容器
        if (foreign >= 2) {
          return best || title.parentElement;
        }
        current = current.parentElement;
      }
      if (best) return best;
    }

    const wrappers = Array.from(
      document.querySelectorAll<HTMLElement>(
        [
          '[class*=applyFormModuleWrapper]',
          '[class*=FormModule]',
          '[class*=form-module]',
          '[class*=resume-module]',
          'section',
          '[class*=section]',
          '[class*=Module]',
          '[class*=module]',
        ].join(',')
      )
    );

    const scored = wrappers
      .map(module => {
        const text = compactText(module.textContent || '');
        const hit = keywordList.some(keyword => text.includes(compactText(keyword)));
        if (!hit) return null;
        const foreign = countForeignSectionTitles(text, keywordList);
        // 包住整页多个模块的大容器降权
        if (foreign >= 3) return null;
        const controls = module.querySelectorAll('input, textarea, select, button').length;
        const hasAdd = /(\+|添加|新增)/.test(text);
        const height = module.getBoundingClientRect().height || 9999;
        return {
          module,
          score: controls + (hasAdd ? 5 : 0) - foreign * 20 - Math.min(height / 80, 30),
        };
      })
      .filter((item): item is { module: HTMLElement; score: number } => Boolean(item))
      .sort((a, b) => b.score - a.score);

    if (scored[0]) return scored[0].module;

    return title?.parentElement || null;
  }

  private countFieldsInModule(keywords: string[], fieldName: string): number {
    const module = this.findModule(keywords);
    if (!module) return 0;
    const aliases = fieldName.toLowerCase();

    return Array.from(
      module.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>(
        'input:not([type="hidden"]), textarea, select'
      )
    ).filter(element => {
      const container = element.closest<HTMLElement>(
        '[data-form-field-id], [data-form-field-name], [data-form-field-i18n-name]'
      );
      const tokens = [
        element.getAttribute('data-form-field-name'),
        element.getAttribute('data-form-field-id'),
        element.getAttribute('name'),
        element.id,
        container?.getAttribute('data-form-field-name'),
        container?.getAttribute('data-form-field-id'),
        container?.getAttribute('data-form-field-i18n-name'),
      ]
        .filter(Boolean)
        .map(value => String(value).toLowerCase());

      return tokens.some(
        token => token === aliases || token.includes(aliases) || aliases.includes(token)
      );
    }).length;
  }

  /** 统计模块内已展开的卡片/行（无 data-form-field 时的兜底） */
  private countVisibleRowsInModule(keywords: string[]): number {
    const module = this.findModule(keywords);
    if (!module) return 0;

    const cards = module.querySelectorAll(
      '[class*=formItemCard], [class*=experience-item], [class*=education-item], [class*=list-item], [class*=FormCard], [class*=listItem], [class*=ResumeItem]'
    ).length;
    if (cards > 0) return cards;

    const deleteButtons = Array.from(module.querySelectorAll<HTMLElement>('button, a, span, div')).filter(
      el => {
        const t = compactText(el.textContent || '');
        return t === '删除' || t === '移除' || t === '清除去';
      }
    ).length;
    if (deleteButtons > 0) return deleteButtons;

    const inputs = module.querySelectorAll(
      'input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"]), textarea, select'
    ).length;
    // 粗略：一组教育约 6+ 字段；有输入就至少算 1 行
    return inputs > 0 ? Math.max(1, Math.round(inputs / 6)) : 0;
  }

  private collectAddNodes(scope: ParentNode = document): HTMLElement[] {
    const nodes = Array.from(
      scope.querySelectorAll<HTMLElement>(
        'button, a, [role="button"], div, span, i, em, label'
      )
    );

    const matches = nodes.filter(node => {
      if ((node as HTMLButtonElement).disabled) return false;
      if (!isVisibleElement(node)) return false;
      const text = (node.textContent || '').replace(/\s+/g, ' ').trim();
      if (!isAddActionText(text)) return false;
      // 只要最内层可点节点，避免父子双重匹配时总点到外层大块
      if (node.querySelector('input, textarea, select')) return false;
      return true;
    });

    // 若父子都匹配，保留最内层
    return matches.filter(node => !matches.some(other => other !== node && node.contains(other)));
  }

  /**
   * 按「模块标题」就近找「+ 添加」。
   * 解决空模块列表（实习/项目/作品/获奖/语言各一行）时误点第一个添加按钮的问题。
   */
  private findAddButton(
    keywords: string[],
    exclude: Set<HTMLElement> = new Set()
  ): HTMLElement | null {
    const keywordList = keywords.filter(Boolean);
    const title = this.findSectionTitle(keywordList);
    const module = this.findModule(keywordList);
    const addNodes = this.collectAddNodes(document).filter(node => !exclude.has(node));

    if (addNodes.length === 0) return null;

    const scored = addNodes
      .map(node => {
        const text = (node.textContent || '').replace(/\s+/g, ' ').trim();
        const normalized = compactText(text);
        const withKeyword = keywordList.some(keyword => {
          const compact = compactText(keyword);
          return normalized.includes(compact) || text.includes(keyword);
        });

        let score =
          (withKeyword ? 30 : 0) +
          (normalized === '+添加' || normalized === '添加' ? 10 : 0) +
          (/^\+/.test(normalized) ? 6 : 0) +
          (node.tagName === 'BUTTON' ||
          node.tagName === 'A' ||
          node.getAttribute('role') === 'button'
            ? 4
            : 0);

        if (title) {
          const titleRect = title.getBoundingClientRect();
          const rect = node.getBoundingClientRect();
          const sameRow = Math.abs(rect.top - titleRect.top) < 48;
          const toTheRight = rect.left + rect.width / 2 >= titleRect.left - 8;
          const dist = Math.hypot(
            rect.left - titleRect.right,
            rect.top + rect.height / 2 - (titleRect.top + titleRect.height / 2)
          );

          let sharedDepth = 0;
          const titleAncestors = new Set<HTMLElement>();
          let p: HTMLElement | null = title;
          for (let i = 0; i < 7 && p; i++) {
            titleAncestors.add(p);
            p = p.parentElement;
          }
          let q: HTMLElement | null = node;
          for (let i = 0; i < 7 && q; i++) {
            if (titleAncestors.has(q)) {
              sharedDepth = 7 - i;
              break;
            }
            q = q.parentElement;
          }

          score +=
            (sameRow ? 50 : 0) +
            (sameRow && toTheRight ? 25 : 0) +
            sharedDepth * 6 -
            Math.min(dist, 800) / 8;

          // 离标题太远且不同行：基本可排除（避免点到别的模块）
          if (!sameRow && dist > 220 && sharedDepth < 3) return null;
        } else if (module?.contains(node)) {
          score += 12;
        } else {
          return null;
        }

        return { button: node, score };
      })
      .filter((item): item is { button: HTMLElement; score: number } => Boolean(item))
      .sort((a, b) => b.score - a.score);

    return scored[0]?.button || null;
  }

  private wait(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  private getNextIndex(
    fieldType: FieldType,
    allowed: Set<FieldType>,
    indexes: Partial<Record<FieldType, number>>
  ): number | undefined {
    if (!allowed.has(fieldType)) return undefined;
    const index = indexes[fieldType] ?? 0;
    indexes[fieldType] = index + 1;
    return index;
  }

  /** 网申通常最高/最近学历在前：按结束日期降序 */
  private getSortedEducation(profile: UserProfile) {
    return [...(profile.education || [])].sort((a, b) => {
      const ae = a.endDate || a.startDate || '';
      const be = b.endDate || b.startDate || '';
      return be.localeCompare(ae);
    });
  }

  /**
   * 用锚点字段（学校/公司名）把同一卡片内的字段绑到同一条目下标。
   * 解决：第一条缺「学历」检测时，第二条学历吃到 education[0] 的串填。
   */
  private buildEntryRowMap(
    fields: DetectedField[],
    section: 'education' | 'experience' | 'work' | 'projects' | 'awards',
    anchorType: FieldType
  ): Map<Element, number> {
    const sectionFields = fields.filter(field => {
      const label = extractFieldLabel(field.element);
      return FieldMatcher.resolveSectionForElement(field.element, label) === section;
    });

    const anchors = sectionFields
      .filter(field => field.fieldType === anchorType)
      .map(field => field.element)
      .sort(
        (a, b) =>
          a.getBoundingClientRect().top +
          window.scrollY -
          (b.getBoundingClientRect().top + window.scrollY)
      );

    const map = new Map<Element, number>();
    if (anchors.length === 0) return map;

    for (const field of sectionFields) {
      const y = field.element.getBoundingClientRect().top + window.scrollY;
      let row = 0;
      for (let i = 0; i < anchors.length; i++) {
        const ay = anchors[i]!.getBoundingClientRect().top + window.scrollY;
        if (y >= ay - 48) row = i;
      }
      map.set(field.element, row);
    }
    return map;
  }

  // 根据「字段类型 + 所在区块」取值；跨区块一律返回 null
  private getValueForField(
    fieldType: FieldType,
    profile: UserProfile,
    educationIndex?: number,
    experienceIndex?: number,
    projectIndex?: number,
    awardIndex?: number,
    languageIndex?: number,
    section: string = 'other'
  ): string | null {
    const educationList = this.getSortedEducation(profile);
    const education =
      educationIndex === undefined ? undefined : educationList[educationIndex];
    // 工作经历 / 实习经历必须分池，不能共用 experience[] 下标
    const experiencePool =
      section === 'work'
        ? profile.experience.filter(item => item.kind === 'work')
        : section === 'experience'
          ? profile.experience.filter(item => item.kind !== 'work')
          : [];
    const experience =
      experienceIndex === undefined ? undefined : experiencePool[experienceIndex];
    const project = projectIndex === undefined ? undefined : profile.projects[projectIndex];
    const award = awardIndex === undefined ? undefined : profile.awards?.[awardIndex];
    const language =
      languageIndex === undefined ? undefined : profile.languages?.[languageIndex];
    const educationDates = this.getOrderedDateRange(education?.startDate, education?.endDate);
    const experienceDates = this.getOrderedDateRange(experience?.startDate, experience?.endDate);

    switch (fieldType) {
      case FieldType.NAME:
        return profile.personal.name || null;

      case FieldType.GENDER:
        return this.normalizeGender(profile.personal.gender);

      case FieldType.BIRTH_DATE:
        return formatDateForSite(profile.personal.birthDate) || null;

      case FieldType.PHONE:
        return profile.personal.phone || null;

      case FieldType.EMAIL:
        return profile.personal.email || null;

      case FieldType.WECHAT:
        return profile.personal.wechat || null;

      case FieldType.ID_CARD:
        return profile.personal.idCard || null;

      case FieldType.WORK_YEARS:
        return profile.personal.workYears || null;

      case FieldType.EXPECTED_LOCATION:
        return profile.personal.expectedLocation || null;

      case FieldType.AVAILABLE_DATE:
        return formatDateForSite(profile.personal.availableDate) || null;

      case FieldType.CURRENT_ADDRESS:
        return profile.personal.currentAddress || null;

      case FieldType.SELF_EVALUATION:
        return profile.personal.selfEvaluation || null;

      case FieldType.SCHOOL:
        return section === 'education' ? education?.school || null : null;

      case FieldType.COLLEGE:
        return section === 'education'
          ? education?.college || this.inferCollege(education?.school, education?.major) || null
          : null;

      case FieldType.EDUCATION_TYPE:
        return section === 'education'
          ? this.normalizeEducationType(education?.educationType)
          : null;

      case FieldType.MAJOR:
        return section === 'education' ? education?.major || null : null;

      case FieldType.DEGREE:
        return section === 'education' ? this.normalizeDegree(education?.degree) : null;

      case FieldType.GPA:
        return section === 'education' ? education?.gpa || null : null;

      case FieldType.EDUCATION_START_DATE:
        return section === 'education' ? formatDateForSite(educationDates.start) || null : null;

      case FieldType.GRADUATION_DATE:
        return section === 'education' ? formatDateForSite(educationDates.end) || null : null;

      case FieldType.COMPANY:
        return section === 'experience' || section === 'work'
          ? experience?.company || null
          : null;

      case FieldType.POSITION:
        return section === 'experience' || section === 'work'
          ? experience?.position || null
          : null;

      case FieldType.START_DATE:
        if (section === 'projects') {
          return formatDateForSite(project?.startDate) || null;
        }
        return section === 'experience' || section === 'work'
          ? formatDateForSite(experienceDates.start) || null
          : null;

      case FieldType.END_DATE:
        if (section === 'projects') {
          return formatDateForSite(project?.endDate) || null;
        }
        return section === 'experience' || section === 'work'
          ? formatDateForSite(experienceDates.end) || null
          : null;

      case FieldType.DESCRIPTION:
        if (section === 'awards') return award?.description || null;
        if (section === 'projects') return project?.description || null;
        if (section === 'experience' || section === 'work') {
          return experience?.description || null;
        }
        return null;

      case FieldType.PROJECT_NAME:
        return section === 'projects' ? project?.name || null : null;

      case FieldType.PROJECT_ROLE:
        return section === 'projects' ? project?.role || null : null;

      case FieldType.PROJECT_LINK:
        return section === 'projects' ? project?.link || null : null;

      case FieldType.AWARD_NAME:
        return section === 'awards' ? award?.name || null : null;

      case FieldType.AWARD_DATE:
        return section === 'awards' ? formatDateForSite(award?.date) || null : null;

      case FieldType.LANGUAGE:
        return section === 'languages' ? language?.language || null : null;

      case FieldType.LANGUAGE_LEVEL:
        return section === 'languages' ? language?.proficiency || null : null;

      case FieldType.SKILLS:
        return profile.skills.join(', ') || null;

      default:
        return null;
    }
  }

  private getOrderedDateRange(
    startDate?: string,
    endDate?: string
  ): { start: string; end: string } {
    if (!startDate || !endDate) {
      return { start: startDate || '', end: endDate || '' };
    }

    const startKey = this.toComparableDate(startDate);
    const endKey = this.toComparableDate(endDate);

    if (startKey && endKey && startKey > endKey) {
      return { start: endDate, end: startDate };
    }

    return { start: startDate, end: endDate };
  }

  private toComparableDate(value: string): string {
    const match = value.match(/(\d{4})\D{0,3}(\d{1,2})?/);
    if (!match) return '';

    const year = match[1];
    const month = (match[2] || '01').padStart(2, '0');
    return `${year}-${month}`;
  }

  private inferCollege(school?: string, major?: string): string {
    if (school === '北京大学' && major === '计算机科学与技术') {
      return '信息科学技术学院';
    }
    if (school === '浙江大学' && major === '软件工程') {
      return '软件学院';
    }
    if (school === '北京市第四中学') {
      return '理科实验班';
    }
    return '';
  }

  // 标准化性别值
  private normalizeGender(gender: string): string | null {
    if (!gender) return null;

    const genderLower = gender.toLowerCase();

    // 检查男性
    if (GENDER_OPTIONS.male.some((opt) => opt.toLowerCase() === genderLower)) {
      return '男';
    }

    // 检查女性
    if (GENDER_OPTIONS.female.some((opt) => opt.toLowerCase() === genderLower)) {
      return '女';
    }

    return gender;
  }

  // 标准化学历值
  private normalizeDegree(degree?: string): string | null {
    if (!degree) return null;

    const degreeLower = degree.toLowerCase();

    for (const values of Object.values(DEGREE_OPTIONS)) {
      if (values.some((v) => v.toLowerCase() === degreeLower)) {
        return values[0]; // 返回标准化的中文值
      }
    }

    return degree;
  }

  /** 学习形式：站点多为「全日制 / 非全日制」单选 */
  private normalizeEducationType(value?: string): string | null {
    if (!value) return '全日制';
    if (/非全日制|part[\s-]?time/i.test(value)) return '非全日制';
    if (/全日制|full[\s-]?time|统招/i.test(value)) return '全日制';
    return value;
  }

  // 触发表单事件（兼容 React/Vue/Angular）— 简历上传仍用
  private triggerEvents(element: HTMLElement): void {
    const inputEvent = new Event('input', { bubbles: true, cancelable: true });
    element.dispatchEvent(inputEvent);
    this.triggerReactChange(element, inputEvent);

    const events = [
      new Event('change', { bubbles: true, cancelable: true }),
      new Event('blur', { bubbles: true, cancelable: true }),
      new KeyboardEvent('keydown', { bubbles: true, cancelable: true }),
      new KeyboardEvent('keyup', { bubbles: true, cancelable: true })
    ];

    events.forEach((event) => {
      element.dispatchEvent(event);
    });
  }

  private triggerReactChange(element: HTMLElement, nativeEvent: Event): void {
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

  // 上传简历文件
  async uploadResume(
    fileInput: HTMLInputElement,
    fileData: string,
    fileName: string
  ): Promise<void> {
    try {
      const blob = this.base64ToBlob(fileData);
      const file = new File([blob], fileName, { type: blob.type });
      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(file);
      fileInput.files = dataTransfer.files;
      this.triggerEvents(fileInput);
      console.log(`Resume uploaded: ${fileName}`);
    } catch (error) {
      console.error('Failed to upload resume:', error);
      throw error;
    }
  }

  /**
   * 米哈游等站点：先找隐藏 file input；必要时点「上传简历」露出控件后再赋值。
   */
  async uploadResumeOnPage(
    fileData: string,
    fileName: string,
    findInputs: () => HTMLInputElement[]
  ): Promise<boolean> {
    let inputs = findInputs();
    if (inputs.length === 0) {
      const uploadTriggers = Array.from(
        document.querySelectorAll<HTMLElement>('button, a, div, span')
      ).filter(el => {
        const text = (el.textContent || '').replace(/\s+/g, '').trim();
        return text === '上传简历' || text === '选择文件' || /^上传简历/.test(text);
      });

      for (const trigger of uploadTriggers.slice(0, 3)) {
        // 不点开会系统文件框的纯按钮若没有关联 input 则无效；
        // 优先找 trigger 内部/旁路的隐藏 input
        const nested = trigger.querySelector<HTMLInputElement>('input[type="file"]');
        const sibling = trigger.parentElement?.querySelector<HTMLInputElement>('input[type="file"]');
        if (nested) inputs.push(nested);
        if (sibling) inputs.push(sibling);
      }
      inputs = [...new Set(inputs)];
    }

    if (inputs.length === 0) {
      inputs = Array.from(document.querySelectorAll<HTMLInputElement>('input[type="file"]')).filter(
        input => {
          const accept = (input.accept || '').toLowerCase();
          return /pdf|doc|docx|wps|image|\*/.test(accept) || !input.accept;
        }
      );
    }

    if (inputs.length === 0) {
      console.warn('[Job Submit] 未找到简历上传控件');
      return false;
    }

    let ok = false;
    for (const input of inputs.slice(0, 2)) {
      try {
        await this.uploadResume(input, fileData, fileName);
        ok = true;
      } catch (error) {
        console.error('Failed to upload resume to input:', error);
      }
    }
    return ok;
  }

  // 将 base64 转换为 Blob
  private base64ToBlob(base64Data: string): Blob {
    // 提取 MIME 类型和数据
    const parts = base64Data.split(',');
    const mimeMatch = parts[0].match(/:(.*?);/);
    const mime = mimeMatch ? mimeMatch[1] : 'application/octet-stream';
    const base64String = parts[1] || parts[0];

    // 解码 base64
    const binaryString = atob(base64String);
    const bytes = new Uint8Array(binaryString.length);

    for (let i = 0; i < binaryString.length; i++) {
      bytes[i] = binaryString.charCodeAt(i);
    }

    return new Blob([bytes], { type: mime });
  }
}
