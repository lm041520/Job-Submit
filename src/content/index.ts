import { FormDetector } from './formDetector';
import { FormFiller, type FillSection } from './formFiller';
import { OpenQuestionDetector } from './openQuestionDetector';
import { FieldMatcher } from '../utils/fieldMatcher';
import type {
  DetectedField,
  FocusedFieldWriteResult,
  Message,
  MessageResponse,
  UserProfile,
} from '../shared/types';
import type { LLMConfig } from '../services/llm/types';

async function sendRuntimeMessage<T = any>(message: Message): Promise<MessageResponse<T>> {
  try {
    return await chrome.runtime.sendMessage(message) as MessageResponse<T>;
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Unknown error',
    };
  }
}

console.log('Content script loaded');

// 初始化
const formDetector = new FormDetector();
const formFiller = new FormFiller();
let detectedFields: DetectedField[] = [];
let aiRegionSelectionCleanup: (() => void) | null = null;
let lastFocusedControl:
  | HTMLInputElement
  | HTMLTextAreaElement
  | HTMLSelectElement
  | null = null;

document.addEventListener('focusin', (event) => {
  const target = event.target;
  if (isWritableControl(target)) {
    lastFocusedControl = target;
  }
}, true);

const SECTION_CONFIG: Array<{ section: FillSection; keyword: string }> = [
  { section: 'personal', keyword: '基本信息' },
  { section: 'education', keyword: '教育背景' },
  { section: 'education', keyword: '教育经历' },
  { section: 'experience', keyword: '实习经历' },
  { section: 'work', keyword: '工作经历' },
  { section: 'projects', keyword: '项目经历' },
  { section: 'awards', keyword: '获奖经历' },
  { section: 'languages', keyword: '语言能力' },
];

function isWritableControl(
  target: EventTarget | null
): target is HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement {
  if (
    !(target instanceof HTMLInputElement) &&
    !(target instanceof HTMLTextAreaElement) &&
    !(target instanceof HTMLSelectElement)
  ) {
    return false;
  }
  if (target.disabled) return false;

  if (target instanceof HTMLInputElement) {
    const unsupportedTypes = new Set([
      'hidden',
      'file',
      'button',
      'submit',
      'reset',
      'checkbox',
      'radio',
      'image',
    ]);
    if (unsupportedTypes.has(target.type.toLowerCase())) return false;
    if (target.readOnly) {
      return target.getAttribute('role') === 'combobox' && Boolean(target.closest('.ud__select'));
    }
  }

  if (target instanceof HTMLTextAreaElement && target.readOnly) return false;
  return true;
}

async function applyValueToFocusedControl(value: string): Promise<FocusedFieldWriteResult> {
  if (!lastFocusedControl) {
    return { written: false, reason: 'NO_FOCUSED_FIELD' };
  }
  if (!lastFocusedControl.isConnected) {
    lastFocusedControl = null;
    return { written: false, reason: 'FIELD_DETACHED' };
  }
  if (!isWritableControl(lastFocusedControl)) {
    return { written: false, reason: 'FIELD_NOT_WRITABLE' };
  }

  const written = await formFiller.fillFocusedControl(lastFocusedControl, value);
  return written
    ? { written: true }
    : { written: false, reason: 'VALUE_REJECTED' };
}

// 页面加载完成后检测表单
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initializeDetection);
} else {
  initializeDetection();
}

function initializeDetection() {
  // 延迟检测，等待动态内容加载
  setTimeout(() => {
    detectedFields = formDetector.detectFields();
    injectAIButtons();
  }, 1000);

  // 开始监听 DOM 变化
  formDetector.startObserving((fields) => {
    detectedFields = fields;
    if (fields.length > 0) {
      console.log(`Re-detected ${fields.length} fields`);
      injectAIButtons();
    }
  });
}

/** 仅在像网申/招聘表单的页面注入「AI 生成」，避免污染聊天、笔记等普通界面 */
function isLikelyJobApplicationPage(): boolean {
  const href = `${location.href} ${document.title}`.toLowerCase();
  const urlHint =
    /apply|application|career|campus|recruit|job|hire|talent|网申|招聘|投递|应聘|校招|社招|职位|岗位|简历/.test(
      href
    );

  if (urlHint && detectedFields.length >= 1) return true;
  // 无 URL 特征时：至少检出较多可填字段，才像完整网申表
  if (detectedFields.length >= 4) return true;

  const bodySample = (document.body?.innerText || '').slice(0, 4000);
  const formHint =
    /基本信息|教育经历|教育背景|实习经历|工作经历|项目经历|自我评价|上传简历|应聘|网申/.test(
      bodySample
    );
  return formHint && detectedFields.length >= 2;
}

