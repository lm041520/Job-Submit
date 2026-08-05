import type { ControlKind } from '../../shared/types';
import { antSelectAdapter } from './antSelect';
import { choiceAdapter } from './choice';
import { antDateAdapter, calendarDateAdapter, elDateAdapter, udDateAdapter } from './dateAdapters';
import { elSelectAdapter } from './elSelect';
import { fallbackInputAdapter } from './fallbackInput';
import { genericSelectAdapter } from './genericSelect';
import { nativeSelectAdapter } from './nativeSelect';
import type { FieldAdapter, FillableElement } from './shared';
import { textsMatch } from './shared';
import { udSelectAdapter } from './udSelect';

/** 优先级：专用组件 > 日期 > 通用下拉 > 原生 > 兜底输入 */
const ADAPTERS: FieldAdapter[] = [
  choiceAdapter,
  udSelectAdapter,
  antSelectAdapter,
  elSelectAdapter,
  udDateAdapter,
  antDateAdapter,
  elDateAdapter,
  calendarDateAdapter,
  genericSelectAdapter,
  nativeSelectAdapter,
  fallbackInputAdapter,
];

export function resolveAdapter(element: FillableElement): FieldAdapter {
  for (const adapter of ADAPTERS) {
    if (adapter.match(element)) return adapter;
  }
  return fallbackInputAdapter;
}

export function detectControlKind(element: FillableElement): ControlKind {
  return resolveAdapter(element).kind;
}

export function valuesLooselyEqual(expected: string, actual: string): boolean {
  if (!expected) return !actual;
  if (!actual) return false;
  if (textsMatch(expected, actual)) return true;
  // 日期宽松：只比年月
  const exp = expected.match(/(\d{4})\D+(\d{1,2})/);
  const act = actual.match(/(\d{4})\D+(\d{1,2})/);
  if (exp && act) {
    return exp[1] === act[1] && Number(exp[2]) === Number(act[2]);
  }
  return false;
}

export type { FieldAdapter, FillableElement };
export { textsMatch };
