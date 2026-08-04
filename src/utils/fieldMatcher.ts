import { FIELD_PATTERNS } from '../shared/constants';
import { FieldType } from '../shared/types';

export type FormSectionKey =
  | 'personal'
  | 'education'
  | 'experience'
  | 'work'
  | 'projects'
  | 'awards'
  | 'languages'
  | 'self'
  | 'upload'
  | 'game'
  | 'other';

const SECTION_TITLE_RULES: Array<{ key: FormSectionKey; pattern: RegExp; maxLen: number }> = [
  { key: 'game', pattern: /^游戏经历$/, maxLen: 10 },
  { key: 'upload', pattern: /^上传文件$/, maxLen: 10 },
  { key: 'personal', pattern: /^个人信息$/, maxLen: 10 },
  { key: 'education', pattern: /^教育(背景|经历)$/, maxLen: 10 },
  { key: 'experience', pattern: /^实习经历$/, maxLen: 10 },
  { key: 'work', pattern: /^工作经历$/, maxLen: 10 },
  { key: 'projects', pattern: /^项目(经历|经验)$/, maxLen: 10 },
  { key: 'awards', pattern: /^获奖(经历|信息)?$/, maxLen: 10 },
  { key: 'languages', pattern: /^语言能力$/, maxLen: 10 },
  { key: 'self', pattern: /^自我描述$/, maxLen: 10 },
];

/** 明确不应自动填充的字段（无资料 / 易误填） */
const BLOCKED_FIELD_PATTERN =
  /游戏名称|游戏时长|游玩程度|游戏经历|花名|昵称|内推码|作品橱窗|其他附件|国籍|姓全拼|名全拼|个人主页|作品链接|所在行业|学校所在地/;

export class FieldMatcher {
  private static calculateSimilarity(str1: string, str2: string): number {
    const s1 = str1.toLowerCase();
    const s2 = str2.toLowerCase();
    const costs: number[] = [];
    for (let i = 0; i <= s1.length; i++) {
      let lastValue = i;
      for (let j = 0; j <= s2.length; j++) {
        if (i === 0) {
          costs[j] = j;
        } else if (j > 0) {
          let newValue = costs[j - 1];
          if (s1.charAt(i - 1) !== s2.charAt(j - 1)) {
            newValue = Math.min(Math.min(newValue, lastValue), costs[j]) + 1;
          }
          costs[j - 1] = lastValue;
          lastValue = newValue;
        }
      }
      if (i > 0) {
        costs[s2.length] = lastValue;
      }
    }
    const maxLength = Math.max(s1.length, s2.length);
    return maxLength === 0 ? 1 : 1 - costs[s2.length] / maxLength;
  }

  /**
   * 按页面纵向位置，把字段归到「上方最近的区块标题」。
   * 比向上爬 DOM 更适合米哈游这类长表单。
   */
  static resolveSectionByPosition(element: Element): FormSectionKey {
    const fieldTop = element.getBoundingClientRect().top + window.scrollY;
    const candidates: Array<{ key: FormSectionKey; top: number }> = [];

    for (const node of Array.from(document.querySelectorAll<HTMLElement>('h1,h2,h3,h4,h5,div,span,p,legend,label'))) {
      const raw = (node.textContent || '').replace(/\s+/g, '').trim();
      if (!raw || raw.length > 16) continue;
      for (const rule of SECTION_TITLE_RULES) {
        if (raw.length <= rule.maxLen && rule.pattern.test(raw)) {
          candidates.push({
            key: rule.key,
            top: node.getBoundingClientRect().top + window.scrollY,
          });
          break;
        }
      }
    }

    candidates.sort((a, b) => a.top - b.top);
    let current: FormSectionKey = 'other';
    for (const item of candidates) {
      if (item.top <= fieldTop + 24) current = item.key;
      else break;
    }
    return current;
  }