// 处理填充按钮点击
async function handleFillButtonClick() {
  await fillSection('all');
}

async function fillSection(section: FillSection) {
  try {
    // 获取用户资料
    const response = await sendRuntimeMessage<UserProfile>({
      type: 'GET_USER_PROFILE'
    });

    if (!response.success || !response.data) {
      alert('请先在插件选项页面中设置个人信息！');
      return;
    }

    // 先补足需要点击“添加”才会出现的动态经历行，再重新检测字段
    await formFiller.prepareDynamicSections(response.data, section);
    detectedFields = formDetector.detectFields();

    // 尝试用 LLM 匹配低置信度字段（会按区块过滤危险映射）
    await enhanceDetectionWithLLM();

    const fieldsToFill = filterFieldsBySection(detectedFields, section);

    // 先尝试上传简历（不依赖字段检测结果）
    if (response.data.resume?.fileData) {
      await formFiller.uploadResumeOnPage(
        response.data.resume.fileData,
        response.data.resume.fileName,
        () => formDetector.findFileInputs()
      );
    }

    if (fieldsToFill.length === 0 && !response.data.resume?.fileData) {
      alert('未检测到可填充的表单字段');
      return;
    }

    if (fieldsToFill.length > 0) {
      await formFiller.fillForm(fieldsToFill, response.data);
    }

    const review = await runPostFillAiReview();
    if (review) {
      showSuccessMessage(
        `表单填充完成：AI 补漏 ${review.filled} 项，纠错 ${review.corrected} 项`
      );
    } else {
      showSuccessMessage();
    }

  } catch (error) {
    console.error('Fill form error:', error);
    alert('填充表单时出错，请查看控制台了解详情');
  }
}

function filterFieldsBySection(fields: DetectedField[], section: FillSection): DetectedField[] {
  if (section === 'all') return fields;

  return fields.filter(field => getElementSection(field.element) === section);
}

function getElementSection(element: Element): FillSection | null {
  const module = element.closest<HTMLElement>(
    '[class*=applyFormModuleWrapper], [class*=FormModule], [class*=section], section'
  );
  const text = (module?.textContent || element.parentElement?.textContent || '').replace(
    /\s+/g,
    ' '
  );

  if (text.includes('基本信息')) return 'personal';
  if (text.includes('教育背景') || text.includes('教育经历')) return 'education';
  if (text.includes('实习经历')) return 'experience';
  if (text.includes('工作经历')) return 'work';
  if (text.includes('项目经历') || text.includes('项目经验')) return 'projects';
  if (text.includes('获奖经历') || text.includes('获奖信息')) return 'awards';
  if (text.includes('语言能力')) return 'languages';

  return null;
}

