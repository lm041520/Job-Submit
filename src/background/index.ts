import type {
  FocusedFieldWriteResult,
  Message,
  MessageResponse,
  UserProfile,
  ParsedResumeData,
} from '../shared/types';
import { StorageService } from '../shared/storage';
import {
  createBackupDocument,
  createBackupSummary,
  parseAndValidateBackup,
  serializeBackup,
} from '../shared/backup';
import { parseResume, isStructuredType, parseStructuredResume } from '../parsers';
import { NLPHelper } from '../utils/nlpHelper';
import { LLMService } from '../services/llm/llmService';
import {
  buildAnswerGenerationPrompt,
  buildAfterFillReviewPrompt,
  buildFieldMatchingPrompt,
  buildResumeParsingPrompt,
  buildSectionFillPrompt,
  buildSupplementParsingPrompt,
} from '../services/llm/prompts';
import type { AIFillSectionPayload, AIFormReviewPayload } from '../services/llm/prompts';
import type { LLMConfig } from '../services/llm/types';
import {
  formatSupplementSummary,
  mergeProfileSupplement,
} from '../shared/profileMerge';

// Background Service Worker 入口
console.log('Background service worker started');

const aiFillControllers = new Map<string, AbortController>();

// 监听消息
chrome.runtime.onMessage.addListener(
  (
    message: Message,
    sender: chrome.runtime.MessageSender,
    sendResponse: (response: MessageResponse) => void
  ) => {
    // 处理异步消息
    handleMessage(message, sender)
      .then(sendResponse)
      .catch((error) => {
        console.error('Message handler error:', error);
        sendResponse({
          success: false,
          error: error instanceof Error ? error.message : 'Unknown error'
        });
      });

    // 返回 true 表示异步响应
    return true;
  }
);

// 处理消息
async function handleMessage(
  message: Message,
  _sender: chrome.runtime.MessageSender
): Promise<MessageResponse> {
  switch (message.type) {
    case 'GET_USER_PROFILE':
      return await handleGetUserProfile();

    case 'SAVE_USER_PROFILE':
      return await handleSaveUserProfile(message.payload);

    case 'PARSE_RESUME':
      return await handleParseResume(
        message.payload.file,
        message.payload.fileType,
        message.payload.fileName,
        message.payload.rawText
      );

    case 'CLEAR_RESUME_FILE':
      return await handleClearResumeFile();

    case 'PREVIEW_PROFILE_SUPPLEMENT_FROM_TEXT':
      return await handlePreviewProfileSupplementFromText(message.payload.text);

    case 'APPLY_PROFILE_SUPPLEMENT':
      return await handleApplyProfileSupplement(message.payload.parsed);

    case 'GET_RESUME_DATA':
      return await handleGetResumeData();

    case 'GENERATE_ANSWER':
      return await handleGenerateAnswer(message.payload);

    case 'MATCH_FIELDS_LLM':
      return await handleMatchFieldsLLM(message.payload);

    case 'AI_FILL_SECTION':
      return await handleAIFillSection(message.payload);

    case 'AI_REVIEW_AFTER_FILL':
      return await handleAIReviewAfterFill(message.payload);

    case 'CANCEL_AI_FILL':
      return handleCancelAIFill(message.payload.requestId);

    case 'WRITE_FOCUSED_FIELD':
      return await handleWriteFocusedField(message.payload.tabId, message.payload.value);

    case 'GET_LLM_CONFIG':
      return await handleGetLLMConfig();

    case 'SAVE_LLM_CONFIG':
      return await handleSaveLLMConfig(message.payload);

    case 'TEST_LLM_CONNECTION':
      return await handleTestConnection(message.payload);

    case 'EXPORT_BACKUP':
      return await handleExportBackup();

    case 'PREVIEW_BACKUP_IMPORT':
      return handlePreviewBackup(message.payload.json);

    case 'IMPORT_BACKUP':
      return await handleImportBackup(message.payload.json);

    case 'CLEAR_USER_PROFILE':
      return await handleClearUserProfile();

    default:
      return {
        success: false,
        error: 'Unknown message type'
      };
  }
}

