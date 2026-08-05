import type { FieldAdapter, FillableElement } from './shared';
import { textsMatch, triggerEvents, wait } from './shared';

export const nativeSelectAdapter: FieldAdapter = {
  kind: 'native-select',
  match(element) {
    return element.tagName === 'SELECT';
  },
  async fill(element, value) {
    const select = element as HTMLSelectElement;
    for (let i = 0; i < select.options.length; i++) {
      const option = select.options[i];
      if (
        option.value === value ||
        textsMatch(option.text, value) ||
        option.text.includes(value) ||
        value.includes(option.text)
      ) {
        select.selectedIndex = i;
        triggerEvents(select);
        await wait(40);
        return true;
      }
    }
    return false;
  },
  readBack(element) {
    const select = element as HTMLSelectElement;
    const option = select.options[select.selectedIndex];
    return (option?.text || select.value || '').trim();
  },
};

export function isEmptyNativeSelect(element: FillableElement): boolean {
  if (element.tagName !== 'SELECT') return false;
  const select = element as HTMLSelectElement;
  const option = select.options[select.selectedIndex];
  const text = (option?.text || select.value || '').trim();
  return !text || /请选择|请选|select/i.test(text);
}