function startAIRegionSelection() {
  if (aiRegionSelectionCleanup) {
    aiRegionSelectionCleanup();
    return;
  }

  const overlay = document.createElement('div');
  const label = document.createElement('div');
  const tip = document.createElement('div');
  let selectedRegion: HTMLElement | null = null;
  let dragStart: { x: number; y: number } | null = null;
  let dragging = false;
  let suppressClick = false;

  // 框选期间禁止网页原生拖选文字
  const htmlEl = document.documentElement;
  const bodyEl = document.body;
  const prevHtmlUserSelect = htmlEl.style.userSelect;
  const prevBodyUserSelect = bodyEl.style.userSelect;
  const prevHtmlWebkitUserSelect = (htmlEl.style as CSSStyleDeclaration & { webkitUserSelect?: string }).webkitUserSelect;
  const prevBodyWebkitUserSelect = (bodyEl.style as CSSStyleDeclaration & { webkitUserSelect?: string }).webkitUserSelect;
  htmlEl.style.userSelect = 'none';
  bodyEl.style.userSelect = 'none';
  (htmlEl.style as CSSStyleDeclaration & { webkitUserSelect?: string }).webkitUserSelect = 'none';
  (bodyEl.style as CSSStyleDeclaration & { webkitUserSelect?: string }).webkitUserSelect = 'none';
  document.body.style.cursor = 'crosshair';

  const clearNativeSelection = () => {
    const selection = window.getSelection();
    if (selection && selection.rangeCount > 0) selection.removeAllRanges();
  };

  overlay.style.cssText = 'position:fixed;z-index:1000001;border:3px solid #0f6b72;border-radius:8px;background:rgba(15,107,114,.1);pointer-events:none;display:none;box-sizing:border-box;';
  label.style.cssText = 'position:fixed;z-index:1000002;padding:5px 9px;border-radius:5px;background:#0f6b72;color:#fff;font:500 12px -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;pointer-events:none;display:none;';
  tip.textContent = '单击模块或拖动画框补填；完成后可继续框选，按 Esc 结束';
  tip.style.cssText = 'position:fixed;top:18px;left:50%;transform:translateX(-50%);z-index:1000003;padding:10px 16px;border-radius:8px;background:rgba(12,46,50,.92);color:#fff;font:500 13px "Segoe UI Variable","PingFang SC","Microsoft YaHei UI",sans-serif;box-shadow:0 4px 16px rgba(0,0,0,.2);pointer-events:none;';
  document.body.append(overlay, label, tip);

  const updateOverlay = () => {
    if (!selectedRegion) return;
    const rect = selectedRegion.getBoundingClientRect();
    overlay.style.display = 'block';
    overlay.style.left = `${rect.left}px`;
    overlay.style.top = `${rect.top}px`;
    overlay.style.width = `${rect.width}px`;
    overlay.style.height = `${rect.height}px`;
    label.style.display = 'block';
    label.style.left = `${Math.max(8, rect.left)}px`;
    label.style.top = `${Math.max(8, rect.top - 28)}px`;
    label.textContent = getRegionName(selectedRegion);
  };

  const handleMove = (event: MouseEvent) => {
    if (dragStart) {
      const distance = Math.hypot(event.clientX - dragStart.x, event.clientY - dragStart.y);
      if (distance >= 8) dragging = true;
      if (dragging) {
        event.preventDefault();
        clearNativeSelection();
        selectedRegion = null;
        const left = Math.min(dragStart.x, event.clientX);
        const top = Math.min(dragStart.y, event.clientY);
        const width = Math.abs(event.clientX - dragStart.x);
        const height = Math.abs(event.clientY - dragStart.y);
        overlay.style.display = 'block';
        overlay.style.left = `${left}px`;
        overlay.style.top = `${top}px`;
        overlay.style.width = `${width}px`;
        overlay.style.height = `${height}px`;
        label.style.display = 'block';
        label.style.left = `${Math.max(8, left)}px`;
        label.style.top = `${Math.max(8, top - 28)}px`;
        label.textContent = '自定义补填区域';
        return;
      }
    }

    const target = event.target as Element | null;
    selectedRegion = target ? findSelectableRegion(target) : null;
    if (!selectedRegion) {
      overlay.style.display = 'none';
      label.style.display = 'none';
      return;
    }
    updateOverlay();
  };

  const restorePageInteraction = () => {
    htmlEl.style.userSelect = prevHtmlUserSelect;
    bodyEl.style.userSelect = prevBodyUserSelect;
    (htmlEl.style as CSSStyleDeclaration & { webkitUserSelect?: string }).webkitUserSelect =
      prevHtmlWebkitUserSelect || '';
    (bodyEl.style as CSSStyleDeclaration & { webkitUserSelect?: string }).webkitUserSelect =
      prevBodyWebkitUserSelect || '';
    document.body.style.cursor = '';
    clearNativeSelection();
  };

  const cleanup = () => {
    document.removeEventListener('mousemove', handleMove, true);
    document.removeEventListener('mousedown', handleMouseDown, true);
    document.removeEventListener('mouseup', handleMouseUp, true);
    document.removeEventListener('click', handleClick, true);
    document.removeEventListener('keydown', handleKeyDown, true);
    document.removeEventListener('selectstart', handleSelectStart, true);
    document.removeEventListener('dragstart', handleSelectStart, true);
    window.removeEventListener('scroll', updateOverlay, true);
    restorePageInteraction();
    overlay.remove();
    label.remove();
    tip.remove();
    aiRegionSelectionCleanup = null;
  };

  const handleSelectStart = (event: Event) => {
    event.preventDefault();
  };

  const handleMouseDown = (event: MouseEvent) => {
    if (event.button !== 0) return;
    // 阻止浏览器开始拖选文字
    event.preventDefault();
    const active = document.activeElement;
    if (
      active instanceof HTMLElement &&
      (active.tagName === 'INPUT' ||
        active.tagName === 'TEXTAREA' ||
        active.isContentEditable)
    ) {
      active.blur();
    }
    clearNativeSelection();
    dragStart = { x: event.clientX, y: event.clientY };
    dragging = false;
  };

  const handleMouseUp = async (event: MouseEvent) => {
    if (!dragStart || !dragging) {
      dragStart = null;
      return;
    }

    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();
    clearNativeSelection();
    const left = Math.min(dragStart.x, event.clientX);
    const top = Math.min(dragStart.y, event.clientY);
    const width = Math.abs(event.clientX - dragStart.x);
    const height = Math.abs(event.clientY - dragStart.y);
    const selectionRect = new DOMRect(left, top, width, height);
    const centerTarget = document.elementFromPoint(left + width / 2, top + height / 2);
    const region = centerTarget ? findSelectableRegion(centerTarget) : null;
    const section = region ? inferSectionFromRegion(region) : 'all';
    suppressClick = true;
    dragStart = null;
    dragging = false;
    cleanup();
    const shouldContinue = await handleAISectionFill(section, undefined, selectionRect);
    if (shouldContinue) startAIRegionSelection();
  };

  const handleClick = async (event: MouseEvent) => {
    if (suppressClick) {
      suppressClick = false;
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (!selectedRegion) return;
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();
    const region = selectedRegion;
    const section = inferSectionFromRegion(region);
    cleanup();
    const shouldContinue = await handleAISectionFill(section, region);
    if (shouldContinue) startAIRegionSelection();
  };

  const handleKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape') cleanup();
  };

  aiRegionSelectionCleanup = cleanup;
  document.addEventListener('mousedown', handleMouseDown, true);
  document.addEventListener('mousemove', handleMove, true);
  document.addEventListener('mouseup', handleMouseUp, true);
  document.addEventListener('click', handleClick, true);
  document.addEventListener('keydown', handleKeyDown, true);
  document.addEventListener('selectstart', handleSelectStart, true);
  document.addEventListener('dragstart', handleSelectStart, true);
  window.addEventListener('scroll', updateOverlay, true);
}

