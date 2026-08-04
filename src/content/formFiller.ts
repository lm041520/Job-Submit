import type { DetectedField, UserProfile } from '../shared/types';
import { FieldType } from '../shared/types';
import { GENDER_OPTIONS, DEGREE_OPTIONS } from '../shared/constants';
import { FieldMatcher } from '../utils/fieldMatcher';

export type FillSection =
  | 'all'
  | 'personal'
  | 'education'
  | 'experience'
  | 'work'
  | 'projects'
  | 'awards'
  | 'languages';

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

const PROJECT_FIELD_TYPES = new Set<FieldType>([
  FieldType.PROJECT_NAME,
  FieldType.PROJECT_ROLE,
  FieldType.PROJECT_LINK,
]);

const AWARD_FIELD_TYPES = new Set<FieldType>([
  FieldType.AWARD_NAME,
  FieldType.AWARD_DATE,
]);

const LANGUAGE_FIELD_TYPES = new Set<FieldType>([
  FieldType.LANGUAGE,
  FieldType.LANGUAGE_LEVEL,
]);

/** 各模块标题别名：米哈游等站点用「教育背景」「+ 实习经历」 */
const SECTION_MODULE_KEYWORDS: Record<string, string[]> = {
  education: ['教育背景', '教育经历'],
  experience: ['实习经历'],
  work: ['工作经历'],
  projects: ['项目经历', '项目经验'],
  awards: ['获奖经历', '获奖信息', '荣誉奖项'],
  languages: ['语言能力'],
};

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
      const count = internships.length || profile.experience.length;
      await this.uncheckNoExperienceIfNeeded();
      await this.ensureSectionRows('experience', count, ['company', 'company_name', 'employer']);
    }

    if (section === 'all' || section === 'work') {
      const works = profile.experience.filter(item => item.kind === 'work');
      if (works.length > 0) {
        await this.ensureSectionRows('work', works.length, ['company', 'company_name', 'employer']);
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
  }

  async fillElementValues(
    values: Array<{
      element: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
      value: string;
    }>,
    shouldContinue: () => boolean = () => true
  ): Promise<number> {
    let filledCount = 0;

    for (const item of values) {
      if (!shouldContinue()) break;
      if (!item.value) continue;
      await this.fillField(item.element, item.value);
      filledCount++;
    }

    return filledCount;
  }

  async fillFocusedControl(
    element: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement,
    value: string
  ): Promise<boolean> {
    if (!element.isConnected || element.disabled) return false;

    await this.fillField(element, value);
    await this.wait(100);

    if (element.tagName === 'SELECT') {
      const select = element as HTMLSelectElement;
      const selectedText = select.options[select.selectedIndex]?.text || '';
      return select.value === value || selectedText === value;
    }

    if (element.getAttribute('role') === 'combobox' && element.closest('.ud__select')) {
      const container = element.closest<HTMLElement>(
        '[data-form-field-id], [data-form-field-name], [data-form-field-i18n-name]'
      );
      const selectedText = (
        container?.querySelector('.ud__select__selector__selectItem')?.textContent || ''
      ).trim();
      return selectedText === value || element.value === value;
    }

    return element.value === value;
  }

  // 填充所有检测到的字段
  async fillForm(fields: DetectedField[], profile: UserProfile): Promise<void> {
    console.log(`Filling ${fields.length} form fields`);

    const educationIndexes: Partial<Record<FieldType, number>> = {};
    const experienceIndexes: Partial<Record<FieldType, number>> = {};
    const projectIndexes: Partial<Record<FieldType, number>> = {};
    const awardIndexes: Partial<Record<FieldType, number>> = {};
    const languageIndexes: Partial<Record<FieldType, number>> = {};
    await this.fillDateRangeFields(fields, profile);
    const orderedFields = fields.filter(field => !this.isDateRangeField(field.fieldType as FieldType));

    for (const field of orderedFields) {
      try {
        const fieldType = field.fieldType as FieldType;
        const section = FieldMatcher.resolveSectionByPosition(field.element);
        if (section === 'game') continue;

        const educationIndex = this.getNextIndex(fieldType, EDUCATION_FIELD_TYPES, educationIndexes);
        const experienceIndex =
          fieldType === FieldType.DESCRIPTION && section === 'projects'
            ? undefined
            : this.getNextIndex(fieldType, EXPERIENCE_FIELD_TYPES, experienceIndexes);
        let projectIndex = this.getNextIndex(fieldType, PROJECT_FIELD_TYPES, projectIndexes);
        if (fieldType === FieldType.DESCRIPTION && section === 'projects') {
          // 项目描述按项目条目序号取用
          projectIndex = this.getNextIndex(
            FieldType.DESCRIPTION,
            new Set([FieldType.DESCRIPTION]),
            projectIndexes
          );
        }
        const awardIndex = this.getNextIndex(fieldType, AWARD_FIELD_TYPES, awardIndexes);
        const languageIndex = this.getNextIndex(fieldType, LANGUAGE_FIELD_TYPES, languageIndexes);

        // 项目/自我描述区的 DESCRIPTION 改走对应资料
        let effectiveType = fieldType;
        if (fieldType === FieldType.DESCRIPTION && section === 'self') {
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
        if (value !== null && value !== undefined && String(value).trim() !== '') {
          await this.fillField(field.element, value);
        }
      } catch (error) {
        console.error(`Failed to fill field ${field.fieldType}:`, error);
      }
    }

    console.log('Form filling completed');
  }

  private async fillDateRangeFields(fields: DetectedField[], profile: UserProfile): Promise<void> {
    const rangeFields = fields.filter(field => this.isDateRangeField(field.fieldType as FieldType));
    const groups = new Map<HTMLElement, DetectedField[]>();

    for (const field of rangeFields) {
      const container = field.element.closest<HTMLElement>(
        '[data-form-field-id="start_end_time"], [data-form-field-name="start_end_time"], [data-form-field-i18n-name="起止时间"]'
      );
      if (!container) continue;

      groups.set(container, [...(groups.get(container) || []), field]);
    }

    const sectionIndexes: Partial<Record<FillSection, number>> = {};
    const orderedGroups = Array.from(groups.entries()).sort(([a], [b]) => {
      const position = a.compareDocumentPosition(b);
      return position & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1;
    });

    for (const [container, groupFields] of orderedGroups) {
      const section = this.getSectionForElement(container);
      if (section !== 'education' && section !== 'experience') continue;

      const index = sectionIndexes[section] ?? 0;
      sectionIndexes[section] = index + 1;

      const source = section === 'education'
        ? profile.education[index]
        : profile.experience[index];
      if (!source) continue;

      const dates = this.getOrderedDateRange(source.startDate, source.endDate);
      const inputs = groupFields
        .map(field => field.element)
        .sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left);

      const startInput = inputs[0];
      const endInput = inputs[1];

      // 字节日期范围组件会校验“开始时间不能晚于结束时间”。
      // 先写右侧较晚时间，再写左侧较早时间，避免旧值触发校验回滚。
      if (endInput && dates.end) {
        await this.fillField(endInput, dates.end);
      }
      if (startInput && dates.start) {
        await this.fillField(startInput, dates.start);
      }
    }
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
      if (/获奖经历|获奖信息|荣誉/.test(text)) return 'awards';
      if (/语言能力/.test(text)) return 'languages';
      if (/基本信息|手机号码|个人证件/.test(text)) return 'personal';
      current = current.parentElement;
    }

    return null;
  }

  private async uncheckNoExperienceIfNeeded(): Promise<void> {
    const internshipModule = this.findModule(SECTION_MODULE_KEYWORDS.experience);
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

  private async ensureSectionRows(
    sectionKey: keyof typeof SECTION_MODULE_KEYWORDS,
    targetCount: number,
    rowFieldNames: string[]
  ): Promise<void> {
    if (targetCount <= 0) return;

    const keywords = SECTION_MODULE_KEYWORDS[sectionKey];
    for (let attempts = 0; attempts < targetCount + 4; attempts++) {
      const currentCount = Math.max(
        ...rowFieldNames.map(name => this.countFieldsInModule(keywords, name)),
        this.countVisibleRowsInModule(keywords)
      );
      if (currentCount >= targetCount) return;

      const addButton = this.findAddButton(keywords);
      if (!addButton) {
        console.warn(`[Job Submit] 未找到「${keywords[0]}」添加按钮，无法自动补行`);
        return;
      }

      addButton.click();
      this.dispatchTrustedClick(addButton);
      await this.wait(1100);
    }
  }

  private dispatchTrustedClick(element: HTMLElement): void {
    element.scrollIntoView({ block: 'center', inline: 'nearest' });
    for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'] as const) {
      element.dispatchEvent(
        new MouseEvent(type, { bubbles: true, cancelable: true, view: window })
      );
    }
  }

  private findModule(keywords: string[]): HTMLElement | null {
    const keywordList = keywords.filter(Boolean);
    if (keywordList.length === 0) return null;

    const wrappers = Array.from(
      document.querySelectorAll<HTMLElement>(
        [
          '[class*=applyFormModuleWrapper]',
          '[class*=FormModule]',
          '[class*=form-module]',
          '[class*=resume-module]',
          'section',
          '[class*=section]',
        ].join(',')
      )
    );

    const scored = wrappers
      .map(module => {
        const text = (module.textContent || '').replace(/\s+/g, ' ');
        const hit = keywordList.some(keyword => text.includes(keyword));
        if (!hit) return null;
        const controls = module.querySelectorAll('input, textarea, select, button').length;
        return { module, controls };
      })
      .filter((item): item is { module: HTMLElement; controls: number } => Boolean(item))
      .sort((a, b) => b.controls - a.controls);

    if (scored[0]) return scored[0].module;

    // 兜底：按标题文本找最近的区块容器
    const headings = Array.from(document.querySelectorAll<HTMLElement>('h1,h2,h3,h4,div,span,p'));
    for (const heading of headings) {
      const title = (heading.textContent || '').replace(/\s+/g, '').trim();
      if (!keywordList.some(keyword => title === keyword.replace(/\s+/g, '') || title.includes(keyword.replace(/\s+/g, '')))) {
        continue;
      }
      const container =
        heading.closest<HTMLElement>(
          '[class*=applyFormModuleWrapper], [class*=FormModule], [class*=section], section, form, div'
        ) || heading.parentElement;
      if (container instanceof HTMLElement) return container;
    }

    return null;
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
      '[class*=formItemCard], [class*=experience-item], [class*=education-item], [class*=list-item], [class*=FormCard]'
    ).length;
    if (cards > 0) return cards;

    const inputs = module.querySelectorAll(
      'input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"]), textarea, select'
    ).length;
    // 粗略：一组教育约 6+ 字段；有输入就至少算 1 行
    return inputs > 0 ? 1 : 0;
  }

  private findAddButton(keywords: string[]): HTMLButtonElement | null {
    const keywordList = keywords.filter(Boolean);
    const module = this.findModule(keywordList);

    const nodes = Array.from(
      document.querySelectorAll<HTMLElement>(
        'button, a, div[role="button"], span[role="button"], div, span'
      )
    );

    const scored = nodes
      .map(node => {
        if ((node as HTMLButtonElement).disabled) return null;
        const text = (node.textContent || '').replace(/\s+/g, ' ').trim();
        if (!text || text.length > 24) return null;

        const normalized = text.replace(/\s+/g, '');
        const isAdd =
          normalized === '添加' ||
          normalized === '+' ||
          /^\+/.test(normalized) ||
          /^(添加|新增|增加)/.test(normalized);

        if (!isAdd) return null;

        const withKeyword = keywordList.some(keyword => {
          const compact = keyword.replace(/\s+/g, '');
          return normalized.includes(compact) || text.includes(keyword);
        });

        // 全页精确「+ 实习经历」优先；模块内纯「+ / 添加」次之
        const inModule = Boolean(module && module.contains(node));
        if (!withKeyword && !inModule) return null;
        // 避免点到导航栏等大容器
        if (node.querySelector('input, textarea, select')) return null;

        return {
          button: node as HTMLButtonElement,
          score:
            (withKeyword ? 20 : 0) +
            (inModule ? 8 : 0) +
            (/^\+/.test(normalized) ? 4 : 0) +
            (node.tagName === 'BUTTON' || node.getAttribute('role') === 'button' ? 3 : 0) -
            Math.min(text.length, 10),
        };
      })
      .filter((item): item is { button: HTMLButtonElement; score: number } => Boolean(item))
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

  // 根据字段类型获取对应的值
  private getValueForField(
    fieldType: FieldType,
    profile: UserProfile,
    educationIndex = 0,
    experienceIndex = 0,
    projectIndex = 0,
    awardIndex = 0,
    languageIndex = 0,
    section: string = 'other'
  ): string | null {
    const education = profile.education[educationIndex ?? 0];
    const experience = profile.experience[experienceIndex ?? 0];
    const project = profile.projects[projectIndex ?? 0];
    const award = profile.awards?.[awardIndex ?? 0];
    const language = profile.languages?.[languageIndex ?? 0];
    const educationDates = this.getOrderedDateRange(education?.startDate, education?.endDate);
    const experienceDates = this.getOrderedDateRange(experience?.startDate, experience?.endDate);

    switch (fieldType) {
      case FieldType.NAME:
        return profile.personal.name || null;

      case FieldType.GENDER:
        return this.normalizeGender(profile.personal.gender);

      case FieldType.BIRTH_DATE:
        return profile.personal.birthDate || null;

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
        return profile.personal.availableDate || null;

      case FieldType.CURRENT_ADDRESS:
        return profile.personal.currentAddress || null;

      case FieldType.SELF_EVALUATION:
        return profile.personal.selfEvaluation || null;

      case FieldType.SCHOOL:
        return education?.school || null;

      case FieldType.COLLEGE:
        return education?.college || this.inferCollege(education?.school, education?.major) || null;

      case FieldType.EDUCATION_TYPE:
        return this.normalizeEducationType(education?.educationType);

      case FieldType.MAJOR:
        return education?.major || null;

      case FieldType.DEGREE:
        return this.normalizeDegree(education?.degree);

      case FieldType.GPA:
        return education?.gpa || null;

      case FieldType.EDUCATION_START_DATE:
        return educationDates.start || null;

      case FieldType.GRADUATION_DATE:
        return educationDates.end || null;

      case FieldType.COMPANY:
        return experience?.company || null;

      case FieldType.POSITION:
        return experience?.position || null;

      case FieldType.START_DATE:
        return experienceDates.start || null;

      case FieldType.END_DATE:
        return experienceDates.end || null;

      case FieldType.DESCRIPTION:
        if (section === 'projects') return project?.description || null;
        return experience?.description || null;

      case FieldType.PROJECT_NAME:
        return project?.name || null;

      case FieldType.PROJECT_ROLE:
        return project?.role || null;

      case FieldType.PROJECT_LINK:
        return project?.link || null;

      case FieldType.AWARD_NAME:
        return award?.name || null;

      case FieldType.AWARD_DATE:
        return award?.date || null;

      case FieldType.LANGUAGE:
        return language?.language || null;

      case FieldType.LANGUAGE_LEVEL:
        return language?.proficiency || null;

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

  // 填充单个字段
  private async fillField(
    element: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement,
    value: string
  ): Promise<void> {
    if (element instanceof HTMLInputElement && (element.type === 'radio' || element.type === 'checkbox')) {
      await this.fillChoiceField(element, value);
      return;
    }

    if (element.getAttribute('role') === 'combobox' && element.closest('.ud__select')) {
      const selected = await this.fillCustomSelectField(element as HTMLInputElement, value);
      if (selected) return;
    }

    // 根据元素类型进行不同的填充
    if (element.tagName === 'SELECT') {
      this.fillSelectField(element as HTMLSelectElement, value);
    } else {
      this.fillInputField(element as HTMLInputElement | HTMLTextAreaElement, value);
    }

    // 等待一小段时间，确保事件处理完成
    await new Promise((resolve) => setTimeout(resolve, 50));
  }

  /** 单选/复选：按 label 或 value 匹配后点击 */
  private async fillChoiceField(element: HTMLInputElement, value: string): Promise<void> {
    const normalized = value.trim().toLowerCase();
    const groupName = element.name;
    const candidates = groupName
      ? Array.from(
          document.querySelectorAll<HTMLInputElement>(
            `input[type="${element.type}"][name="${CSS.escape(groupName)}"]`
          )
        )
      : [element];

    const matched =
      candidates.find(candidate => {
        const label =
          candidate.labels?.[0]?.textContent ||
          candidate.getAttribute('aria-label') ||
          candidate.value ||
          '';
        const text = label.replace(/\s+/g, '').toLowerCase();
        const val = (candidate.value || '').toLowerCase();
        return (
          text === normalized.replace(/\s+/g, '') ||
          text.includes(normalized.replace(/\s+/g, '')) ||
          normalized.includes(text) ||
          val === normalized ||
          val.includes(normalized)
        );
      }) || null;

    const target = matched || element;
    if (!target.checked) {
      target.click();
      this.triggerEvents(target);
    }
    await this.wait(50);
  }

  private async fillCustomSelectField(element: HTMLInputElement, value: string): Promise<boolean> {
    const selector = element.closest<HTMLElement>('.ud__select__selector');
    if (!selector) return false;

    selector.scrollIntoView({ block: 'center', inline: 'nearest' });
    await this.wait(100);
    selector.click();
    await this.wait(500);

    const dropdowns = Array.from(
      document.querySelectorAll<HTMLElement>('.ud__select__dropdown')
    );
    const dropdown = dropdowns
      .filter(candidate => {
        const style = window.getComputedStyle(candidate);
        return (
          !candidate.classList.contains('ud__select__dropdown-hidden') &&
          style.display !== 'none' &&
          style.visibility !== 'hidden'
        );
      })
      .pop();
    const options = Array.from(
      dropdown?.querySelectorAll<HTMLElement>('.ud__select__list__item') || []
    );
    const normalizedValue = value.trim().toLowerCase();
    const target = options.find(option => {
      const text = (option.textContent || '').trim();
      const normalizedText = text.toLowerCase();
      return (
        normalizedText === normalizedValue ||
        normalizedText.includes(normalizedValue) ||
        normalizedValue.includes(normalizedText)
      );
    });

    if (!target) {
      document.body.click();
      return false;
    }

    target.dispatchEvent(new MouseEvent('mousedown', {
      bubbles: true,
      cancelable: true,
      view: window,
    }));
    target.dispatchEvent(new MouseEvent('mouseup', {
      bubbles: true,
      cancelable: true,
      view: window,
    }));
    target.click();

    const reactKey = Object.keys(target).find(
      key => key.startsWith('__reactEventHandlers$') || key.startsWith('__reactProps$')
    );
    const handlers = reactKey ? (target as any)[reactKey] : null;
    if (typeof handlers?.onClick === 'function') {
      handlers.onClick({
        target,
        currentTarget: target,
        type: 'click',
        nativeEvent: new MouseEvent('click'),
        bubbles: true,
        cancelable: true,
        preventDefault: () => {},
        stopPropagation: () => {},
        isDefaultPrevented: () => false,
        isPropagationStopped: () => false,
        persist: () => {},
      });
    }

    await this.wait(150);
    return true;
  }

  // 填充下拉框
  private fillSelectField(element: HTMLSelectElement, value: string): void {
    // 尝试精确匹配
    for (let i = 0; i < element.options.length; i++) {
      const option = element.options[i];
      if (
        option.value === value ||
        option.text === value ||
        option.text.includes(value) ||
        value.includes(option.text)
      ) {
        element.selectedIndex = i;
        this.triggerEvents(element);
        return;
      }
    }

    // 如果没有匹配，尝试部分匹配
    for (let i = 0; i < element.options.length; i++) {
      const option = element.options[i];
      const optionText = option.text.toLowerCase();
      const valueLower = value.toLowerCase();

      if (optionText.includes(valueLower) || valueLower.includes(optionText)) {
        element.selectedIndex = i;
        this.triggerEvents(element);
        return;
      }
    }
  }

  // 填充输入框
  private fillInputField(
    element: HTMLInputElement | HTMLTextAreaElement,
    value: string
  ): void {
    const oldValue = element.value;

    // 使用原生 setter 设置值（兼容 React）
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

    // React 受控输入会用 _valueTracker 判断值是否变化。
    // 先把 tracker 保持为旧值，再触发事件，React 才会接受新值。
    const trackedElement = element as HTMLInputElement & {
      _valueTracker?: { setValue: (value: string) => void };
      [key: string]: any;
    };
    trackedElement._valueTracker?.setValue(oldValue);

    // 触发所有相关事件
    this.triggerEvents(element);
  }

  // 触发表单事件（兼容 React/Vue/Angular）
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
