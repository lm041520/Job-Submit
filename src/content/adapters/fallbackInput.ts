import type { FieldAdapter } from './shared';
import { setNativeValue, wait } from './shared';

export const fallbackInputAdapter: FieldAdapter = {
  kind: 'input',
  match() {
    return true;
  },
  async fill(element, value) {
    if (!(element instanceof HTMLInputElement) && !(element instanceof HTMLTextAreaElement)) {
      return false;
    }
    setNativeValue(element, value);
    await wait(40);
    return true;
  },
  readBack(element) {
    if (
      element instanceof HTMLInputElement ||
      element instanceof HTMLTextAreaElement ||
      element instanceof HTMLSelectElement
    ) {
      return element.value.trim();
    }
    return (element.textContent || '').trim();
  },
};