function findSelectableRegion(target: Element): HTMLElement | null {
  const candidates = Array.from(
    document.querySelectorAll<HTMLElement>('[class*=applyFormModuleWrapper]')
  ).filter(region => {
    const rect = region.getBoundingClientRect();
    return (
      region.contains(target) &&
      region.querySelectorAll('input, textarea, select, [role="combobox"]').length > 0 &&
      rect.width > 250 &&
      rect.height > 80
    );
  });

  return candidates.sort((a, b) => {
    const rectA = a.getBoundingClientRect();
    const rectB = b.getBoundingClientRect();
    return rectA.width * rectA.height - rectB.width * rectB.height;
  })[0] || target.closest<HTMLElement>('form, section, [class*=form]') || null;
}

function getRegionName(region: HTMLElement): string {
  const text = (region.innerText || '').replace(/\s+/g, ' ').trim();
  return ['基本信息', '教育背景', '教育经历', '实习经历', '工作经历', '项目经历', '获奖经历', '语言能力']
    .find(name => text.includes(name)) || text.slice(0, 24) || '选中区域';
}

function inferSectionFromRegion(region: HTMLElement): FillSection {
  const text = (region.innerText || '').replace(/\s+/g, ' ');
  if (text.includes('基本信息')) return 'personal';
  if (text.includes('教育背景') || text.includes('教育经历')) return 'education';
  if (text.includes('实习经历')) return 'experience';
  if (text.includes('工作经历')) return 'work';
  if (text.includes('项目经历') || text.includes('项目经验')) return 'projects';
  if (text.includes('获奖')) return 'awards';
  if (text.includes('语言')) return 'languages';
  return 'all';
}

async function handleAISectionFill(
  section: FillSection,
  region?: HTMLElement,
  selectionRect?: DOMRect
): Promise<boolean> {
  const status = showAIRegionStatus('正在扫描空白字段...');
  const requestId = crypto.randomUUID();
  let cancelled = false;
  status.setCancelHandler(async () => {
    if (cancelled) return;
    cancelled = true;
    status.update('正在终止 AI 补填...');
    await sendRuntimeMessage({
      type: 'CANCEL_AI_FILL',
      payload: { requestId },
    });
    status.update('AI 补填已终止', 'warning');
  });

  try {
    const fields = collectBlankSectionFields(section, region, selectionRect);
    if (fields.length === 0) {
      status.update('选中区域没有可补填的空白字段，可继续框选', 'warning');
      return true;
    }

    status.update(`AI 正在匹配 ${fields.length} 个空白字段...`);
    const response = await sendRuntimeMessage<Record<string, string>>({
      type: 'AI_FILL_SECTION',
      payload: {
        requestId,
        section,
        domain: window.location.hostname,
        fields: fields.map(field => ({
          index: field.index,
          rowIndex: field.rowIndex,
          name: field.name,
          label: field.label,
          type: field.type,
          options: field.options,
          context: field.context,
        })),
      },
    });

    if (cancelled) return false;
    if (!response.success || !response.data) {
      throw new Error(response.error || 'AI 未返回补填结果');
    }

    const values = Object.entries(response.data)
      .map(([index, value]) => {
        const field = fields.find(item => item.index === Number(index));
        return field ? { element: field.element, value } : null;
      })
      .filter((item): item is {
        element: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
        value: string;
      } => Boolean(item))
      .sort((a, b) => getDateRangeFillPriority(a.element) - getDateRangeFillPriority(b.element));

    const filledCount = await formFiller.fillElementValues(values, () => !cancelled);
    if (cancelled) return false;
    status.update(`AI 补填完成：已补 ${filledCount} 项，可继续框选`, 'success');
    return true;
  } catch (error) {
    if (cancelled || (error instanceof Error && /已终止|abort/i.test(error.message))) {
      status.update('AI 补填已终止', 'warning');
      return false;
    }
    console.error('AI section fill failed:', error);
    status.update(
      `AI 补填失败：${error instanceof Error ? error.message : '未知错误'}`,
      'error'
    );
    return true;
  }
}

