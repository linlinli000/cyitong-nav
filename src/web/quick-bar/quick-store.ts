/**
 * 磁贴存储：固定、隐藏、最近使用
 *
 * URL 一律存浏览器规范化后的形态（a.href），字符串比较才成立
 */
import { storageGetJson, storageSetJson } from '../storage';

export interface QuickSite {
  url: string;
  title: string;
  icon: string;
}

export const QUICK_PINNED_KEY = 'nav:pinned-sites';
export const QUICK_HIDDEN_KEY = 'nav:hidden-sites';
export const RECENT_KEY = 'nav:recent-sites';
/** 固定数上限，与磁贴行展示上限一致：满了拒绝新增，不做顶替 */
export const MAX_PINS = 8;
/** 最近使用只留 20 条，展示上限在 quick-bar.ts */
export const MAX_STORE = 20;
/** 打开「添加快捷方式」对话框；detail 带 opener 供关闭后还焦 */
export const QUICK_ADD_OPEN_EVENT = 'nav-quick-add:open';
/** 固定或隐藏变更后派发，quick-bar 据此重渲染 */
export const QUICK_STORE_CHANGED_EVENT = 'quick-store-changed';

/** 只接受 http(s)：存储条目清洗与用户输入校验共用 */
export function isHttpUrl(url: string): boolean {
  try {
    return /^https?:$/.test(new URL(url).protocol);
  } catch {
    return false;
  }
}

/** 读取并清洗：缺字段或非 http(s) 的条目整条丢弃 */
export function loadPins(): QuickSite[] {
  const raw = storageGetJson<QuickSite[]>(QUICK_PINNED_KEY, []);
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (r): r is QuickSite =>
      !!r &&
      typeof r.url === 'string' &&
      isHttpUrl(r.url) &&
      typeof r.title === 'string' &&
      !!r.title &&
      typeof r.icon === 'string',
  );
}

/** 固定项可能含 dataURL 图标，体积大，写失败要交给调用方提示 */
export function savePins(items: QuickSite[]): boolean {
  return storageSetJson(QUICK_PINNED_KEY, items.slice(0, MAX_PINS));
}

export function loadHidden(): Set<string> {
  const raw = storageGetJson<string[]>(QUICK_HIDDEN_KEY, []);
  return new Set(Array.isArray(raw) ? raw.filter((x): x is string => typeof x === 'string') : []);
}

export function saveHidden(urls: Set<string>): void {
  storageSetJson(QUICK_HIDDEN_KEY, [...urls]);
}

/** 最近使用：来源是卡片、搜索结果与磁贴，统一按 a[data-title] 记账，清洗口径同 loadPins */
export function loadRecents(): QuickSite[] {
  const raw = storageGetJson<QuickSite[]>(RECENT_KEY, []);
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (r): r is QuickSite =>
      !!r &&
      typeof r.url === 'string' &&
      isHttpUrl(r.url) &&
      typeof r.title === 'string' &&
      !!r.title &&
      typeof r.icon === 'string',
  );
}

/** 缺 scheme 时补 https:// 再校验；非法或非 http(s) 返回空串 */
export function normalizeUrl(raw: string): string {
  const candidate = /^[a-z][a-z0-9+.-]*:/i.test(raw) ? raw : `https://${raw}`;
  return isHttpUrl(candidate) ? new URL(candidate).href : '';
}
