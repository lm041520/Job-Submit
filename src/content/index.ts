import { FormDetector } from './formDetector';
import { FormFiller, type FillSection } from './formFiller';
import { OpenQuestionDetector } from './openQuestionDetector';
import { FieldMatcher } from '../utils/fieldMatcher';
import type {
  DetectedField,
  FillFieldResult,
  FillFormSummary,
  FocusedFieldWriteResult,
  Message,
  MessageResponse,
  UserProfile,
} from '../shared/types';
import type { LLMConfig } from '../services/llm/types';
import {
  applyFillHighlights,
  formatFillSummary,
  getActionableResults,
  resetUnfilledCursor,
  scrollToNextUnfilled,
} from './fieldHighlighter';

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
let lastFillSummary: FillFormSummary | null = null;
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
  { section: 'awards', keyword: '获奖' },
  { section: 'languages', keyword: '语言能力' },
  { section: 'languages', keyword: '语言' },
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
async function handleFillButtonClick(mode: 'full' | 'incremental' = 'full') {
  await fillSection('all', mode);
}

async function fillSection(section: FillSection, mode: 'full' | 'incremental' = 'full') {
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
    if (mode === 'full' && response.data.resume?.fileData) {
      await formFiller.uploadResumeOnPage(
        response.data.resume.fileData,
        response.data.resume.fileName,
        () => formDetector.findFileInputs()
      );
    }

    if (fieldsToFill.length === 0 && !(mode === 'full' && response.data.resume?.fileData)) {
      alert('未检测到可填充的表单字段');
      return;
    }

    const status = showFillProgressStatus(
      mode === 'incremental' ? '正在补充填写未成功字段…' : '正在逐字段填充…'
    );

    let summary: FillFormSummary | null = null;
    if (fieldsToFill.length > 0) {
      if (mode === 'incremental' && !lastFillSummary?.results?.length) {
        status.remove();
        alert('请先完整填充一次，再使用补充填写');
        return;
      }
      summary = await formFiller.fillForm(fieldsToFill, response.data, {
        previousResults: mode === 'incremental' ? lastFillSummary?.results : undefined,
        onlyStatuses:
          mode === 'incremental' ? ['error', 'unmatched', 'emptyValue'] : undefined,
        onProgress(done, total, last) {
          status.update(
            `填充中 ${done}/${total} · ${last.label || last.fieldType} · ${statusLabel(last)}`
          );
        },
      });
      lastFillSummary = summary;
      resetUnfilledCursor();
      applyFillHighlights(summary.results);
    }

    const review = mode === 'full' ? await runPostFillAiReview() : null;
    status.remove();

    if (summary) {
      const reviewText = review
        ? `；AI 补漏 ${review.filled} · 纠错 ${review.corrected}`
        : '';
      showFillResultPanel(`${formatFillSummary(summary)}${reviewText}`, summary);
    } else {
      showSuccessMessage();
    }

  } catch (error) {
    console.error('Fill form error:', error);
    alert('填充表单时出错，请查看控制台了解详情');
  }
}

function statusLabel(result: FillFieldResult): string {
  switch (result.status) {
    case 'success':
      return '成功';
    case 'skipped':
      return '跳过';
    case 'unmatched':
      return '未匹配';
    case 'emptyValue':
      return '无资料';
    case 'error':
      return '失败';
    default:
      return result.status;
  }
}

function showFillProgressStatus(initialText: string) {
  const element = document.createElement('div');
  const textElement = document.createElement('span');
  element.style.cssText =
    'position:fixed;right:20px;bottom:20px;z-index:1000005;max-width:460px;padding:12px 14px;border-radius:12px;background:#0c2e32;color:#fff;box-shadow:0 6px 24px rgba(0,0,0,.28);font:500 13px "Segoe UI Variable","PingFang SC","Microsoft YaHei UI",sans-serif;';
  textElement.textContent = initialText;
  element.appendChild(textElement);
  document.body.appendChild(element);
  return {
    update(text: string) {
      textElement.textContent = text;
    },
    remove() {
      element.remove();
    },
  };
}