function showAIRegionStatus(initialText: string) {
  const element = document.createElement('div');
  const textElement = document.createElement('span');
  const cancelButton = document.createElement('button');
  element.style.cssText =
    'position:fixed;right:20px;bottom:20px;z-index:1000005;max-width:460px;padding:12px 14px;border-radius:12px;background:#0c2e32;color:#fff;box-shadow:0 6px 24px rgba(0,0,0,.28);font:500 13px "Segoe UI Variable","PingFang SC","Microsoft YaHei UI",sans-serif;display:flex;align-items:center;gap:12px;';
  textElement.textContent = initialText;
  cancelButton.type = 'button';
  cancelButton.textContent = '终止';
  cancelButton.style.cssText =
    'flex:none;padding:5px 10px;border:1px solid rgba(255,255,255,.65);border-radius:8px;background:transparent;color:#fff;cursor:pointer;font:500 12px inherit;';
  element.append(textElement, cancelButton);
  document.body.appendChild(element);

  return {
    setCancelHandler(handler: () => void | Promise<void>) {
      cancelButton.onclick = () => {
        cancelButton.disabled = true;
        cancelButton.textContent = '终止中';
        void handler();
      };
    },
    update(text: string, type: 'normal' | 'success' | 'warning' | 'error' = 'normal') {
      textElement.textContent = text;
      element.style.background =
        type === 'success'
          ? '#15803d'
          : type === 'warning'
            ? '#a16207'
            : type === 'error'
              ? '#b91c1c'
              : '#0c2e32';
      if (type !== 'normal') {
        cancelButton.remove();
        // 成功时保留短提示；框选模式已在外层自动重启
        setTimeout(() => element.remove(), type === 'success' ? 2200 : 4000);
      }
    },
  };
}

function collectBlankSectionFields(
  section: FillSection,
  selectedRegion?: HTMLElement,
  selectionRect?: DOMRect
): Array<{
  index: number;
  rowIndex: number;
  element: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
  name: string;
  label: string;
  type: string;
  options: string[];
  context: string;
}> {
  const keyword = SECTION_CONFIG.find(config => config.section === section)?.keyword;
  const module = selectedRegion || (selectionRect ? document.body : (keyword ? findSectionModule(keyword) : null));
  if (!module) return [];

  const elements = Array.from(
    module.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>(
      'input:not([type="hidden"]):not([type="file"]):not([type="checkbox"]), textarea, select'
    )
  ).filter(element => {
    if (element.offsetParent === null || element.disabled) return false;
    if (!selectionRect) return true;
    const rect = element.getBoundingClientRect();
    return !(
      rect.right < selectionRect.left ||
      rect.left > selectionRect.right ||
      rect.bottom < selectionRect.top ||
      rect.top > selectionRect.bottom
    );
  });
  const rowCounters = new Map<string, number>();

  return elements.flatMap((element, index) => {
    const meta = describeFormControl(element, rowCounters);
    if (!meta || meta.currentValue) return [];
    return [{
      index,
      rowIndex: meta.rowIndex,
      element,
      name: meta.name,
      label: meta.label,
      type: meta.type,
      options: meta.options,
      context: meta.context,
    }];
  });
}

const REVIEW_BLOCKED_LABEL =
  /游戏名称|游戏时长|游玩程度|游戏经历|花名|昵称|内推码|作品橱窗|其他附件|国籍|姓全拼|名全拼|个人主页|作品链接/;

