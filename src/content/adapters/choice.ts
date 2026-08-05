import type { FieldAdapter } from './shared';
import { normalizeText, triggerEvents, wait } from './shared';

export const choiceAdapter: FieldAdapter = {
  kind: 'choice',
  match(element) {
    return (
      element instanceof HTMLInputElement &&
      (element.type === 'radio' || element.type === 'checkbox')
    );
  },
  async fill(element, value) {
    const input = element as HTMLInputElement;
    const normalized = normalizeText(value);
    const groupName = input.name;
    const candidates = groupName
      ? Array.from(
          document.querySelectorAll<HTMLInputElement>(
            `input[type="${input.type}"][name="${CSS.escape(groupName)}"]`
          )
        )
      : [input];

    const matched =
      candidates.find(candidate => {
        const label =
          candidate.labels?.[0]?.textContent ||
          candidate.getAttribute('aria-label') ||
          candidate.value ||
          '';
        const text = normalizeText(label);
        const val = normalizeText(candidate.value || '');
        return text === normalized || text.includes(normalized) || normalized.includes(text) || val === normalized;
      }) || null;

    const target = matched || input;
    if (!target.checked) {
      target.click();
      triggerEvents(target);
    }
    await wait(40);
    return target.checked;
  },
  readBack(element) {
    const input = element as HTMLInputElement;
    if (!input.checked) return '';
    return (
      input.labels?.[0]?.textContent ||
      input.getAttribute('aria-label') ||
      input.value ||
      'checked'
    ).trim();
  },
};