async function handleWriteFocusedField(
  tabId: number,
  value: string
): Promise<MessageResponse<FocusedFieldWriteResult>> {
  try {
    const tab = await chrome.tabs.get(tabId);
    if (!tab.id) {
      return { success: true, data: { written: false, reason: 'NO_ACTIVE_TAB' } };
    }

    const url = tab.url || '';
    if (isRestrictedPage(url)) {
      return { success: true, data: { written: false, reason: 'RESTRICTED_PAGE' } };
    }

    const response = await chrome.tabs.sendMessage(tabId, {
      type: 'APPLY_FOCUSED_FIELD',
      payload: { value },
    } satisfies Message) as MessageResponse<FocusedFieldWriteResult>;

    return response;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const reason = /Receiving end does not exist|Could not establish connection/i.test(message)
      ? 'NO_CONTENT_SCRIPT'
      : 'NO_ACTIVE_TAB';
    return { success: true, data: { written: false, reason } };
  }
}

function isRestrictedPage(url: string): boolean {
  return (
    /^(chrome|edge|about|chrome-extension|edge-extension):\/\//i.test(url) ||
    /^https:\/\/chromewebstore\.google\.com\//i.test(url) ||
    /^https:\/\/microsoftedge\.microsoft\.com\/addons\//i.test(url)
  );
}

async function handleAIFillSection(
  payload: AIFillSectionPayload
): Promise<MessageResponse<Record<string, string>>> {
  const controller = new AbortController();
  aiFillControllers.set(payload.requestId, controller);

  try {
    const config = await StorageService.getLLMConfig();
    if (!config?.apiKey) {
      return { success: false, error: '请先在设置中配置 AI 服务' };
    }

    const profile = await StorageService.getUserProfile();
    if (!profile) {
      return { success: false, error: '请先保存个人资料' };
    }

    const llm = new LLMService(config);
    const { system, user } = buildSectionFillPrompt(payload, profile);
    // 推理模型思考阶段也吃 max_tokens，复核/补填需远大于普通 JSON 输出
    const result = await llm.chat([
      { role: 'system', content: system },
      { role: 'user', content: user },
    ], controller.signal, {
      maxTokens: Math.max(config.maxTokens ?? 0, 131072),
      temperature: 0.2,
    });

    let jsonStr = result.content.trim();
    if (jsonStr.startsWith('```')) {
      jsonStr = jsonStr.replace(/^```(?:json)?\n?/, '').replace(/\n?```$/, '');
    }
    const rawMappings = JSON.parse(jsonStr) as Record<string, unknown>;
    const validFields = new Map(payload.fields.map(field => [String(field.index), field]));
    const mappings: Record<string, string> = {};

    for (const [index, rawValue] of Object.entries(rawMappings)) {
      const field = validFields.get(index);
      if (!field || typeof rawValue !== 'string') continue;

      const value = rawValue.trim();
      if (!value) continue;
      if (field.options.length > 0 && !field.options.includes(value)) continue;
      mappings[index] = value;
    }

    return { success: true, data: mappings };
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      return { success: false, error: 'AI 补填已终止' };
    }
    return {
      success: false,
      error: error instanceof Error ? error.message : 'AI 补填失败',
    };
  } finally {
    aiFillControllers.delete(payload.requestId);
  }
}

async function handleAIReviewAfterFill(
  payload: AIFormReviewPayload
): Promise<MessageResponse<Record<string, string>>> {
  const controller = new AbortController();
  aiFillControllers.set(payload.requestId, controller);

  try {
    const config = await StorageService.getLLMConfig();
    if (!config?.apiKey) {
      return { success: false, error: '请先在设置中配置 AI 服务' };
    }
    if (config.postFillAiReview === false) {
      return { success: true, data: {} };
    }

    const profile = await StorageService.getUserProfile();
    if (!profile) {
      return { success: false, error: '请先保存个人资料' };
    }

    const llm = new LLMService(config);
    const { system, user } = buildAfterFillReviewPrompt(payload, profile);
    // 推理模型思考阶段也吃 max_tokens；过小会导致正文被截断为空
    const result = await llm.chat([
      { role: 'system', content: system },
      { role: 'user', content: user },
    ], controller.signal, {
      maxTokens: Math.max(config.maxTokens ?? 0, 131072),
      temperature: 0.2,
    });

    let jsonStr = result.content.trim();
    if (jsonStr.startsWith('```')) {
      jsonStr = jsonStr.replace(/^```(?:json)?\n?/, '').replace(/\n?```$/, '');
    }
    const rawMappings = JSON.parse(jsonStr) as Record<string, unknown>;
    const validFields = new Map(payload.fields.map(field => [String(field.index), field]));
    const mappings: Record<string, string> = {};

    for (const [index, rawValue] of Object.entries(rawMappings)) {
      const field = validFields.get(index);
      if (!field || typeof rawValue !== 'string') continue;

      const value = rawValue.trim();
      if (!value) continue;
      if (field.options.length > 0 && !field.options.includes(value)) continue;
      // 与当前值相同则无需写入
      if (value === field.currentValue.trim()) continue;
      mappings[index] = value;
    }

    return { success: true, data: mappings };
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      return { success: false, error: 'AI 复核已终止' };
    }
    return {
      success: false,
      error: error instanceof Error ? error.message : 'AI 复核失败',
    };
  } finally {
    aiFillControllers.delete(payload.requestId);
  }
}

