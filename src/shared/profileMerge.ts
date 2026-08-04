import type {
  AwardInfo,
  CertificationInfo,
  EducationInfo,
  ExperienceInfo,
  LanguageInfo,
  ParsedResumeData,
  PersonalInfo,
  ProjectInfo,
  SocialAccountInfo,
  UserProfile,
} from './types';

function isBlank(value?: string | null): boolean {
  return !value || !String(value).trim();
}

function normalizeKey(parts: Array<string | undefined>): string {
  return parts
    .map(part => String(part || '').trim().toLowerCase().replace(/\s+/g, ''))
    .filter(Boolean)
    .join('|');
}

function mergePersonalFillEmpty(
  current: PersonalInfo,
  incoming?: Partial<PersonalInfo>
): { personal: PersonalInfo; filledFields: string[] } {
  const personal = { ...current };
  const filledFields: string[] = [];
  if (!incoming) return { personal, filledFields };

  const labels: Array<[keyof PersonalInfo, string]> = [
    ['name', '姓名'],
    ['gender', '性别'],
    ['birthDate', '出生日期'],
    ['phone', '手机'],
    ['email', '邮箱'],
    ['wechat', '微信'],
    ['idCard', '身份证'],
    ['politicalStatus', '政治面貌'],
    ['ethnicity', '民族'],
    ['hometown', '籍贯'],
    ['currentAddress', '现居地'],
    ['workYears', '工作年限'],
    ['expectedLocation', '期望工作地点'],
    ['availableDate', '预计入职时间'],
    ['selfEvaluation', '自我评价'],
  ];

  for (const [key, label] of labels) {
    const next = incoming[key];
    if (typeof next === 'string' && next.trim() && isBlank(personal[key] as string | undefined)) {
      (personal as Record<string, string>)[key] = next.trim();
      filledFields.push(label);
    }
  }

  return { personal, filledFields };
}

function mergeUniqueItems<T extends { id: string }>(
  current: T[],
  incoming: Array<Partial<T>> | undefined,
  keyOf: (item: Partial<T>) => string,
  createId: () => string,
): { items: T[]; added: T[] } {
  const items = [...(current || [])];
  const existing = new Set(items.map(item => keyOf(item)).filter(Boolean));
  const added: T[] = [];

  for (const raw of incoming || []) {
    const key = keyOf(raw);
    if (!key || existing.has(key)) continue;
    existing.add(key);
    const next = { ...(raw as T), id: createId() };
    items.push(next);
    added.push(next);
  }

  return { items, added };
}

export interface ProfileSupplementSummary {
  filledPersonalFields: string[];
  addedEducation: number;
  addedExperience: number;
  addedProjects: number;
  addedAwards: number;
  addedLanguages: number;
  addedSocialAccounts: number;
  addedCertifications: number;
  addedSkills: number;
}

export interface ProfileSupplementPreviewItem {
  category: string;
  title: string;
  detail: string;
}

export interface ProfileSupplementResult {
  profile: UserProfile;
  summary: ProfileSupplementSummary;
  /** 即将写入的明细，供确认预览 */
  previewItems: ProfileSupplementPreviewItem[];
}

