import type { UserProfile } from '../../shared/types';

export interface GenerateAnswerPayload {
  questionText: string;
  context?: string;
  fieldMaxLength?: number;
  language?: 'zh' | 'en';
}

export interface MatchFieldsPayload {
  fields: Array<{
    index: number;
    name: string;
    id: string;
    placeholder: string;
    labelText: string;
    type: string;
  }>;
  domain: string;
}

export interface AIFillSectionPayload {
  requestId: string;
  section: string;
  fields: Array<{
    index: number;
    rowIndex: number;
    name: string;
    label: string;
    type: string;
    options: string[];
    context: string;
  }>;
  domain: string;
}

export interface AIFormReviewPayload {
  requestId: string;
  domain: string;
  fields: Array<{
    index: number;
    rowIndex: number;
    name: string;
    label: string;
    type: string;
    options: string[];
    context: string;
    currentValue: string;
    section: string;
  }>;
}

export function buildAnswerGenerationPrompt(
  payload: GenerateAnswerPayload,
  profile: UserProfile
): { system: string; user: string } {
  const profileSummary = buildProfileSummary(profile);

  const system = `你是一个求职顾问AI，帮助求职者生成高质量的网申回答。
要求：
- 基于候选人的真实背景信息来生成回答
- 语言风格自然、专业、有说服力
- 突出候选人的优势和与岗位的匹配度
- 回答长度适中，不超过字数限制
- 使用第一人称
- 如果问题是中文就用中文回答，英文就用英文回答`;

  const user = `候选人背景信息：
${profileSummary}

应聘上下文：${payload.context || '未知'}

问题：${payload.questionText}
${payload.fieldMaxLength ? `字数限制：${payload.fieldMaxLength}字以内` : ''}

请生成一段回答：`;

  return { system, user };
}

export function buildResumeParsingPrompt(rawText: string): { system: string; user: string } {
  const system = `你是简历解析专家。从给定的简历原文中提取结构化数据，输出严格的JSON格式。

输出格式要求：
{
  "personal": {
    "name": "姓名",
    "gender": "性别",
    "birthDate": "出生日期 (YYYY-MM-DD)",
    "phone": "手机号",
    "email": "邮箱",
    "wechat": "微信号",
    "politicalStatus": "政治面貌",
    "ethnicity": "民族",
    "hometown": "籍贯",
    "currentAddress": "现居地/所在地",
    "workYears": "工作年限（如应届/1/3）",
    "expectedLocation": "期望工作地点",
    "availableDate": "预计入职时间",
    "selfEvaluation": "自我评价/个人总结"
  },
  "education": [
    {
      "school": "学校名称",
      "college": "学院/院系",
      "educationType": "学历类型/学习形式（如统招全日制、统招非全日制、海外及港澳台、自考、其他）",
      "major": "专业",
      "degree": "学历(高中/专科/本科/硕士/博士)",
      "startDate": "YYYY-MM",
      "endDate": "YYYY-MM",
      "gpa": "GPA或绩点"
    }
  ],
  "experience": [
    {
      "kind": "internship 或 work",
      "company": "公司名称",
      "position": "职位",
      "startDate": "YYYY-MM",
      "endDate": "YYYY-MM",
      "description": "工作描述（含职责与可量化成果）"
    }
  ],
  "projects": [
    {
      "name": "项目名称",
      "role": "角色",
      "startDate": "YYYY-MM",
      "endDate": "YYYY-MM",
      "link": "项目链接/GitHub/官网",
      "description": "项目描述（含技术要点与结果）",
      "technologies": "使用技术"
    }
  ],
  "awards": [
    {
      "name": "获奖名称",
      "date": "获奖时间",
      "description": "奖项说明"
    }
  ],
  "languages": [
    {
      "language": "语言",
      "proficiency": "精通程度（如 CET-6 / 熟练 / 精通）"
    }
  ],
  "socialAccounts": [
    {
      "platform": "平台（如 GitHub）",
      "url": "链接或 ID"
    }
  ],
  "certifications": [
    {
      "name": "证书名称",
      "issuer": "颁发机构",
      "date": "获得时间",
      "credentialId": "证书编号"
    }
  ],
  "skills": ["技能1", "技能2"]
}

规则：
- 只输出JSON，不要其他文字
- 缺失的字段填空字符串""
- 日期统一为YYYY-MM格式
- 教育/工作经历按时间倒序排列
- 正式工作填 kind=work，实习填 kind=internship`;

  const user = `请解析以下简历：

${rawText}`;

  return { system, user };
}

/** 从粘贴的不完整文本（如仅获奖、语言）中提取可补充的结构化资料 */
export function buildSupplementParsingPrompt(rawText: string): { system: string; user: string } {
  const { system } = buildResumeParsingPrompt('');
  const supplementSystem = `${system}

额外说明：
- 输入可能只是网申某一段信息的复制文本，不必要求完整简历
- 能识别多少提取多少；完全没有的字段填空字符串或空数组
- 不要编造原文没有的内容`;

  const user = `请从以下粘贴文本中提取可补充的求职资料：

${rawText}`;

  return { system: supplementSystem, user };
}

export function buildFieldMatchingPrompt(
  fields: MatchFieldsPayload['fields']
): { system: string; user: string } {
  const fieldTypes = [
    'name', 'gender', 'birthDate', 'phone', 'email', 'wechat', 'idCard',
    'selfEvaluation', 'school', 'college', 'educationType', 'major', 'degree', 'gpa', 'educationStartDate', 'graduationDate',
    'company', 'position', 'startDate', 'endDate', 'description', 'skills',
  ];

  const system = `你是一个表单字段分类器。给定表单字段的属性信息，判断每个字段属于哪种类型。

可选的字段类型有：${fieldTypes.join(', ')}

如果无法判断，标记为 "unknown"。
返回JSON格式：{ "字段index": "fieldType", ... }
只返回JSON，不要其他内容。`;

  const fieldsDescription = fields.map(f =>
    `[${f.index}] name="${f.name}" id="${f.id}" placeholder="${f.placeholder}" label="${f.labelText}" type="${f.type}"`
  ).join('\n');

  const user = `请分析以下表单字段：\n${fieldsDescription}`;

  return { system, user };
}