function collectReviewableFields(): Array<{
  index: number;
  rowIndex: number;
  element: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
  name: string;
  label: string;
  type: string;
  options: string[];
  context: string;
  currentValue: string;
  section: string;
}> {
  const elements = Array.from(
    document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>(
      'input:not([type="hidden"]):not([type="file"]):not([type="checkbox"]):not([type="radio"]):not([type="password"]), textarea, select'
    )
  ).filter(element => element.offsetParent !== null && !element.disabled);

  const rowCounters = new Map<string, number>();
  const collected = elements.flatMap(element => {
    const section = FieldMatcher.resolveSectionByPosition(element);
    if (section === 'game') return [];

    const meta = describeFormControl(element, rowCounters);
    if (!meta) return [];
    if (REVIEW_BLOCKED_LABEL.test(meta.label) || REVIEW_BLOCKED_LABEL.test(meta.name)) {
      return [];
    }

    return [{
      index: 0,
      rowIndex: meta.rowIndex,
      element,
      name: meta.name,
      label: meta.label,
      type: meta.type,
      options: meta.options,
      // 复核不需要整段上下文，缩短以降低输入 token
      context: meta.context.slice(0, 80),
      currentValue: meta.currentValue.slice(0, 200),
      section,
    }];
  });

  // 空白优先；已填长文本（自我评价等）一般规则已写对，跳过以加速
  const blanks = collected.filter(item => !item.currentValue);
  const filledForCorrection = collected.filter(item => {
    if (!item.currentValue) return false;
    if (item.currentValue.length > 80) return false;
    if (/自我评价|自我描述|补充说明|其他说明/.test(item.label)) return false;
    return true;
  });
  const limited = [...blanks.slice(0, 36), ...filledForCorrection.slice(0, 24)].slice(0, 48);
  return limited.map((item, index) => ({ ...item, index }));
}

function describeFormControl(
  element: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement,
  rowCounters: Map<string, number>
): {
  rowIndex: number;
  name: string;
  label: string;
  type: string;
  options: string[];
  context: string;
  currentValue: string;
} | null {
  const container = element.closest<HTMLElement>(
    '[data-form-field-id], [data-form-field-name], [data-form-field-i18n-name]'
  );
  const name = (
    element.getAttribute('data-form-field-name') ||
    container?.getAttribute('data-form-field-name') ||
    element.getAttribute('data-form-field-id') ||
    container?.getAttribute('data-form-field-id') ||
    element.name ||
    ''
  );
  const label = (
    element.getAttribute('data-form-field-i18n-name') ||
    container?.getAttribute('data-form-field-i18n-name') ||
    container?.querySelector('label')?.textContent ||
    ''
  ).trim();
  if (!label && !name) return null;

  const selectedText = (
    container?.querySelector('.ud__select__selector__selectItem')?.textContent || ''
  ).trim();
  const currentValue = selectedText || element.value.trim();
  const key = `${name}|${label}`;
  const occurrence = rowCounters.get(key) || 0;
  rowCounters.set(key, occurrence + 1);
  const isDateRange = name === 'start_end_time' || label === '起止时间';
  const rowIndex = isDateRange ? Math.floor(occurrence / 2) : occurrence;
  const dateInputs = isDateRange && container
    ? Array.from(container.querySelectorAll('input:not([type="hidden"]), textarea, select'))
      .sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left)
    : [];
  const datePosition = dateInputs.indexOf(element);

  return {
    rowIndex,
    name,
    label,
    type: isDateRange
      ? (datePosition === 1 ? 'date-end' : 'date-start')
      : (element.getAttribute('role') === 'combobox' ? 'combobox' : element.tagName.toLowerCase()),
    options: getKnownOptions(label, name),
    context: `${isDateRange ? (datePosition === 1 ? '结束/较晚时间；' : '开始/较早时间；') : ''}${(container?.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 200)}`,
    currentValue,
  };
}

