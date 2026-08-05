// 用户资料数据模型
export interface UserProfile {
  personal: PersonalInfo;
  education: EducationInfo[];
  experience: ExperienceInfo[];
  projects: ProjectInfo[];
  awards: AwardInfo[];
  languages: LanguageInfo[];
  socialAccounts: SocialAccountInfo[];
  customInformation: CustomInformation[];
  skills: string[];
  certifications: CertificationInfo[];
  /** 勾选「没有工作经历」时使用，不影响实习经历 */
  noWorkExperience?: boolean;
  resume?: ResumeInfo;
}

export interface CustomInformation {
  id: string;
  name: string;
  content: string;
}

export interface PersonalInfo {
  name: string;
  gender: string;
  birthDate: string;
  phone: string;
  email: string;
  wechat?: string;
  idCard?: string;
  politicalStatus?: string;
  ethnicity?: string;
  hometown?: string;
  currentAddress?: string;
  /** 工作年限，如 应届 / 1 / 3 */
  workYears?: string;
  /** 期望工作地点 */
  expectedLocation?: string;
  /** 预计入职时间 */
  availableDate?: string;
  selfEvaluation?: string;
}

export interface EducationInfo {
  id: string;
  school: string;
  college?: string;
  educationType?: string;
  major: string;
  degree: string;
  startDate: string;
  endDate: string;
  gpa?: string;
  ranking?: string;
}

export interface ExperienceInfo {
  id: string;
  /** work=正式工作经历，internship=实习经历 */
  kind?: 'work' | 'internship';
  company: string;
  position: string;
  startDate: string;
  endDate: string;
  description: string;
  achievements?: string;
}

export interface ProjectInfo {
  id: string;
  name: string;
  role: string;
  startDate: string;
  endDate: string;
  description: string;
  /** @deprecated 已并入 description，仅兼容旧数据 */
  achievements?: string;
  technologies?: string;
  /** 项目链接 / Demo / GitHub */
  link?: string;
}

export interface AwardInfo {
  id: string;
  name: string;
  date: string;
  description?: string;
}

export interface LanguageInfo {
  id: string;
  language: string;
  proficiency: string;
}

export interface SocialAccountInfo {
  id: string;
  platform: string;
  url: string;
}

export interface CertificationInfo {
  id: string;
  name: string;
  issuer: string;
  date: string;
  credentialId?: string;
}

export interface ResumeInfo {
  fileName: string;
  fileData: string; // Base64编码
  fileType: string;
  parsedText?: string;
  uploadDate: string;
}

import type { LLMConfig } from '../services/llm/types';

export type SettingsData = Record<string, unknown>;

export interface BackupData {
  userProfile: UserProfile | null;
  llmConfig: LLMConfig | null;
  settings: SettingsData | null;
}

export interface BackupDocumentV1 {
  schemaVersion: 1;
  exportedAt: string;
  source: {
    extensionVersion: string;
  };
  data: BackupData;
}

export type BackupDocument = BackupDocumentV1;

export type BackupErrorCode =
  | 'FILE_TOO_LARGE'
  | 'INVALID_JSON'
  | 'INVALID_ROOT'
  | 'MISSING_SCHEMA_VERSION'
  | 'INVALID_SCHEMA_VERSION'
  | 'UNSUPPORTED_FUTURE_VERSION'
  | 'UNSUPPORTED_OLD_VERSION'
  | 'INVALID_EXPORTED_AT'
  | 'INVALID_SOURCE'
  | 'INVALID_DATA'
  | 'INVALID_USER_PROFILE'
  | 'INVALID_LLM_CONFIG'
  | 'INVALID_SETTINGS';

export interface BackupParseError {
  code: BackupErrorCode;
  message: string;
}

export type BackupParseResult =
  | { success: true; document: BackupDocument }
  | { success: false; error: BackupParseError };

export interface BackupSummary {
  schemaVersion: number;
  exportedAt: string;
  extensionVersion: string;
  hasUserProfile: boolean;
  hasResumeFile: boolean;
  hasLLMConfig: boolean;
  hasApiKey: boolean;
}

export interface LocalSaveResult {
  localSaved: true;
}

export type FocusedFieldFailureReason =
  | 'NO_ACTIVE_TAB'
  | 'NO_CONTENT_SCRIPT'
  | 'NO_FOCUSED_FIELD'
  | 'FIELD_DETACHED'
  | 'FIELD_NOT_WRITABLE'
  | 'VALUE_REJECTED'
  | 'RESTRICTED_PAGE';

export interface FocusedFieldWriteResult {
  written: boolean;
  reason?: FocusedFieldFailureReason;
}