function handleCancelAIFill(requestId: string): MessageResponse {
  const controller = aiFillControllers.get(requestId);
  if (!controller) {
    return { success: true, data: { cancelled: false } };
  }

  controller.abort();
  aiFillControllers.delete(requestId);
  return { success: true, data: { cancelled: true } };
}

// 获取用户资料
async function handleGetUserProfile(): Promise<MessageResponse<UserProfile>> {
  try {
    const profile = await StorageService.getUserProfile();
    return {
      success: true,
      data: profile || undefined
    };
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Failed to get user profile'
    };
  }
}

// 保存用户资料
async function handleSaveUserProfile(
  profile: UserProfile
): Promise<MessageResponse> {
  try {
    const success = await StorageService.saveUserProfile(profile);
    return {
      success,
      data: success ? { localSaved: true } : undefined,
      error: success ? undefined : 'Failed to save user profile'
    };
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Failed to save user profile'
    };
  }
}

// 解析简历
async function handleParseResume(
  fileData: string,
  fileType: string,
  fileName: string,
  preextractedText?: string
): Promise<MessageResponse> {
  try {
    // PDF.js 依赖 window，不能在 Service Worker 里抽文本；优先使用设置页预解析结果
    const normalizedType = fileType.toLowerCase().replace('.', '');
    let rawText = preextractedText?.trim() || '';
    if (!rawText) {
      if (normalizedType === 'pdf') {
        return {
          success: false,
          error:
            'PDF 需在设置页本地解析（后台无 window）。请重新加载扩展后，在「简历上传」中再次选择文件。',
        };
      }
      rawText = await parseResume(fileData, fileType);
    }

    let parsedData: ParsedResumeData;
    let parseMethod: 'json' | 'llm' | 'regex' = 'regex';
    let llmError: string | undefined;
    let aiConfigured = false;

    if (isStructuredType(fileType)) {
      // JSON 简历本身已结构化，直接映射，避免 LLM 二次推断带来的误差
      parsedData = parseStructuredResume(rawText);
      parseMethod = 'json';
    } else {
      const llmConfig = await StorageService.getLLMConfig();
      const apiKey = llmConfig?.apiKey?.trim();
      aiConfigured = Boolean(apiKey);
      if (apiKey && llmConfig) {
        try {
          parsedData = await parseResumeWithLLM(rawText, {
            ...llmConfig,
            apiKey,
            // 简历结构化需要更稳、更长的输出；推理模型思考也占额度，尽量贴近常见模型上限
            temperature: 0.1,
            maxTokens: Math.max(llmConfig.maxTokens ?? 0, 131072),
          });
          parseMethod = 'llm';
        } catch (error) {
          llmError = error instanceof Error ? error.message : String(error);
          console.warn('LLM resume parsing failed, falling back to regex:', error);
          parsedData = NLPHelper.parseResumeText(rawText, fileName);
          parseMethod = 'regex';
        }
      } else {
        parsedData = NLPHelper.parseResumeText(rawText, fileName);
        parseMethod = 'regex';
      }
    }

    const currentProfile = await StorageService.getUserProfile();

    const updatedProfile: UserProfile = {
      personal: {
        ...(currentProfile?.personal || {}),
        ...(parsedData.personal || {})
      } as any,
      education: (parsedData.education || currentProfile?.education || []) as any,
      experience: (parsedData.experience || currentProfile?.experience || []) as any,
      projects: (parsedData.projects || currentProfile?.projects || []) as any,
      awards: (parsedData.awards || currentProfile?.awards || []) as any,
      languages: (parsedData.languages || currentProfile?.languages || []) as any,
      socialAccounts: (parsedData.socialAccounts || currentProfile?.socialAccounts || []) as any,
      customInformation: currentProfile?.customInformation || [],
      skills: parsedData.skills || currentProfile?.skills || [],
      certifications: (parsedData.certifications || currentProfile?.certifications || []) as any,
      noWorkExperience: currentProfile?.noWorkExperience ?? true,
      resume: {
        fileName,
        fileData,
        fileType,
        parsedText: rawText,
        uploadDate: new Date().toISOString()
      }
    };

    const saved = await StorageService.saveUserProfile(updatedProfile);
    if (!saved) {
      return { success: false, error: '简历已解析，但保存个人信息失败' };
    }
    
    return {
      success: true,
      data: {
        parsedData,
        rawText,
        parseMethod,
        usedAI: parseMethod === 'llm',
        llmError,
        aiConfigured,
      }
    };
  } catch (error) {
    console.error('Resume parsing error:', error);
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Failed to parse resume'
    };
  }
}