function showFillResultPanel(text: string, summary: FillFormSummary) {
  document.getElementById('job-submit-fill-result-panel')?.remove();

  const panel = document.createElement('div');
  panel.id = 'job-submit-fill-result-panel';
  panel.style.cssText =
    'position:fixed;top:20px;right:20px;z-index:1000006;max-width:420px;padding:14px 16px;border-radius:12px;background:#0c2e32;color:#fff;box-shadow:0 6px 24px rgba(0,0,0,.28);font:500 13px "Segoe UI Variable","PingFang SC","Microsoft YaHei UI",sans-serif;display:flex;flex-direction:column;gap:10px;';

  const message = document.createElement('div');
  message.textContent = text;
  panel.appendChild(message);

  const actions = document.createElement('div');
  actions.style.cssText = 'display:flex;flex-wrap:wrap;gap:8px;';

  const actionable = getActionableResults(summary.results).length;
  if (actionable > 0) {
    const nextBtn = document.createElement('button');
    nextBtn.type = 'button';
    nextBtn.textContent = `下一处未填 (${actionable})`;
    nextBtn.style.cssText =
      'padding:6px 10px;border:1px solid rgba(255,255,255,.65);border-radius:8px;background:transparent;color:#fff;cursor:pointer;font:500 12px inherit;';
    nextBtn.onclick = () => {
      const item = scrollToNextUnfilled(summary.results);
      if (item) {
        message.textContent = `定位：${item.label || item.fieldType}（${statusLabel(item)}）`;
      }
    };
    actions.appendChild(nextBtn);

    const refillBtn = document.createElement('button');
    refillBtn.type = 'button';
    refillBtn.textContent = '补充填写';
    refillBtn.style.cssText =
      'padding:6px 10px;border:none;border-radius:8px;background:#0f6b72;color:#fff;cursor:pointer;font:500 12px inherit;';
    refillBtn.onclick = () => {
      panel.remove();
      void fillSection('all', 'incremental');
    };
    actions.appendChild(refillBtn);
  }

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.textContent = '关闭';
  closeBtn.style.cssText =
    'padding:6px 10px;border:1px solid rgba(255,255,255,.35);border-radius:8px;background:transparent;color:#fff;cursor:pointer;font:500 12px inherit;';
  closeBtn.onclick = () => panel.remove();
  actions.appendChild(closeBtn);

  panel.appendChild(actions);
  document.body.appendChild(panel);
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
    document.querySelectorAll<HTMLElement>(
      '[class*=applyFormModuleWrapper], [class*=FormModule], [class*=form-module], section, [class*=section]'
    )
  ).filter(region => {
    const rect = region.getBoundingClientRect();
    const hasControls =
      region.querySelectorAll('input, textarea, select, [role="combobox"]').length > 0;
    const hasAddAction = /(\+|添加|新增)/.test(region.innerText || '');
    return (
      region.contains(target) &&
      (hasControls || hasAddAction) &&
      rect.width > 200 &&
      rect.height > 40
    );
  });

  return (
    candidates.sort((a, b) => {
      const rectA = a.getBoundingClientRect();
      const rectB = b.getBoundingClientRect();
      return rectA.width * rectA.height - rectB.width * rectB.height;
    })[0] ||
    target.closest<HTMLElement>('form, section, [class*=form]') ||
    null
  );
}