export function buildSectionFillPrompt(
  payload: AIFillSectionPayload,
  profile: UserProfile
): { system: string; user: string } {
  const system = `你是网申表单补填助手。根据候选人已有资料，为当前模块仍为空的字段选择对应值。

严格规则：
- 只能使用候选人资料中明确存在的信息，不得编造学校、公司、日期、证件、成绩或经历
- rowIndex 从 0 开始，教育/实习/项目字段必须优先匹配资料中相同序号的记录
- 如果字段提供 options，返回值必须与其中一个选项完全一致
- 无法确定时返回空字符串
- 日期使用 YYYY-MM
- 只返回严格 JSON，格式为 {"字段index": "值"}，不要解释、不要 Markdown`;

  const user = `网站：${payload.domain}
模块：${payload.section}

候选人已有资料：
${JSON.stringify(slimProfileForPrompt(profile), null, 2)}

待补填字段：
${JSON.stringify(payload.fields, null, 2)}

请返回字段 index 到填写值的 JSON 映射。`;

  return { system, user };
}

export function buildAfterFillReviewPrompt(
  payload: AIFormReviewPayload,
  profile: UserProfile
): { system: string; user: string } {
  const system = `你是网申表单复核助手。规则填充刚完成，请根据候选人资料做两件事：
1) 补漏：currentValue 为空的字段，若资料里有对应信息则给出应填值
2) 纠错：currentValue 已有内容，但明显与资料不符、填错模块、或与标签语义明显不匹配时，给出正确值

严格规则：
- 只能使用候选人资料中明确存在的信息，不得编造
- 已经正确的字段不要返回（省略该 index）
- 资料中没有依据、或无法判断时，不要返回该字段
- 纠错必须保守：仅在有充分把握时才改；模糊时保持原值（省略）
- 游戏经历、花名、内推码、作品链接等无关字段不要填
- rowIndex 从 0 开始，多条教育/实习/项目优先对齐相同序号记录
- 若提供 options，返回值必须与其中一个选项完全一致
- 日期优先 YYYY-MM 或与页面常见格式一致
- 只返回严格 JSON：{"字段index": "新值"}，不要解释、不要 Markdown`;

  const user = `网站：${payload.domain}

候选人已有资料：
${JSON.stringify(slimProfileForPrompt(profile), null, 2)}

待复核字段（含当前值）：
${JSON.stringify(payload.fields, null, 2)}

请返回需要写入的字段映射。`;

  return { system, user };
}

/** 去掉简历 base64 等大字段，避免一次补填/复核把几十万 token 塞进请求。 */
function slimProfileForPrompt(profile: UserProfile): Record<string, unknown> {
  const truncate = (text: string | undefined, max = 800) => {
    const value = (text || '').trim();
    if (value.length <= max) return value;
    return `${value.slice(0, max)}…`;
  };

  return {
    personal: {
      ...profile.personal,
      selfEvaluation: truncate(profile.personal?.selfEvaluation, 600),
    },
    education: profile.education,
    experience: (profile.experience || []).map(item => ({
      ...item,
      description: truncate(item.description, 500),
    })),
    projects: (profile.projects || []).map(item => ({
      ...item,
      description: truncate(item.description, 500),
    })),
    awards: profile.awards,
    languages: profile.languages,
    socialAccounts: profile.socialAccounts,
    customInformation: (profile.customInformation || []).map(item => ({
      ...item,
      content: truncate(item.content, 400),
    })),
    skills: profile.skills,
    certifications: profile.certifications,
    noWorkExperience: profile.noWorkExperience,
    resume: profile.resume
      ? {
          fileName: profile.resume.fileName,
          fileType: profile.resume.fileType,
          // 故意不传 fileData（base64），否则请求体会膨胀到数 MB
        }
      : undefined,
  };
}

function buildProfileSummary(profile: UserProfile): string {
  const parts: string[] = [];

  if (profile.personal.name) parts.push(`姓名：${profile.personal.name}`);
  if (profile.personal.selfEvaluation) {
    parts.push(`自我评价：${profile.personal.selfEvaluation}`);
  }

  if (profile.education.length > 0) {
    const edu = profile.education[0];
    parts.push(`教育：${edu.school} ${edu.major} ${edu.degree}`);
  }

  if (profile.experience.length > 0) {
    parts.push('工作经历：');
    for (const exp of profile.experience.slice(0, 3)) {
      parts.push(`- ${exp.company} | ${exp.position} | ${exp.description || ''}`);
    }
  }

  if (profile.projects.length > 0) {
    parts.push('项目经历：');
    for (const proj of profile.projects.slice(0, 3)) {
      parts.push(
        `- ${proj.name} | ${proj.role}${proj.link ? ` | ${proj.link}` : ''} | ${proj.description || ''}`
      );
    }
  }

  if ((profile.awards || []).length > 0) {
    parts.push(`获奖：${profile.awards.slice(0, 5).map(a => a.name).join('；')}`);
  }

  if ((profile.languages || []).length > 0) {
    parts.push(
      `语言：${profile.languages
        .map(l => `${l.language}${l.proficiency ? `(${l.proficiency})` : ''}`)
        .join('、')}`
    );
  }

  if (profile.skills.length > 0) {
    parts.push(`技能：${profile.skills.join(', ')}`);
  }

  return parts.join('\n');
}