  static matchFieldType(
    name: string,
    id: string,
    placeholder: string,
    labelText: string,
    type: string,
    autocomplete: string,
    section: FormSectionKey = 'other'
  ): { fieldType: FieldType; confidence: number } {
    const searchText = `${name} ${id} ${placeholder} ${labelText} ${autocomplete}`.toLowerCase();
    const compact = searchText.replace(/[\s_\-*/]/g, '');
    const label = (labelText || '').replace(/\s+/g, '').trim();

    if (type === 'email') return { fieldType: FieldType.EMAIL, confidence: 1 };
    if (type === 'tel') return { fieldType: FieldType.PHONE, confidence: 1 };
    if (type === 'file') return { fieldType: FieldType.RESUME_FILE, confidence: 0.8 };

    // 游戏经历等无资料模块：一律不填，避免把项目描述塞进去
    if (section === 'game' || BLOCKED_FIELD_PATTERN.test(compact) || BLOCKED_FIELD_PATTERN.test(label)) {
      return { fieldType: FieldType.UNKNOWN, confidence: 0 };
    }

    // —— 高优先级：按可见标签硬匹配 ——
    if (/^姓名$|真实姓名|申请人姓名|候选人姓名/.test(label) || /真实姓名|申请人姓名/.test(compact)) {
      if (section === 'personal' || section === 'other') {
        return { fieldType: FieldType.NAME, confidence: 1 };
      }
      // 非个人信息区块出现「姓名」极少见；宁可不填
      return { fieldType: FieldType.UNKNOWN, confidence: 0 };
    }

    if (/出生日期|出生年月|生日/.test(label + compact)) {
      return { fieldType: FieldType.BIRTH_DATE, confidence: 1 };
    }
    if (/手机号|手机|联系电话|^电话$/.test(label) || /手机号|mobile|phone/.test(compact)) {
      if (!/学校|公司|家长/.test(label + compact)) {
        return { fieldType: FieldType.PHONE, confidence: 1 };
      }
    }
    if (/^邮箱$|电子邮箱|email/.test(label) || /邮箱|email/.test(compact)) {
      return { fieldType: FieldType.EMAIL, confidence: 1 };
    }
    if (/^性别$/.test(label) || /(^|[^a-z])gender([^a-z]|$)|性别/.test(searchText)) {
      return { fieldType: FieldType.GENDER, confidence: 1 };
    }
    if (/微信号|^微信$|wechat/.test(label + compact)) {
      return { fieldType: FieldType.WECHAT, confidence: 1 };
    }
    if (/现居地|现住址|居住地|常住地/.test(label + compact)) {
      return { fieldType: FieldType.CURRENT_ADDRESS, confidence: 1 };
    }
    if (/^籍贯$/.test(label)) {
      return { fieldType: FieldType.UNKNOWN, confidence: 0 }; // 资料有 hometown 但类型未单独暴露时先跳过乱填
    }

    if (/学校名称|就读学校|毕业院校|院校名称/.test(label + compact)) {
      return { fieldType: FieldType.SCHOOL, confidence: 1 };
    }
    if (/学院名称|所在学院|所属学院|院系名称/.test(label + compact)) {
      return { fieldType: FieldType.COLLEGE, confidence: 1 };
    }
    if (/专业名称|所学专业|^专业$/.test(label) || /专业名称/.test(compact)) {
      return { fieldType: FieldType.MAJOR, confidence: 1 };
    }
    if (/^学历$|学位/.test(label) || (/学历/.test(label) && !/类型|学习形式/.test(label))) {
      return { fieldType: FieldType.DEGREE, confidence: 1 };
    }
    if (/学习形式|学历类型|培养方式/.test(label + compact)) {
      return { fieldType: FieldType.EDUCATION_TYPE, confidence: 1 };
    }

    if (/公司名称|^公司$/.test(label) || /公司名称|companyname/.test(compact)) {
      return { fieldType: FieldType.COMPANY, confidence: 1 };
    }
    if (/职位名称|岗位名称|^职位$|^岗位$/.test(label)) {
      return { fieldType: FieldType.POSITION, confidence: 1 };
    }
    if (/工作描述|工作内容|职责描述/.test(label + compact)) {
      return { fieldType: FieldType.DESCRIPTION, confidence: 1 };
    }
    if (/工作地点|办公地点/.test(label + compact)) {
      return { fieldType: FieldType.UNKNOWN, confidence: 0 };
    }

    if (/项目名称/.test(label + compact)) {
      return { fieldType: FieldType.PROJECT_NAME, confidence: 1 };
    }
    if (/项目角色|^职务$|担任角色/.test(label) && section === 'projects') {
      return { fieldType: FieldType.PROJECT_ROLE, confidence: 1 };
    }
    if (/项目描述|项目职责/.test(label + compact)) {
      return { fieldType: FieldType.DESCRIPTION, confidence: 0.95 };
    }

    if (/奖项名称|获奖名称|荣誉名称/.test(label + compact)) {
      return { fieldType: FieldType.AWARD_NAME, confidence: 1 };
    }
    if (/获奖时间|获奖年份|获奖日期/.test(label + compact)) {
      return { fieldType: FieldType.AWARD_DATE, confidence: 1 };
    }

    if (/语种|^语言$|外语/.test(label) || (section === 'languages' && /语言/.test(label))) {
      return { fieldType: FieldType.LANGUAGE, confidence: 1 };
    }
    if (/精通程度|语言水平|熟练程度/.test(label + compact)) {
      return { fieldType: FieldType.LANGUAGE_LEVEL, confidence: 1 };
    }

    if (/自我描述|自我评价|个人评价/.test(label + compact) || section === 'self') {
      if (/自我描述|自我评价|个人评价/.test(label + compact)) {
        return { fieldType: FieldType.SELF_EVALUATION, confidence: 1 };
      }
    }

    // 起止时间 / 日期（需结合区块）
    if (/起止时间|开始时间|结束时间|入学|毕业|就读时间/.test(label + compact)) {
      if (section === 'education' || /入学|毕业|就读|教育/.test(label + compact)) {
        if (/结束|毕业/.test(label + compact)) {
          return { fieldType: FieldType.GRADUATION_DATE, confidence: 0.95 };
        }
        return { fieldType: FieldType.EDUCATION_START_DATE, confidence: 0.9 };
      }
      if (section === 'experience' || section === 'work' || section === 'projects') {
        if (/结束|截止/.test(label + compact)) {
          return { fieldType: FieldType.END_DATE, confidence: 0.95 };
        }
        return { fieldType: FieldType.START_DATE, confidence: 0.9 };
      }
    }

    // —— 通用 pattern（禁止再用裸 name 抢学校/项目） ——
    let bestMatch = { fieldType: FieldType.UNKNOWN, confidence: 0 };
    for (const [fieldType, patterns] of Object.entries(FIELD_PATTERNS)) {
      // 非个人信息区禁止匹配到姓名
      if (fieldType === FieldType.NAME && section !== 'personal' && section !== 'other') {
        continue;
      }
      for (const pattern of patterns) {
        const needle = pattern.toLowerCase();
        if (!needle) continue;
        let matched = false;
        if (needle.length <= 3 && /^[a-z]+$/.test(needle)) {
          matched = new RegExp(`(^|[^a-z0-9])${needle}([^a-z0-9]|$)`, 'i').test(searchText);
        } else {
          matched =
            searchText.includes(needle) || compact.includes(needle.replace(/[\s_\-]/g, ''));
        }
        if (!matched) continue;
        const confidence = Math.min(0.97, 0.7 + Math.min(needle.length, 14) * 0.02);
        if (confidence > bestMatch.confidence) {
          bestMatch = { fieldType: fieldType as FieldType, confidence };
        }
      }
    }

    // 区块纠正：模糊结果落到错误类型时改写 / 丢弃
    bestMatch = this.applySectionGuard(bestMatch, section, label, compact);
    return bestMatch;
  }