// 获取简历数据
async function handleGetResumeData(): Promise<MessageResponse> {
  try {
    const profile = await StorageService.getUserProfile();
    return {
      success: true,
      data: profile?.resume || null
    };
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Failed to get resume data'
    };
  }
}

/** 仅删除已上传的简历原文件，保留个人信息/教育/经历等资料 */
async function handleClearResumeFile(): Promise<MessageResponse> {
  try {
    const currentProfile = await StorageService.getUserProfile();
    if (!currentProfile) {
      return { success: true, data: { cleared: false } };
    }

    if (!currentProfile.resume) {
      return { success: true, data: { cleared: false } };
    }

    const { resume: _removed, ...rest } = currentProfile;
    const saved = await StorageService.saveUserProfile(rest as UserProfile);
    if (!saved) {
      return { success: false, error: '删除简历文件失败' };
    }
    
    return { success: true, data: { cleared: true } };
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Failed to clear resume file',
    };
  }
}

/** 将 LLM JSON 规范成 ParsedResumeData */
function normalizeParsedSupplement(
  parsedJson: Record<string, any>,
  rawText: string,
): ParsedResumeData {
  return {
    personal: parsedJson.personal,
    education: (parsedJson.education || []).map((e: any, i: number) => ({
      id: `edu-${i}`,
      ...e,
    })),
    experience: (parsedJson.experience || []).map((e: any, i: number) => ({
      id: `exp-${i}`,
      kind: e.kind === 'work' ? 'work' : 'internship',
      ...e,
    })),
    projects: (parsedJson.projects || []).map((p: any, i: number) => ({
      id: `proj-${i}`,
      ...p,
    })),
    awards: (parsedJson.awards || []).map((a: any, i: number) => ({
      id: `award-${i}`,
      ...a,
    })),
    languages: (parsedJson.languages || []).map((l: any, i: number) => ({
      id: `lang-${i}`,
      ...l,
    })),
    socialAccounts: (parsedJson.socialAccounts || []).map((s: any, i: number) => ({
      id: `social-${i}`,
      ...s,
    })),
    certifications: (parsedJson.certifications || []).map((c: any, i: number) => ({
      id: `cert-${i}`,
      ...c,
    })),
    skills: parsedJson.skills || [],
    rawText,
  };
}

/** 粘贴文本经 AI 解析，仅预览将补充的内容，不写入资料 */
async function handlePreviewProfileSupplementFromText(text: string): Promise<MessageResponse> {
  try {
    const rawText = text.trim();
    if (!rawText) {
      return { success: false, error: '请先粘贴要补充的文本内容' };
    }

    const llmConfig = await StorageService.getLLMConfig();
    const apiKey = llmConfig?.apiKey?.trim();
    if (!apiKey || !llmConfig) {
      return {
        success: false,
        error: '请先在「AI 设置」中填写并保存 API Key，再使用文本补充',
      };
    }

    const currentProfile = await StorageService.getUserProfile();
    if (!currentProfile) {
      return { success: false, error: '尚未初始化个人资料，请先打开设置页并保存一次' };
    }

    const llm = new LLMService({
      ...llmConfig,
      apiKey,
      temperature: 0.1,
      maxTokens: Math.max(llmConfig.maxTokens ?? 0, 131072),
    });
    const { system, user } = buildSupplementParsingPrompt(rawText);
    const result = await llm.chat([
      { role: 'system', content: system },
      { role: 'user', content: user },
    ]);
    const parsedJson = extractJsonObject(result.content);
    const parsedData = normalizeParsedSupplement(parsedJson, rawText);
    const { summary, previewItems } = mergeProfileSupplement(currentProfile, parsedData);

    return {
      success: true,
      data: {
        parsed: parsedData,
        summary,
        previewItems,
        message: formatSupplementSummary(summary),
      },
    };
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : '文本识别失败',
    };
  }
}