async function runPostFillAiReview(): Promise<{ filled: number; corrected: number } | null> {
  const configRes = await sendRuntimeMessage<LLMConfig>({ type: 'GET_LLM_CONFIG' });
  if (!configRes.success || !configRes.data?.apiKey?.trim()) return null;
  if (configRes.data.postFillAiReview === false) return null;

  const fields = collectReviewableFields();
  if (fields.length === 0) return null;

  const status = showAIRegionStatus(
    `规则填充完成，AI 正在复核 ${fields.length} 个字段（补漏+纠错）...`
  );
  const requestId = crypto.randomUUID();
  let cancelled = false;
  status.setCancelHandler(async () => {
    if (cancelled) return;
    cancelled = true;
    status.update('正在终止 AI 复核...');
    await sendRuntimeMessage({
      type: 'CANCEL_AI_FILL',
      payload: { requestId },
    });
    status.update('AI 复核已终止', 'warning');
  });

  try {
    const response = await sendRuntimeMessage<Record<string, string>>({
      type: 'AI_REVIEW_AFTER_FILL',
      payload: {
        requestId,
        domain: window.location.hostname,
        fields: fields.map(({ element: _el, ...rest }) => rest),
      },
    });

    if (cancelled) return null;
    if (!response.success || !response.data) {
      status.update(
        `AI 复核跳过：${response.error || '未返回结果'}`,
        'warning'
      );
      return null;
    }

    const values = Object.entries(response.data)
      .map(([index, value]) => {
        const field = fields.find(item => item.index === Number(index));
        return field ? { element: field.element, value, wasBlank: !field.currentValue } : null;
      })
      .filter((item): item is {
        element: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
        value: string;
        wasBlank: boolean;
      } => Boolean(item))
      .sort((a, b) => getDateRangeFillPriority(a.element) - getDateRangeFillPriority(b.element));

    if (values.length === 0) {
      status.update('AI 复核完成：无需补漏或纠错', 'success');
      return { filled: 0, corrected: 0 };
    }

    const filledCount = await formFiller.fillElementValues(
      values.map(({ element, value }) => ({ element, value })),
      () => !cancelled
    );
    if (cancelled) return null;

    const corrected = values.filter(item => !item.wasBlank).length;
    const filled = values.filter(item => item.wasBlank).length;
    status.update(
      `AI 复核完成：补漏 ${filled} 项，纠错 ${corrected} 项（实际写入 ${filledCount}）`,
      'success'
    );
    return { filled, corrected };
  } catch (error) {
    if (cancelled || (error instanceof Error && /已终止|abort/i.test(error.message))) {
      status.update('AI 复核已终止', 'warning');
      return null;
    }
    console.warn('Post-fill AI review failed:', error);
    status.update(
      `AI 复核失败：${error instanceof Error ? error.message : '未知错误'}`,
      'error'
    );
    return null;
  }
}

function getKnownOptions(label: string, name: string): string[] {
  if (label === '学历类型' || name === 'education_type') {
    return ['海外及港澳台', '统招全日制', '统招非全日制', '自考', '其他'];
  }
  if (label === '学历' || name === 'degree') {
    return ['高中', '专科', '本科', '硕士', '博士'];
  }
  return [];
}

function getDateRangeFillPriority(element: Element): number {
  const container = element.closest<HTMLElement>(
    '[data-form-field-id="start_end_time"], [data-form-field-name="start_end_time"], [data-form-field-i18n-name="起止时间"]'
  );
  if (!container) return 2;

  const inputs = Array.from(
    container.querySelectorAll('input:not([type="hidden"]), textarea, select')
  ).sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left);
  return inputs.indexOf(element) === 1 ? 0 : 1;
}

function findSectionModule(keyword: string): HTMLElement | null {
  const modules = Array.from(document.querySelectorAll<HTMLElement>('[class*=applyFormModuleWrapper]'));

  return modules
    .filter(module => (module.textContent || '').includes(keyword))
    .sort((a, b) => b.querySelectorAll('input, textarea, select, button').length - a.querySelectorAll('input, textarea, select, button').length)[0] || null;
}

// 使用 LLM 增强字段检测
async function enhanceDetectionWithLLM() {
  const unmatched = formDetector.getUnmatchedFields();
  if (unmatched.length === 0) return;

  try {
    const payload = {
      fields: unmatched.map((f, i) => ({
        index: i,
        name: f.identifiers.name,
        id: f.identifiers.id,
        placeholder: f.identifiers.placeholder,
        labelText: f.identifiers.labelText,
        type: f.identifiers.type,
        section: f.identifiers.section,
      })),
      domain: window.location.hostname,
    };

    const response = await sendRuntimeMessage({
      type: 'MATCH_FIELDS_LLM',
      payload,
    });

    if (response.success && response.data) {
      const mappings = response.data as Record<string, string>;
      for (const [indexStr, fieldType] of Object.entries(mappings)) {
        const idx = parseInt(indexStr, 10);
        const item = unmatched[idx];
        if (!item || fieldType === 'unknown') continue;

        const section = item.identifiers.section;
        // 禁止 LLM 把游戏区 / 非个人信息区标成姓名，或把项目描述塞进无关字段
        if (section === 'game') continue;
        if (fieldType === 'name' && section !== 'personal') continue;
        if (
          fieldType === 'description' &&
          section !== 'experience' &&
          section !== 'work' &&
          section !== 'projects' &&
          section !== 'self'
        ) {
          continue;
        }

        detectedFields.push({
          element: item.element,
          fieldType,
          confidence: 0.75,
        });
      }
    }
  } catch (error) {
    console.warn('LLM field matching failed:', error);
  }
}