  private static applySectionGuard(
    match: { fieldType: FieldType; confidence: number },
    section: FormSectionKey,
    label: string,
    compact: string
  ): { fieldType: FieldType; confidence: number } {
    if (section === 'game') {
      return { fieldType: FieldType.UNKNOWN, confidence: 0 };
    }

    if (match.fieldType === FieldType.NAME && section !== 'personal') {
      if (section === 'projects') {
        return { fieldType: FieldType.PROJECT_NAME, confidence: 0.85 };
      }
      if (section === 'experience' || section === 'work') {
        return { fieldType: FieldType.COMPANY, confidence: 0.8 };
      }
      if (section === 'awards') {
        return { fieldType: FieldType.AWARD_NAME, confidence: 0.85 };
      }
      return { fieldType: FieldType.UNKNOWN, confidence: 0 };
    }

    // 获奖时间绝不能用奖项名；若匹配成 AWARD_NAME 但标签是时间 → 改日期
    if (section === 'awards') {
      if (/时间|日期|年份/.test(label + compact)) {
        return { fieldType: FieldType.AWARD_DATE, confidence: 0.95 };
      }
      if (/奖项|获奖名称|荣誉/.test(label + compact)) {
        return { fieldType: FieldType.AWARD_NAME, confidence: 0.95 };
      }
    }

    // 项目区：description 保留；姓名类已处理
    if (section === 'projects' && match.fieldType === FieldType.COMPANY) {
      return { fieldType: FieldType.PROJECT_NAME, confidence: 0.8 };
    }

    // 实习区：工作地点误匹配公司时，若标签是地点则丢弃
    if ((section === 'experience' || section === 'work') && /地点/.test(label)) {
      return { fieldType: FieldType.UNKNOWN, confidence: 0 };
    }

    return match;
  }

