export interface OpenEndedField {
  element: HTMLTextAreaElement | HTMLInputElement;
  questionText: string;
  context?: string;
}

/** 仅匹配明确的开放性网申题，避免把聊天框、搜索框等误判进来 */
const OPEN_QUESTION_PATTERNS = [
  /为什么.*(?:加入|选择|应聘|投递)|why.*(?:join|apply|choose)/i,
  /请(?:描述|介绍|说明)|please\s+(?:describe|explain|introduce)/i,
  /自我介绍|self[\s-]?intro/i,
  /自我(?:评价|描述)|personal\s+statement/i,
  /职业(?:规划|目标)|career\s+(?:goal|plan)/i,
  /加入.*原因|reason.*(?:join|apply)/i,
  /你如何|how\s+(?:would|do)\s+you/i,
  /(?:个人|核心)?优势|strengths?|advantages?/i,
  /期望(?:薪资|待遇)?|salary\s+expectation/i,
  /最大的?(?:收获|挑战)|biggest\s+(?:achievement|challenge)/i,
  /未来.*计划|future\s+plan/i,
  /对本(?:公司|岗位|职位).*看法|interest\s+in\s+(?:this|the)\s+(?:role|company)/i,
];

const CHAT_OR_COMPOSER_PATTERNS = [
  /输入消息|发送消息|shift\+?enter|enter\s*发送/i,
  /message|chat|comment|reply|回复|评论|弹幕/i,
  /说点什么|写点什么|有什么想法|ask\s+anything/i,
  /搜索|search|查找|filter/i,
];

export class OpenQuestionDetector {
  detect(): OpenEndedField[] {
    const results: OpenEndedField[] = [];

    const textareas = document.querySelectorAll<HTMLTextAreaElement>('textarea');
    // 开放性问题几乎都是 textarea；短文本 input 不再扫全页，减少误伤
    for (const el of textareas) {
      if (!el.isConnected || el.disabled || el.readOnly) continue;
      if (this.isChatOrComposer(el)) continue;

      const questionText = this.extractQuestionText(el);
      if (!questionText || questionText.length < 4) continue;

      const isOpenEnded = OPEN_QUESTION_PATTERNS.some(p => p.test(questionText));
      if (!isOpenEnded) continue;

      results.push({
        element: el,
        questionText,
        context: this.extractContext(el),
      });
    }

    return results;
  }

  private isChatOrComposer(el: HTMLElement): boolean {
    const hint = [
      el.getAttribute('placeholder') || '',
      el.getAttribute('aria-label') || '',
      el.getAttribute('name') || '',
      el.id || '',
      el.className?.toString?.() || '',
    ].join(' ');

    if (CHAT_OR_COMPOSER_PATTERNS.some(p => p.test(hint))) return true;

    const chatShell = el.closest(
      '[class*="chat" i], [class*="composer" i], [class*="message-input" i], [class*="MessageInput"], [data-testid*="chat" i]'
    );
    if (chatShell) return true;

    // 附近有「发送」且提示像消息输入，多半是聊天框
    const nearby = (el.parentElement?.textContent || '').slice(0, 80);
    if (/发送|Send/.test(nearby) && /消息|message|chat/i.test(`${nearby} ${hint}`)) {
      return true;
    }

    return false;
  }

  private extractQuestionText(el: HTMLElement): string {
    const id = el.getAttribute('id');
    if (id) {
      const label = document.querySelector(`label[for="${CSS.escape(id)}"]`);
      if (label?.textContent?.trim()) return label.textContent.trim();
    }

    const parentLabel = el.closest('label');
    if (parentLabel?.textContent?.trim()) {
      // label 包住控件时，去掉控件自身文案，避免把 placeholder 当题干
      const clone = parentLabel.cloneNode(true) as HTMLElement;
      clone.querySelectorAll('textarea, input, button, select').forEach(node => node.remove());
      const text = clone.textContent?.trim();
      if (text && text.length > 3) return text;
    }

    let prev = el.previousElementSibling;
    while (prev) {
      const text = prev.textContent?.trim();
      if (text && text.length > 5 && text.length < 200) return text;
      prev = prev.previousElementSibling;
    }

    const parent = el.parentElement;
    if (parent) {
      const siblings = parent.children;
      for (let i = 0; i < siblings.length; i++) {
        if (siblings[i] === el) break;
        const text = siblings[i].textContent?.trim();
        if (text && text.length > 5 && text.length < 200) return text;
      }
    }

    // placeholder 仅作弱信号：聊天框 placeholder 很长，不能单独当开放性问题
    const placeholder = el.getAttribute('placeholder') || '';
    if (placeholder && OPEN_QUESTION_PATTERNS.some(p => p.test(placeholder))) {
      return placeholder;
    }

    return el.getAttribute('aria-label') || '';
  }

  private extractContext(el: HTMLElement): string {
    let parent = el.parentElement;
    const parts: string[] = [];
    let depth = 0;

    while (parent && depth < 5) {
      const heading = parent.querySelector('h1, h2, h3, h4, [class*="title"]');
      if (heading?.textContent?.trim()) {
        parts.unshift(heading.textContent.trim());
      }
      parent = parent.parentElement;
      depth++;
    }

    const pageTitle = document.title;
    if (pageTitle) parts.unshift(pageTitle);

    return parts.join(' > ');
  }
}