// 注入 AI 生成按钮到开放性问题旁
function injectAIButtons() {
  if (!isLikelyJobApplicationPage()) {
    document.querySelectorAll('.ai-gen-btn').forEach(btn => btn.remove());
    return;
  }

  const detector = new OpenQuestionDetector();
  const openFields = detector.detect();

  for (const field of openFields) {
    if (
      field.element.parentElement?.querySelector('.ai-gen-btn') ||
      field.element.nextElementSibling?.classList.contains('ai-gen-btn')
    ) {
      continue;
    }

    const btn = document.createElement('button');
    btn.className = 'ai-gen-btn';
    btn.textContent = 'AI 生成';
    btn.style.cssText = `
      margin-left: 8px; margin-top: 6px; padding: 4px 12px;
      background: linear-gradient(135deg, #667eea, #764ba2);
      color: white; border: none; border-radius: 4px;
      font-size: 12px; cursor: pointer; display: inline-block;
    `;

    btn.addEventListener('click', async (e) => {
      e.preventDefault();
      e.stopPropagation();
      btn.textContent = '生成中...';
      (btn as HTMLButtonElement).disabled = true;

      const response = await sendRuntimeMessage({
        type: 'GENERATE_ANSWER',
        payload: {
          questionText: field.questionText,
          context: field.context,
          fieldMaxLength: parseInt(field.element.getAttribute('maxlength') || '0') || undefined,
          language: /[一-鿿]/.test(field.questionText) ? 'zh' : 'en',
        },
      });

      if (response.success && response.data) {
        const nativeInputValueSetter = Object.getOwnPropertyDescriptor(
          window.HTMLTextAreaElement.prototype, 'value'
        )?.set || Object.getOwnPropertyDescriptor(
          window.HTMLInputElement.prototype, 'value'
        )?.set;

        if (nativeInputValueSetter) {
          nativeInputValueSetter.call(field.element, response.data.answer);
        } else {
          field.element.value = response.data.answer;
        }
        field.element.dispatchEvent(new Event('input', { bubbles: true }));
        field.element.dispatchEvent(new Event('change', { bubbles: true }));
        field.element.style.border = '2px solid #667eea';
        btn.textContent = 'AI 生成 ✓';
      } else {
        btn.textContent = '生成失败';
        console.error('Generation failed:', response.error);
      }

      setTimeout(() => {
        btn.textContent = 'AI 生成';
        (btn as HTMLButtonElement).disabled = false;
      }, 3000);
    });

    field.element.insertAdjacentElement('afterend', btn);
  }
}

// 显示成功消息
function showSuccessMessage(text = '表单填充成功！') {
  const message = document.createElement('div');
  message.style.cssText = `
    position: fixed;
    top: 20px;
    right: 20px;
    z-index: 1000000;
    background: #10b981;
    color: white;
    padding: 16px 24px;
    border-radius: 12px;
    box-shadow: 0 4px 20px rgba(0,0,0,0.15);
    font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
    font-size: 14px;
    font-weight: 500;
    display: flex;
    align-items: center;
    gap: 10px;
    animation: slideIn 0.3s ease;
    max-width: 420px;
  `;

  message.innerHTML = `
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
      <polyline points="20 6 9 17 4 12"></polyline>
    </svg>
    <span></span>
  `;
  const textNode = message.querySelector('span');
  if (textNode) textNode.textContent = text;

  document.body.appendChild(message);

  setTimeout(() => {
    message.style.animation = 'slideOut 0.3s ease';
    setTimeout(() => {
      message.remove();
    }, 300);
  }, 3600);
}

// 监听来自 popup 的消息
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === 'DETECT_FIELDS') {
    detectedFields = formDetector.detectFields();
    sendResponse({
      success: true,
      data: {
        count: detectedFields.length,
        fields: detectedFields.map((f) => ({
          fieldType: f.fieldType,
          confidence: f.confidence
        }))
      }
    });
    return true;
  }

  if (message.type === 'FILL_FORM') {
    handleFillButtonClick().then(() => {
      sendResponse({ success: true });
    }).catch((error) => {
      sendResponse({ success: false, error: error.message });
    });
    return true;
  }

  if (message.type === 'START_AI_REGION_FILL') {
    startAIRegionSelection();
    sendResponse({ success: true });
    return true;
  }

  if (message.type === 'APPLY_FOCUSED_FIELD') {
    applyValueToFocusedControl(message.payload.value).then((result) => {
      sendResponse({ success: true, data: result });
    }).catch((error) => {
      sendResponse({
        success: false,
        error: error instanceof Error ? error.message : '写入目标字段失败',
      });
    });
    return true;
  }
});

// 添加 CSS 动画
const style = document.createElement('style');
style.textContent = `
  @keyframes slideIn {
    from {
      transform: translateX(400px);
      opacity: 0;
    }
    to {
      transform: translateX(0);
      opacity: 1;
    }
  }

  @keyframes slideOut {
    from {
      transform: translateX(0);
      opacity: 1;
    }
    to {
      transform: translateX(400px);
      opacity: 0;
    }
  }
`;
document.head.appendChild(style);