  static extractIdentifiers(
    element: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement
  ): {
    name: string;
    id: string;
    placeholder: string;
    labelText: string;
    type: string;
    autocomplete: string;
    section: FormSectionKey;
  } {
    const fieldContainer = element.closest<HTMLElement>(
      [
        '[data-form-field-id]',
        '[data-form-field-name]',
        '[data-form-field-i18n-name]',
        '[class*=form-item]',
        '[class*=FormItem]',
        '[class*=formily-item]',
        '[class*=formItem]',
        '.ant-form-item',
      ].join(',')
    );

    const elementDataId = element.getAttribute('data-form-field-id') || '';
    const elementDataName = element.getAttribute('data-form-field-name') || '';
    const elementDataI18nName = element.getAttribute('data-form-field-i18n-name') || '';
    const containerDataId = fieldContainer?.getAttribute('data-form-field-id') || '';
    const containerDataName = fieldContainer?.getAttribute('data-form-field-name') || '';
    const containerDataI18nName = fieldContainer?.getAttribute('data-form-field-i18n-name') || '';

    const name = [
      element.getAttribute('name') || '',
      elementDataName,
      elementDataId,
      containerDataName,
      containerDataId,
    ]
      .filter(Boolean)
      .join(' ');
    const id = [element.id || '', elementDataId, containerDataId].filter(Boolean).join(' ');
    const placeholder = element.getAttribute('placeholder') || '';
    const type = element.getAttribute('type') || '';
    const autocomplete = element.getAttribute('autocomplete') || '';

    let labelText = '';

    if (element.id) {
      const label = document.querySelector(`label[for="${CSS.escape(element.id)}"]`);
      if (label) labelText = label.textContent || '';
    }

    if (!labelText && fieldContainer) {
      const label = fieldContainer.querySelector(
        [
          '.ud-formily-item-label label',
          '.ud-formily-item-label',
          '[class*=form-item-label]',
          '[class*=FormItemLabel]',
          '[class*=label]',
          'label',
          '.ant-form-item-label',
        ].join(',')
      );
      if (label) {
        labelText = (label.textContent || '').replace(/\*/g, '').trim();
      }
    }

    if (!labelText) {
      const parentLabel = element.closest('label');
      if (parentLabel) labelText = parentLabel.textContent || '';
    }

    // 向上找短标题文本（米哈游常见：标签在输入框上方独立节点）
    if (!labelText || labelText.length > 40) {
      let node: HTMLElement | null = fieldContainer || element.parentElement;
      for (let depth = 0; depth < 5 && node; depth++) {
        const children = Array.from(node.children) as HTMLElement[];
        for (const child of children) {
          if (child.contains(element)) break;
          const text = (child.textContent || '').replace(/\s+/g, '').replace(/\*/g, '').trim();
          if (text && text.length <= 16 && !child.querySelector('input, textarea, select')) {
            labelText = text;
          }
        }
        if (labelText && labelText.length <= 16) break;
        node = node.parentElement;
      }
    }

    if (!labelText) {
      labelText = [elementDataI18nName, containerDataI18nName].filter(Boolean).join(' ');
    }

    // 起止时间拆分
    const section = this.resolveSectionByPosition(element);
    const rangeHost = element.closest<HTMLElement>(
      '[data-form-field-id="start_end_time"], [data-form-field-name="start_end_time"], [class*=date], [class*=Date]'
    );
    if (
      rangeHost &&
      /起止时间|start.*end|start_end/i.test(`${labelText} ${name} ${id} ${rangeHost.textContent || ''}`)
    ) {
      const fieldsInContainer = Array.from(
        (fieldContainer || rangeHost).querySelectorAll<
          HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement
        >('input:not([type="hidden"]), textarea, select')
      );
      const fieldIndex = fieldsInContainer.indexOf(element);
      if (section === 'education') {
        labelText =
          fieldIndex === 1
            ? `${labelText} 毕业时间 graduation`
            : `${labelText} 入学时间 educationstart`;
      } else if (section === 'experience' || section === 'work' || section === 'projects') {
        labelText =
          fieldIndex === 1 ? `${labelText} 结束时间 enddate` : `${labelText} 开始时间 startdate`;
      }
    }

    return { name, id, placeholder, labelText, type, autocomplete, section };
  }
}