function getRegionName(region: HTMLElement): string {
  const text = (region.innerText || '').replace(/\s+/g, ' ').trim();
  return (
    [
      '基本信息',
      '教育背景',
      '教育经历',
      '实习经历',
      '工作经历',
      '项目经历',
      '获奖经历',
      '获奖',
      '语言能力',
      '语言',
    ].find(name => text.includes(name)) ||
    text.slice(0, 24) ||
    '选中区域'
  );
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
    // 先按资料条数点「+ 添加」展开空行，再扫空白字段
    const profileRes = await sendRuntimeMessage<UserProfile>({ type: 'GET_USER_PROFILE' });
    if (profileRes.success && profileRes.data) {
      status.update('正在按资料条数添加条目...');
      await formFiller.prepareDynamicSections(profileRes.data, section);
      await new Promise(resolve => setTimeout(resolve, 400));
    }
    if (cancelled) return false;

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

function isBlankControlValue(
  element: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement,
  rawValue: string
): boolean {
  const value = rawValue.trim();
  if (!value) return true;
  if (/^请(选择|填写|输入)|select|please\s*select|点击选择/i.test(value)) return true;
  if (element instanceof HTMLSelectElement) {
    const opt = element.options[element.selectedIndex];
    const text = (opt?.text || '').trim();
    if (!text || /^请选择|select/i.test(text)) return true;
    if (!opt?.value && !/^\d/.test(text)) return true;
  }
  // placeholder 被某些框架同步进 value 的情况极少；这里用 placeholder 相同则视为空
  const placeholder = (element.getAttribute('placeholder') || '').trim();
  if (placeholder && value === placeholder) return true;
  return false;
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
  let module =
    selectedRegion ||
    (selectionRect ? null : keyword ? findSectionModule(keyword) : null) ||
    null;

  // 框选矩形：在命中模块内找；没有模块则用扩大后的矩形在 document 上找
  const paddedRect = selectionRect
    ? new DOMRect(
        selectionRect.left - 24,
        selectionRect.top - 24,
        selectionRect.width + 48,
        selectionRect.height + 48
      )
    : null;

  if (!module && paddedRect) {
    // 用扩大矩形中心再找一次模块
    const center = document.elementFromPoint(
      paddedRect.left + paddedRect.width / 2,
      paddedRect.top + paddedRect.height / 2
    );
    module = center ? findSelectableRegion(center) : null;
  }

  const root: ParentNode = module || document;
  const elements = Array.from(
    root.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>(
      'input:not([type="hidden"]):not([type="file"]):not([type="checkbox"]):not([type="button"]):not([type="submit"]), textarea, select, [role="combobox"]'
    )
  ).filter(element => {
    if (!(element instanceof HTMLInputElement) &&
        !(element instanceof HTMLTextAreaElement) &&
        !(element instanceof HTMLSelectElement)) {
      return false;
    }
    if (element.offsetParent === null || element.disabled) return false;
    if (!paddedRect) return true;
    const rect = element.getBoundingClientRect();
    const intersects = !(
      rect.right < paddedRect.left ||
      rect.left > paddedRect.right ||
      rect.bottom < paddedRect.top ||
      rect.top > paddedRect.bottom
    );
    // 框选很小时：只要控件在同一模块内也纳入
    if (intersects) return true;
    if (module && module.contains(element) && paddedRect.width * paddedRect.height < 12000) {
      return true;
    }
    return false;
  }) as Array<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>;

  const rowCounters = new Map<string, number>();
  const collected = elements.flatMap((element, index) => {
    const meta = describeFormControl(element, rowCounters);
    if (!meta) return [];
    if (!isBlankControlValue(element, meta.currentValue)) return [];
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

  // 若框选太窄导致 0 条，退回整块模块/区块再扫一遍
  if (collected.length === 0 && module && paddedRect) {
    return collectBlankSectionFields(section, module, undefined);
  }

  return collected.map((item, index) => ({ ...item, index }));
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
    '[data-form-field-id], [data-form-field-name], [data-form-field-i18n-name], .ant-form-item, .el-form-item, .ud__form__item, [class*=form-item], [class*=FormItem]'
  );
  const name = (
    element.getAttribute('data-form-field-name') ||
    container?.getAttribute('data-form-field-name') ||
    element.getAttribute('data-form-field-id') ||
    container?.getAttribute('data-form-field-id') ||
    element.name ||
    element.id ||
    ''
  );

  let label = (
    element.getAttribute('data-form-field-i18n-name') ||
    container?.getAttribute('data-form-field-i18n-name') ||
    element.getAttribute('aria-label') ||
    ''
  ).trim();

  if (!label && element.id) {
    const forLabel = document.querySelector(`label[for="${CSS.escape(element.id)}"]`);
    label = (forLabel?.textContent || '').trim();
  }
  if (!label) {
    label = (
      container?.querySelector('label, [class*=label], [class*=Label], .ant-form-item-label, .el-form-item__label')
        ?.textContent || ''
    ).trim();
  }
  if (!label) {
    const parentLabel = element.closest('label');
    if (parentLabel) {
      const clone = parentLabel.cloneNode(true) as HTMLElement;
      clone.querySelectorAll('input, textarea, select, button').forEach(n => n.remove());
      label = (clone.textContent || '').trim();
    }
  }
  if (!label) {
    let prev = element.previousElementSibling;
    while (prev && !label) {
      const text = (prev.textContent || '').replace(/\s+/g, ' ').trim();
      if (text && text.length <= 20) label = text;
      prev = prev.previousElementSibling;
    }
  }
  if (!label) {
    label = (element.getAttribute('placeholder') || '').trim();
  }

  // 清理必填星号等
  label = label.replace(/^\*\s*/, '').replace(/\s*\*$/, '').trim();
  if (!label && !name) return null;

  const selectedText = (
    container?.querySelector(
      '.ud__select__selector__selectItem, .ant-select-selection-item, .el-select__selected-item'
    )?.textContent || ''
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
  const modules = Array.from(
    document.querySelectorAll<HTMLElement>(
      '[class*=applyFormModuleWrapper], [class*=FormModule], [class*=form-module], section, [class*=section]'
    )
  );

  const hit = modules
    .filter(module => (module.textContent || '').includes(keyword))
    .sort((a, b) => {
      const aAdd = /(\+|添加)/.test(a.innerText || '') ? 1 : 0;
      const bAdd = /(\+|添加)/.test(b.innerText || '') ? 1 : 0;
      if (aAdd !== bAdd) return bAdd - aAdd;
      return (
        a.getBoundingClientRect().height - b.getBoundingClientRect().height ||
        b.querySelectorAll('input, textarea, select, button').length -
          a.querySelectorAll('input, textarea, select, button').length
      );
    })[0];
  if (hit) return hit;

  // 标题兜底
  const heading = Array.from(document.querySelectorAll<HTMLElement>('h1,h2,h3,h4,div,span,p')).find(
    node => {
      const text = (node.textContent || '').replace(/\s+/g, '').trim();
      return text === keyword.replace(/\s+/g, '') || text.includes(keyword.replace(/\s+/g, ''));
    }
  );
  return (
    heading?.closest<HTMLElement>(
      '[class*=applyFormModuleWrapper], [class*=FormModule], [class*=section], section, form, div'
    ) || null
  );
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
    const mode = message.payload?.mode === 'incremental' ? 'incremental' : 'full';
    handleFillButtonClick(mode).then(() => {
      sendResponse({
        success: true,
        data: lastFillSummary
          ? {
              total: lastFillSummary.total,
              success: lastFillSummary.success,
              skipped: lastFillSummary.skipped,
              unmatched: lastFillSummary.unmatched,
              emptyValue: lastFillSummary.emptyValue,
              error: lastFillSummary.error,
            }
          : null,
      });
    }).catch((error) => {
      sendResponse({ success: false, error: error.message });
    });
    return true;
  }

  if (message.type === 'SCROLL_NEXT_UNFILLED') {
    if (!lastFillSummary) {
      sendResponse({ success: false, error: '请先执行一次填充' });
      return true;
    }
    const item = scrollToNextUnfilled(lastFillSummary.results);
    sendResponse({
      success: Boolean(item),
      data: item
        ? { label: item.label, status: item.status, fieldType: item.fieldType }
        : null,
      error: item ? undefined : '没有未填/失败字段',
    });
    return true;
  }

  if (message.type === 'GET_FILL_SUMMARY') {
    sendResponse({
      success: true,
      data: lastFillSummary
        ? {
            total: lastFillSummary.total,
            success: lastFillSummary.success,
            skipped: lastFillSummary.skipped,
            unmatched: lastFillSummary.unmatched,
            emptyValue: lastFillSummary.emptyValue,
            error: lastFillSummary.error,
            actionable: getActionableResults(lastFillSummary.results).length,
          }
        : null,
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