/** 用解析结果补充资料：已有标量字段不覆盖；列表按关键字段去重后追加 */
export function mergeProfileSupplement(
  current: UserProfile,
  parsed: ParsedResumeData,
): ProfileSupplementResult {
  const createId = () =>
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID()
      : `id-${Date.now()}-${Math.random().toString(16).slice(2)}`;

  const personalBefore = { ...(current.personal || ({} as PersonalInfo)) };
  const { personal, filledFields } = mergePersonalFillEmpty(
    personalBefore,
    parsed.personal,
  );

  const education = mergeUniqueItems<EducationInfo>(
    current.education || [],
    parsed.education as Array<Partial<EducationInfo>> | undefined,
    item => normalizeKey([item.school, item.major, item.degree, item.startDate]),
    createId,
  );

  const experience = mergeUniqueItems<ExperienceInfo>(
    current.experience || [],
    parsed.experience as Array<Partial<ExperienceInfo>> | undefined,
    item => normalizeKey([item.kind, item.company, item.position, item.startDate]),
    createId,
  );

  const projects = mergeUniqueItems<ProjectInfo>(
    current.projects || [],
    parsed.projects as Array<Partial<ProjectInfo>> | undefined,
    item => normalizeKey([item.name, item.role, item.startDate]),
    createId,
  );

  const awards = mergeUniqueItems<AwardInfo>(
    current.awards || [],
    parsed.awards as Array<Partial<AwardInfo>> | undefined,
    item => normalizeKey([item.name, item.date]),
    createId,
  );

  const languages = mergeUniqueItems<LanguageInfo>(
    current.languages || [],
    parsed.languages as Array<Partial<LanguageInfo>> | undefined,
    item => normalizeKey([item.language]),
    createId,
  );

  const socialAccounts = mergeUniqueItems<SocialAccountInfo>(
    current.socialAccounts || [],
    parsed.socialAccounts as Array<Partial<SocialAccountInfo>> | undefined,
    item => normalizeKey([item.platform, item.url]),
    createId,
  );

  const certifications = mergeUniqueItems<CertificationInfo>(
    current.certifications || [],
    parsed.certifications as Array<Partial<CertificationInfo>> | undefined,
    item => normalizeKey([item.name, item.date]),
    createId,
  );

  const skillSet = new Set((current.skills || []).map(s => s.trim().toLowerCase()).filter(Boolean));
  const skills = [...(current.skills || [])];
  const addedSkillNames: string[] = [];
  for (const skill of parsed.skills || []) {
    const trimmed = String(skill || '').trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (skillSet.has(key)) continue;
    skillSet.add(key);
    skills.push(trimmed);
    addedSkillNames.push(trimmed);
  }

  const previewItems: ProfileSupplementPreviewItem[] = [];

  for (const label of filledFields) {
    const fieldMap: Record<string, keyof PersonalInfo> = {
      姓名: 'name',
      性别: 'gender',
      出生日期: 'birthDate',
      手机: 'phone',
      邮箱: 'email',
      微信: 'wechat',
      身份证: 'idCard',
      政治面貌: 'politicalStatus',
      民族: 'ethnicity',
      籍贯: 'hometown',
      现居地: 'currentAddress',
      工作年限: 'workYears',
      期望工作地点: 'expectedLocation',
      预计入职时间: 'availableDate',
      自我评价: 'selfEvaluation',
    };
    const key = fieldMap[label];
    const value = key ? String(personal[key] || '') : '';
    previewItems.push({
      category: '基本信息',
      title: label,
      detail: value.length > 80 ? `${value.slice(0, 80)}…` : value,
    });
  }

  for (const item of education.added) {
    previewItems.push({
      category: '教育经历',
      title: item.school || '教育经历',
      detail: [item.degree, item.major, item.startDate && item.endDate ? `${item.startDate} ~ ${item.endDate}` : '']
        .filter(Boolean)
        .join(' · '),
    });
  }
  for (const item of experience.added) {
    previewItems.push({
      category: '实习/工作',
      title: item.company || '经历',
      detail: [item.kind === 'work' ? '工作' : '实习', item.position, item.startDate]
        .filter(Boolean)
        .join(' · '),
    });
  }
  for (const item of projects.added) {
    previewItems.push({
      category: '项目经历',
      title: item.name || '项目',
      detail: [item.role, item.link].filter(Boolean).join(' · '),
    });
  }
  for (const item of awards.added) {
    previewItems.push({
      category: '获奖',
      title: item.name || '奖项',
      detail: [item.date, item.description].filter(Boolean).join(' · '),
    });
  }
  for (const item of languages.added) {
    previewItems.push({
      category: '语言能力',
      title: item.language || '语言',
      detail: item.proficiency || '',
    });
  }
  for (const item of socialAccounts.added) {
    previewItems.push({
      category: '社交账号',
      title: item.platform || '账号',
      detail: item.url || '',
    });
  }
  for (const item of certifications.added) {
    previewItems.push({
      category: '证书',
      title: item.name || '证书',
      detail: [item.issuer, item.date].filter(Boolean).join(' · '),
    });
  }
  for (const skill of addedSkillNames) {
    previewItems.push({
      category: '技能',
      title: skill,
      detail: '',
    });
  }

  return {
    profile: {
      ...current,
      personal,
      education: education.items,
      experience: experience.items,
      projects: projects.items,
      awards: awards.items,
      languages: languages.items,
      socialAccounts: socialAccounts.items,
      certifications: certifications.items,
      skills,
      customInformation: current.customInformation || [],
      noWorkExperience: current.noWorkExperience ?? true,
      resume: current.resume,
    },
    summary: {
      filledPersonalFields: filledFields,
      addedEducation: education.added.length,
      addedExperience: experience.added.length,
      addedProjects: projects.added.length,
      addedAwards: awards.added.length,
      addedLanguages: languages.added.length,
      addedSocialAccounts: socialAccounts.added.length,
      addedCertifications: certifications.added.length,
      addedSkills: addedSkillNames.length,
    },
    previewItems,
  };
}

export function formatSupplementSummary(
  summary: ProfileSupplementSummary,
): string {
  const parts: string[] = [];
  if (summary.filledPersonalFields.length) {
    parts.push(`补全基本信息：${summary.filledPersonalFields.join('、')}`);
  }
  if (summary.addedEducation) parts.push(`新增教育 ${summary.addedEducation} 条`);
  if (summary.addedExperience) parts.push(`新增经历 ${summary.addedExperience} 条`);
  if (summary.addedProjects) parts.push(`新增项目 ${summary.addedProjects} 条`);
  if (summary.addedAwards) parts.push(`新增获奖 ${summary.addedAwards} 条`);
  if (summary.addedLanguages) parts.push(`新增语言 ${summary.addedLanguages} 条`);
  if (summary.addedSocialAccounts) parts.push(`新增社交账号 ${summary.addedSocialAccounts} 条`);
  if (summary.addedCertifications) parts.push(`新增证书 ${summary.addedCertifications} 条`);
  if (summary.addedSkills) parts.push(`新增技能 ${summary.addedSkills} 项`);
  return parts.length ? parts.join('；') : '未发现可补充的新内容（可能已存在或文本无有效信息）';
}
