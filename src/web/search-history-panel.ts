/** 顶栏「搜索历史」面板：tab 切换 4 类 scope，默认显示引擎搜索历史 */
import {
  ENGINES,
  SCOPE_TABS,
  engineUrlFor,
  type SearchScope,
} from '../config/search-engines';
import { escapeHtml } from './shared/html-escape';
import { loadEngineIdx, loadModeIdx, readHistory, writeHistory } from './search-store';

/** tab 顺序：引擎搜索置顶（默认页），其余按使用场景排列 */
export const HISTORY_TABS: SearchScope[] = ['search', 'site', 'community', 'literature'];
export const DEFAULT_HISTORY_TAB: SearchScope = 'search';

const LABEL = Object.fromEntries(SCOPE_TABS.map((t) => [t.id, t.label])) as Record<
  SearchScope,
  string
>;

/** 渲染 tab 条 + 当前分类列表 */
export function renderHistoryPanel(body: HTMLElement, active: SearchScope): void {
  const items = readHistory(active);
  const tabs = HISTORY_TABS.map((s) => {
    const n = readHistory(s).length;
    return `<button type="button" role="tab" aria-selected="${s === active}"
      class="history-tab${s === active ? ' active' : ''}" data-history-tab="${s}">
      ${escapeHtml(LABEL[s])}${n > 0 ? `<span class="count-badge">${n}</span>` : ''}
    </button>`;
  }).join('');

  body.innerHTML = `
    <div class="history-tabs" role="tablist" aria-label="搜索类型">${tabs}</div>
    <div class="history-pane" role="tabpanel" aria-label="${escapeHtml(LABEL[active])}">
      ${
        items.length
          ? items
              .map(
                (q) => `<button type="button" class="history-item" data-scope="${active}" data-q="${escapeHtml(q)}">
                  <svg class="h-3.5 w-3.5 shrink-0" aria-hidden="true"><use href="#icon-history"/></svg>
                  <span>${escapeHtml(q)}</span>
                </button>`,
              )
              .join('')
          : '<p class="history-empty">该分类还没有搜索记录</p>'
      }
    </div>`;
}

/** 回放一条历史：站内搜索交给首页 nav-search，其余走该 scope 上次使用的引擎与类型 */
export function replaySearch(scope: SearchScope, q: string): void {
  if (scope === 'site') {
    const input = document.querySelector<HTMLInputElement>('nav-search [data-role="input"]');
    if (input) {
      // 范围芯片只在 ctx 菜单开时渲染，切范围须经 nav-search 的回放事件
      document.dispatchEvent(new CustomEvent('nav-search:replay-site', { detail: q }));
      input.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    // 内容页没有搜索框：带 ?q= 回首页，nav-search 会切站内范围预填
    location.href = `/?q=${encodeURIComponent(q)}`;
    return;
  }

  const idx = loadEngineIdx(scope);
  const engine = ENGINES[scope][idx];
  const modeIdx = loadModeIdx(scope, idx);
  window.open(engineUrlFor(engine, modeIdx, q), '_blank', 'noopener');
}

export function clearScope(scope: SearchScope): void {
  writeHistory(scope, []);
}

export function clearAll(): void {
  SCOPE_TABS.forEach((t) => writeHistory(t.id, []));
}
