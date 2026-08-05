export interface SiteHint {
  /** hostname 子串匹配，如 "mihoyo" / "mokahr" */
  hostIncludes: string[];
  sectionAliases?: Partial<
    Record<'education' | 'experience' | 'work' | 'projects' | 'awards' | 'languages', string[]>
  >;
  addButtonTexts?: string[];
  dateFormatHint?: 'YYYY-MM' | 'YYYY-MM-DD' | 'YYYY/MM/DD';
}

const SITE_HINTS: SiteHint[] = [
  {
    hostIncludes: ['mihoyo', 'mihayo'],
    sectionAliases: {
      education: ['教育背景', '教育经历'],
      experience: ['实习经历'],
      projects: ['项目经历', '项目经验'],
    },
    addButtonTexts: ['+', '添加', '+ 实习经历', '+ 教育背景'],
    dateFormatHint: 'YYYY-MM',
  },
  {
    hostIncludes: ['mokahr', 'moka'],
    sectionAliases: {
      education: ['教育经历', '教育背景'],
      experience: ['实习经历', '工作经历'],
    },
    addButtonTexts: ['添加', '新增', '+'],
    dateFormatHint: 'YYYY-MM',
  },
  {
    hostIncludes: ['beisen', 'italent'],
    sectionAliases: {
      education: ['教育经历'],
      experience: ['工作经历', '实习经历'],
    },
    addButtonTexts: ['添加', '新增'],
    dateFormatHint: 'YYYY-MM-DD',
  },
  {
    hostIncludes: ['feishu', 'larkoffice', 'bytedance'],
    sectionAliases: {
      education: ['教育经历', '教育背景'],
      experience: ['实习经历', '工作经历'],
    },
    addButtonTexts: ['添加', '+'],
    dateFormatHint: 'YYYY-MM',
  },
];

export function getSiteHint(hostname = location.hostname): SiteHint | null {
  const host = hostname.toLowerCase();
  return (
    SITE_HINTS.find(hint => hint.hostIncludes.some(part => host.includes(part.toLowerCase()))) ||
    null
  );
}

export function getSectionKeywords(
  section: string,
  fallback: string[]
): string[] {
  const hint = getSiteHint();
  const aliases =
    hint?.sectionAliases?.[
      section as keyof NonNullable<SiteHint['sectionAliases']>
    ];
  if (!aliases?.length) return fallback;
  return Array.from(new Set([...aliases, ...fallback]));
}

export function getAddButtonExtraTexts(): string[] {
  const fromSite = getSiteHint()?.addButtonTexts || [];
  return Array.from(new Set(['+', '添加', '+添加', '新增', ...fromSite]));
}

/** 资料统一存 YYYY-MM-DD；填写时按站点裁成年月或保留日 */
export function formatDateForSite(value?: string | null): string {
  const raw = (value || '').trim();
  if (!raw) return '';
  if (/至今|现在|随时|present|current|now/i.test(raw)) return raw;

  const match = raw.match(/(\d{4})\D+(\d{1,2})(?:\D+(\d{1,2}))?/);
  if (!match) return raw;

  const year = match[1];
  const month = String(Number(match[2])).padStart(2, '0');
  const day = match[3] ? String(Number(match[3])).padStart(2, '0') : '01';
  const hint = getSiteHint()?.dateFormatHint || 'YYYY-MM-DD';

  if (hint === 'YYYY-MM') return `${year}-${month}`;
  if (hint === 'YYYY/MM/DD') return `${year}/${month}/${day}`;
  return `${year}-${month}-${day}`;
}