/** 确认后合并写入资料（仍遵守只补空、列表去重追加） */
async function handleApplyProfileSupplement(parsed: ParsedResumeData): Promise<MessageResponse> {
  try {
    if (!parsed) {
      return { success: false, error: '没有可填充的识别结果，请先重新识别' };
    }

    const currentProfile = await StorageService.getUserProfile();
    if (!currentProfile) {
      return { success: false, error: '尚未初始化个人资料，请先打开设置页并保存一次' };
    }

    const { profile, summary, previewItems } = mergeProfileSupplement(currentProfile, parsed);
    if (previewItems.length === 0) {
      return {
        success: true,
        data: {
          summary,
          previewItems,
          message: formatSupplementSummary(summary),
        },
      };
    }

    const saved = await StorageService.saveUserProfile(profile);
    if (!saved) {
      return { success: false, error: '确认填充时保存失败' };
    }
    
    return {
      success: true,
      data: {
        summary,
        previewItems,
        message: formatSupplementSummary(summary),
      },
    };
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : '确认填充失败',
    };
  }
}

// LLM 简历解析
async function parseResumeWithLLM(
  rawText: string,
  config: LLMConfig
): Promise<ParsedResumeData> {
  if (!rawText.trim()) {
    throw new Error('简历正文为空，无法调用 AI 解析（可能是扫描件 PDF）');
  }

  const llm = new LLMService(config);
  const { system, user } = buildResumeParsingPrompt(rawText);

  const result = await llm.chat([
    { role: 'system', content: system },
    { role: 'user', content: user },
  ]);

  const parsed = extractJsonObject(result.content);

  return {
    personal: parsed.personal,
    education: (parsed.education || []).map((e: any, i: number) => ({
      id: `edu-${i}`, ...e
    })),
    experience: (parsed.experience || []).map((e: any, i: number) => ({
      id: `exp-${i}`,
      kind: e.kind === 'work' ? 'work' : 'internship',
      ...e
    })),
    projects: (parsed.projects || []).map((p: any, i: number) => ({
      id: `proj-${i}`, ...p
    })),
    awards: (parsed.awards || []).map((a: any, i: number) => ({
      id: `award-${i}`, ...a
    })),
    languages: (parsed.languages || []).map((l: any, i: number) => ({
      id: `lang-${i}`, ...l
    })),
    socialAccounts: (parsed.socialAccounts || []).map((s: any, i: number) => ({
      id: `social-${i}`, ...s
    })),
    certifications: (parsed.certifications || []).map((c: any, i: number) => ({
      id: `cert-${i}`, ...c
    })),
    skills: parsed.skills || [],
    rawText,
  };
}

/** 从模型输出中提取 JSON 对象，兼容 markdown 代码块与前后说明文字 */
function extractJsonObject(content: string): any {
  let jsonStr = content.trim();
  if (jsonStr.startsWith('```')) {
    jsonStr = jsonStr.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  }

  try {
    return JSON.parse(jsonStr);
  } catch {
    const start = jsonStr.indexOf('{');
    const end = jsonStr.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(jsonStr.slice(start, end + 1));
      } catch {
        // fall through
      }
    }
    throw new Error('AI 返回的内容不是合法 JSON，请更换模型或稍后重试');
  }
}

// AI 生成开放性问题回答
async function handleGenerateAnswer(
  payload: { questionText: string; context?: string; fieldMaxLength?: number; language?: 'zh' | 'en' }
): Promise<MessageResponse> {
  try {
    const config = await StorageService.getLLMConfig();
    if (!config?.apiKey) {
      return { success: false, error: '请先在设置中配置AI服务' };
    }

    const profile = await StorageService.getUserProfile();
    if (!profile) {
      return { success: false, error: '请先填写个人信息' };
    }

    const llm = new LLMService(config);
    const { system, user } = buildAnswerGenerationPrompt(payload, profile);

    const result = await llm.chat([
      { role: 'system', content: system },
      { role: 'user', content: user },
    ]);

    return { success: true, data: { answer: result.content } };
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : 'AI生成失败',
    };
  }
}