// 消息类型定义
export type Message =
  | { type: 'GET_USER_PROFILE'; payload?: null }
  | { type: 'SAVE_USER_PROFILE'; payload: UserProfile }
  | {
      type: 'PARSE_RESUME';
      payload: {
        file: string;
        fileType: string;
        fileName: string;
        /** 设置页等有 DOM 的环境预先抽出的正文；Service Worker 无 window，PDF 必须在此侧解析 */
        rawText?: string;
      };
    }
  | { type: 'CLEAR_RESUME_FILE'; payload?: null }
  /** 粘贴文本 AI 识别预览（不写入资料） */
  | { type: 'PREVIEW_PROFILE_SUPPLEMENT_FROM_TEXT'; payload: { text: string } }
  /** 确认后将预览的解析结果合并写入资料 */
  | { type: 'APPLY_PROFILE_SUPPLEMENT'; payload: { parsed: ParsedResumeData } }
  | { type: 'FILL_FORM'; payload?: { mode?: 'full' | 'incremental' } | null }
  | { type: 'DETECT_FIELDS'; payload?: null }
  | { type: 'SCROLL_NEXT_UNFILLED'; payload?: null }
  | { type: 'GET_FILL_SUMMARY'; payload?: null }
  | { type: 'START_AI_REGION_FILL'; payload?: null }
  | { type: 'WRITE_FOCUSED_FIELD'; payload: { tabId: number; value: string } }
  | { type: 'APPLY_FOCUSED_FIELD'; payload: { value: string } }
  | { type: 'GET_RESUME_DATA'; payload?: null }
  | { type: 'GENERATE_ANSWER'; payload: { questionText: string; context?: string; fieldMaxLength?: number; language?: 'zh' | 'en' } }
  | { type: 'MATCH_FIELDS_LLM'; payload: { fields: Array<{ index: number; name: string; id: string; placeholder: string; labelText: string; type: string }>; domain: string } }
  | {
      type: 'AI_FILL_SECTION';
      payload: {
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
      };
    }
  | {
      type: 'AI_REVIEW_AFTER_FILL';
      payload: {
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
      };
    }
  | { type: 'CANCEL_AI_FILL'; payload: { requestId: string } }
  | { type: 'GET_LLM_CONFIG'; payload?: null }
  | { type: 'SAVE_LLM_CONFIG'; payload: LLMConfig }
  | { type: 'TEST_LLM_CONNECTION'; payload?: LLMConfig | null }
  | { type: 'EXPORT_BACKUP'; payload?: null }
  | { type: 'PREVIEW_BACKUP_IMPORT'; payload: { json: string } }
  | { type: 'IMPORT_BACKUP'; payload: { json: string } }
  | { type: 'CLEAR_USER_PROFILE'; payload?: null };

export interface MessageResponse<T = any> {
  success: boolean;
  data?: T;
  error?: string;
}

/** 单字段填充结果状态（对齐牛客式可观测反馈） */
export type FillFieldStatus =
  | 'success'
  | 'skipped'
  | 'unmatched'
  | 'emptyValue'
  | 'error';

export type ControlKind =
  | 'native-select'
  | 'ud-select'
  | 'ant-select'
  | 'el-select'
  | 'generic-select'
  | 'ant-date'
  | 'el-date'
  | 'ud-date'
  | 'calendar-date'
  | 'choice'
  | 'input'
  | 'unknown';

export interface FillFieldResult {
  status: FillFieldStatus;
  fieldType: string;
  label: string;
  reason?: string;
  expectedValue?: string;
  actualValue?: string;
  controlKind?: ControlKind;
  /** 运行时挂载，供高亮/跳转；不跨进程序列化 */
  element?: HTMLElement;
}

export interface FillFormSummary {
  total: number;
  success: number;
  skipped: number;
  unmatched: number;
  emptyValue: number;
  error: number;
  results: FillFieldResult[];
}

// 表单字段检测结果
export interface DetectedField {
  /** 原生 input/select，或自定义 combobox/日期触发器节点 */
  element: HTMLElement;
  fieldType: string;
  confidence: number;
  value?: string;
  controlKind?: ControlKind;
}

// 字段类型枚举
export enum FieldType {
  NAME = 'name',
  GENDER = 'gender',
  BIRTH_DATE = 'birthDate',
  PHONE = 'phone',
  EMAIL = 'email',
  WECHAT = 'wechat',
  ID_CARD = 'idCard',
  WORK_YEARS = 'workYears',
  EXPECTED_LOCATION = 'expectedLocation',
  AVAILABLE_DATE = 'availableDate',
  CURRENT_ADDRESS = 'currentAddress',
  SCHOOL = 'school',
  COLLEGE = 'college',
  EDUCATION_TYPE = 'educationType',
  MAJOR = 'major',
  DEGREE = 'degree',
  GPA = 'gpa',
  SELF_EVALUATION = 'selfEvaluation',
  EDUCATION_START_DATE = 'educationStartDate',
  GRADUATION_DATE = 'graduationDate',
  COMPANY = 'company',
  POSITION = 'position',
  START_DATE = 'startDate',
  END_DATE = 'endDate',
  DESCRIPTION = 'description',
  PROJECT_NAME = 'projectName',
  PROJECT_ROLE = 'projectRole',
  PROJECT_LINK = 'projectLink',
  AWARD_NAME = 'awardName',
  AWARD_DATE = 'awardDate',
  LANGUAGE = 'language',
  LANGUAGE_LEVEL = 'languageLevel',
  SKILLS = 'skills',
  RESUME_FILE = 'resumeFile',
  UNKNOWN = 'unknown'
}

// 简历解析结果
export interface ParsedResumeData {
  personal?: Partial<PersonalInfo>;
  education?: Partial<EducationInfo>[];
  experience?: Partial<ExperienceInfo>[];
  projects?: Partial<ProjectInfo>[];
  awards?: Partial<AwardInfo>[];
  languages?: Partial<LanguageInfo>[];
  socialAccounts?: Partial<SocialAccountInfo>[];
  certifications?: Partial<CertificationInfo>[];
  skills?: string[];
  rawText: string;
}