// LLM 语义字段匹配
async function handleMatchFieldsLLM(
  payload: { fields: Array<{ index: number; name: string; id: string; placeholder: string; labelText: string; type: string }>; domain: string }
): Promise<MessageResponse> {
  try {
    const cacheKey = `fieldMatch_${payload.domain}`;
    const cached = await chrome.storage.local.get(cacheKey);
    if (cached[cacheKey]) {
      const cachedResult = cached[cacheKey] as Record<string, string>;
      const allCovered = payload.fields.every(f => f.index.toString() in cachedResult);
      if (allCovered) {
        return { success: true, data: cachedResult };
      }
    }

    const config = await StorageService.getLLMConfig();
    if (!config?.apiKey) {
      return { success: false, error: 'LLM not configured' };
    }

    const llm = new LLMService(config);
    const { system, user } = buildFieldMatchingPrompt(payload.fields);

    const result = await llm.chat([
      { role: 'system', content: system },
      { role: 'user', content: user },
    ]);

    let jsonStr = result.content.trim();
    if (jsonStr.startsWith('```')) {
      jsonStr = jsonStr.replace(/^```(?:json)?\n?/, '').replace(/\n?```$/, '');
    }
    const mappings: Record<string, string> = JSON.parse(jsonStr);

    await chrome.storage.local.set({ [cacheKey]: mappings });

    return { success: true, data: mappings };
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : '字段匹配失败',
    };
  }
}

// 获取 LLM 配置
async function handleGetLLMConfig(): Promise<MessageResponse> {
  try {
    const config = await StorageService.getLLMConfig();
    return { success: true, data: config };
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Failed to get LLM config',
    };
  }
}

// 保存 LLM 配置
async function handleSaveLLMConfig(config: LLMConfig): Promise<MessageResponse> {
  try {
    const success = await StorageService.saveLLMConfig(config);
    return {
      success,
      data: success ? { localSaved: true } : undefined,
    };
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Failed to save LLM config',
    };
  }
}

function backupFilename(date = new Date()): string {
  const compact = date.toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
  return `job-submit-backup-${compact}.json`;
}

async function handleExportBackup(): Promise<MessageResponse> {
  const data = await StorageService.getBackupData();
  const document = createBackupDocument(
    data,
    chrome.runtime.getManifest().version,
  );
  return {
    success: true,
    data: {
      json: serializeBackup(document),
      filename: backupFilename(),
    },
  };
}

function handlePreviewBackup(json: string): MessageResponse {
  const parsed = parseAndValidateBackup(json);
  if (!parsed.success) {
    return { success: false, error: `${parsed.error.code}: ${parsed.error.message}` };
  }
  return { success: true, data: createBackupSummary(parsed.document) };
}

async function handleImportBackup(json: string): Promise<MessageResponse> {
  const parsed = parseAndValidateBackup(json);
  if (!parsed.success) {
    return { success: false, error: `${parsed.error.code}: ${parsed.error.message}` };
  }
  await StorageService.replaceBusinessData(parsed.document.data);
  return {
    success: true,
    data: { imported: true, summary: createBackupSummary(parsed.document) },
  };
}

async function handleClearUserProfile(): Promise<MessageResponse> {
  const cleared = await StorageService.clearUserProfile();
  if (!cleared) {
    return { success: false, error: '清空个人资料失败' };
  }
  return { success: true, data: { cleared: true } };
}

// 测试 LLM 连接
// payload 为界面上当前填写的配置；缺省时回退到已保存的配置
async function handleTestConnection(payload?: LLMConfig | null): Promise<MessageResponse> {
  try {
    const config = payload ?? await StorageService.getLLMConfig();
    if (!config?.apiKey?.trim()) {
      return { success: false, error: '请先填写 API Key' };
    }
    if (!config.baseUrl?.trim()) {
      return { success: false, error: '请先填写 API 地址' };
    }
    if (!config.model?.trim()) {
      return { success: false, error: '请先填写模型名称' };
    }

    const llm = new LLMService(config);
    await llm.testConnection();
    return { success: true };
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : '连接测试失败',
    };
  }
}

// 监听安装事件
chrome.runtime.onInstalled.addListener((details) => {
  console.log('Extension installed:', details.reason);

  if (details.reason === 'install') {
    // 首次安装时打开选项页面
    chrome.runtime.openOptionsPage();
  }
});
