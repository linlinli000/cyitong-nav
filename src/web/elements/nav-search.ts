/**
 * <nav-search>：站内与引擎搜索
 *
 * 范围、引擎、类型三段选择，外加联想、历史与键盘导航
 */
import {
  ENGINES,
  SCOPE_TABS,
  engineUrlFor,
  isSearchScope,
  placeholderFor,
  type SearchScope,
  type SuggestSource,
} from '../../config/search-engines';
import { queryTokens, searchSites, type SiteRecord } from '../shared/search-utils';
import { NAV_OPEN_CARD_EVENT, toCardData, toCardDataHtml } from '../shared/card-attrs';
import { escapeHtml } from '../shared/html-escape';
import { iconEl } from '../shared/icons';
import { siteIconHtml } from '../shared/site-icon';
import { BREAKPOINT_MD } from '../shared/breakpoints';
import { watchScrollFade } from '../scroll-fade';
import {
  loadEngineIdx,
  loadModeIdx,
  pushHistory,
  readHistory,
  saveEngineIdx,
  saveModeIdx,
  writeHistory,
} from '../search-store';
import { storageGetJson, storageSetJson } from '../storage';

const SCOPE_KEY = 'nav:scope';

function loadScope(): SearchScope {
  const s = storageGetJson<string>(SCOPE_KEY, 'search');
  return isSearchScope(s) ? s : 'search';
}

/** 命中词高亮：按原文定位再分段转义，不在转义后的文本上匹配，免得误伤实体名 */
function markHit(text: string, tokens: string[]): string {
  if (!text) return '';
  if (tokens.length === 0) return escapeHtml(text);
  const re = new RegExp(
    tokens.filter(Boolean).map((tk) => tk.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'),
    'gi',
  );
  let out = '';
  let last = 0;
  for (const m of text.matchAll(re)) {
    const i = m.index ?? 0;
    out += escapeHtml(text.slice(last, i)) + `<mark class="search-hit">${escapeHtml(m[0])}</mark>`;
    last = i + m[0].length;
  }
  return out + escapeHtml(text.slice(last));
}

function extractSugs(shape: SuggestSource['shape'], data: unknown): string[] {
  const out: string[] = [];
  if (shape === 'su') {
    const sugs = (data as { s?: unknown }).s;
    if (Array.isArray(sugs)) out.push(...sugs.filter((w): w is string => typeof w === 'string'));
  } else if (shape === 'pair') {
    if (Array.isArray(data) && Array.isArray(data[1])) {
      out.push(...data[1].filter((w): w is string => typeof w === 'string'));
    }
  } else {
    const results = (data as { AS?: { Results?: { Suggests?: { Txt?: unknown }[] }[] } }).AS?.Results;
    for (const r of results ?? []) {
      for (const s of r.Suggests ?? []) {
        if (typeof s.Txt === 'string') out.push(s.Txt);
      }
    }
  }
  return [...new Set(out)].slice(0, 8);
}

class NavSearch extends HTMLElement {
  private scope: SearchScope = loadScope();
  private engineIdx = 0;
  private modeIdx = 0;
  private query = '';
  private records: SiteRecord[] = [];
  private results: SiteRecord[] = [];
  private tokens: string[] = [];
  private history: string[] = [];
  private cursor = -1;
  private rowEls: HTMLElement[] = [];
  private panel: 'history' | 'results' | 'suggest' = 'results';
  private sugs: string[] = [];
  private sugQuery = '';
  private sugTimer: ReturnType<typeof setTimeout> | undefined;
  private sugGen = 0;

  private input: HTMLInputElement | null = null;
  private dropdown: HTMLElement | null = null;
  private ctxBtn: HTMLButtonElement | null = null;
  private ctxLabel: HTMLElement | null = null;
  private ctxMenu: HTMLElement | null = null;
  private stopFades: (() => void)[] = [];

  private onDocKeydown = (e: KeyboardEvent): void => {
    if (e.isComposing) return;
    const tag = (e.target as HTMLElement).tagName;
    if (e.key === '/' && tag !== 'INPUT' && tag !== 'TEXTAREA' && !e.metaKey && !e.ctrlKey && !e.altKey) {
      e.preventDefault();
      this.input?.focus();
    }
  };

  private onDocClick = (e: MouseEvent): void => {
    // 选中项重渲染后已摘出 DOM，contains 会误判，改按传播路径判断归属
    if (e.composedPath().includes(this)) return;
    this.hideDropdown();
    this.closeCtxMenu();
  };

  /** 顶栏历史回放站内条目：切到站内范围并回填 */
  private onReplaySite = (e: Event): void => {
    const q = (e as CustomEvent<string>).detail;
    if (typeof q !== 'string' || !q.trim()) return;
    this.switchScope('site');
    this.query = q;
    if (this.input) {
      this.input.value = q;
      this.input.focus({ preventScroll: true });
    }
    this.updateDropdown();
  };

  connectedCallback(): void {
    this.records = this.readIndex();
    this.engineIdx = loadEngineIdx(this.scope);
    this.history = readHistory(this.scope);
    this.cacheRefs();
    this.applyScopeState();
    // ?q= 的语义即站内搜索（JSON-LD SearchAction），先切范围再填
    const urlQ = new URLSearchParams(location.search).get('q');
    if (urlQ) {
      this.switchScope('site');
      this.query = urlQ;
      if (this.input) this.input.value = urlQ;
      this.updateDropdown();
    }
    // 桌面精确指针才自动聚焦，触屏不抢焦点
    if (window.matchMedia(`(min-width: ${BREAKPOINT_MD}px) and (pointer: fine)`).matches) {
      this.input?.focus({ preventScroll: true });
    }
    this.stopFades = [...this.querySelectorAll<HTMLElement>('[data-fade-x]')].map((el) =>
      watchScrollFade(el),
    );

    this.addEventListener('input', this.onInput);
    this.addEventListener('focusin', this.onFocusIn);
    this.addEventListener('click', this.onClick);
    this.addEventListener('keydown', this.onKeydown);
    document.addEventListener('keydown', this.onDocKeydown);
    document.addEventListener('click', this.onDocClick);
    document.addEventListener('nav-search:replay-site', this.onReplaySite);
  }

  disconnectedCallback(): void {
    this.stopFades.forEach((stop) => stop());
    this.stopFades = [];
    this.invalidateSugs();
    document.removeEventListener('keydown', this.onDocKeydown);
    document.removeEventListener('click', this.onDocClick);
    document.removeEventListener('nav-search:replay-site', this.onReplaySite);
  }

  private readIndex(): SiteRecord[] {
    try {
      const el = document.getElementById('site-index');
      if (!el?.textContent) return [];
      return JSON.parse(el.textContent) as SiteRecord[];
    } catch {
      return [];
    }
  }

  private cacheRefs(): void {
    this.input = this.querySelector<HTMLInputElement>('[data-role="input"]');
    this.dropdown = this.querySelector<HTMLElement>('[data-role="dropdown"]');
    this.ctxBtn = this.querySelector<HTMLButtonElement>('[data-role="ctx-btn"]');
    this.ctxLabel = this.querySelector<HTMLElement>('[data-role="ctx-label"]');
    this.ctxMenu = this.querySelector<HTMLElement>('[data-role="ctx-menu"]');
  }

  private applyScopeState(): void {
    // 类型下标与 UI 解耦：类型按钮不在 DOM 时，占位符与搜索 URL 仍要用
    this.modeIdx = loadModeIdx(this.scope, this.engineIdx);
    this.syncCtxLabel();
    if (this.ctxMenu && !this.ctxMenu.hidden) this.renderCtxMenu();
    if (this.input) this.input.placeholder = this.currentPlaceholder();
  }

  // MARK: - 上下文芯片

  private syncCtxLabel(): void {
    if (!this.ctxLabel) return;
    if (this.scope === 'site') {
      this.ctxLabel.innerHTML = `${iconEl('logo', 'h-3.5 w-3.5 shrink-0')}<span>站内</span>`;
      this.ctxBtn?.setAttribute('aria-label', '搜索范围：站内');
      return;
    }
    // 标签只显示引擎与类型，范围交给菜单和占位符；没有类型时显示引擎名
    const engine = ENGINES[this.scope][this.engineIdx];
    const mode = engine.modes?.[this.modeIdx];
    const text = mode?.label ?? engine.name;
    this.ctxLabel.innerHTML = `${iconEl(engine.icon, 'h-3.5 w-3.5 shrink-0')}<span>${escapeHtml(text)}</span>`;
    this.ctxBtn?.setAttribute('aria-label', `搜索范围：${text}`);
  }

  private renderCtxMenu(): void {
    if (!this.ctxMenu) return;
    const scopeGroup = this.ctxGroup(
      '范围',
      SCOPE_TABS.map(
        (t) => `
      <button type="button" role="option" aria-selected="${t.id === this.scope}" data-pick-scope="${t.id}"
        class="ctx-item${t.id === this.scope ? ' active' : ''}">${t.icon ? iconEl(t.icon, 'h-3.5 w-3.5 shrink-0') : ''}${escapeHtml(t.label)}</button>`,
      ).join(''),
    );
    if (this.scope === 'site') {
      this.ctxMenu.innerHTML = scopeGroup;
      return;
    }
    const engine = ENGINES[this.scope][this.engineIdx];
    const engineGroup = this.ctxGroup(
      '引擎',
      ENGINES[this.scope]
        .map(
          (e, i) => `
        <button type="button" role="option" aria-selected="${i === this.engineIdx}"
          data-pick-engine="${i}"
          class="ctx-item${i === this.engineIdx ? ' active' : ''}">
          ${iconEl(e.icon, 'h-3.5 w-3.5 shrink-0')}${escapeHtml(e.name)}
        </button>`,
        )
        .join(''),
    );
    const modeGroup = engine.modes?.length
      ? this.ctxGroup(
          '类型',
          engine.modes
            .map(
              (m, i) => `
            <button type="button" role="option" aria-selected="${i === this.modeIdx}" data-pick-mode="${i}"
              class="ctx-item${i === this.modeIdx ? ' active' : ''}">${escapeHtml(m.label)}</button>`,
            )
            .join(''),
        )
      : '';
    this.ctxMenu.innerHTML = scopeGroup + engineGroup + modeGroup;
  }

  /** listbox 的子级只能是 option 或 group，分组标题对读屏隐藏 */
  private ctxGroup(label: string, items: string): string {
    return `<div class="ctx-cap" aria-hidden="true">${label}</div><div class="ctx-row" role="group" aria-label="${label}">${items}</div>`;
  }

  private toggleCtxMenu(): void {
    if (!this.ctxMenu || !this.ctxBtn) return;
    const open = this.ctxMenu.hidden;
    if (open) {
      this.hideDropdown();
      this.renderCtxMenu();
    }
    this.ctxMenu.hidden = !open;
    this.ctxBtn.setAttribute('aria-expanded', String(open));
  }

  private closeCtxMenu(): void {
    if (this.ctxMenu && !this.ctxMenu.hidden) this.ctxMenu.hidden = true;
    this.ctxBtn?.setAttribute('aria-expanded', 'false');
  }

  private currentPlaceholder(): string {
    if (this.scope === 'site') return placeholderFor(this.scope, this.engineIdx);
    const engine = ENGINES[this.scope][this.engineIdx];
    const mode = engine.modes?.[this.modeIdx];
    return mode ? `在 ${engine.name} 搜索${mode.label}…` : placeholderFor(this.scope, this.engineIdx);
  }

  // MARK: - 事件委托

  private onInput = (e: Event): void => {
    if (e.target !== this.input) return;
    this.query = this.input!.value;
    this.cursor = -1;
    this.updateDropdown();
  };

  private onFocusIn = (e: FocusEvent): void => {
    if (e.target !== this.input) return;
    // 输入框接管时收起 ctx 菜单，两个面板不并存
    this.closeCtxMenu();
    if (this.query) this.updateDropdown();
    else this.showHistory();
  };

  private onClick = (e: MouseEvent): void => {
    const t = e.target as HTMLElement;

    if (t.closest('[data-role="ctx-btn"]')) {
      this.toggleCtxMenu();
      return;
    }
    const pickScope = t.closest<HTMLButtonElement>('[data-pick-scope]');
    if (pickScope) {
      const scope = pickScope.dataset.pickScope;
      if (isSearchScope(scope)) {
        this.switchScope(scope);
        this.renderCtxMenu();
        this.ctxBtn?.focus();
      }
      return;
    }
    // 引擎项只在当前 scope 的菜单里渲染，无需再校验
    const pickEngine = t.closest<HTMLButtonElement>('[data-pick-engine]');
    if (pickEngine) {
      this.setEngine(Number(pickEngine.dataset.pickEngine));
      this.renderCtxMenu();
      this.ctxBtn?.focus();
      return;
    }
    const pickMode = t.closest<HTMLButtonElement>('[data-pick-mode]');
    if (pickMode) {
      this.setMode(Number(pickMode.dataset.pickMode));
      this.renderCtxMenu();
      this.ctxBtn?.focus();
      return;
    }

    if (t.closest('[data-role="submit"]')) {
      this.doSearch();
      return;
    }
    const sugBtn = t.closest<HTMLButtonElement>('button[data-sug]');
    if (sugBtn) {
      this.query = sugBtn.dataset.sug ?? '';
      if (this.input) this.input.value = this.query;
      this.cursor = -1;
      this.doSearch();
      return;
    }
    const histBtn = t.closest<HTMLButtonElement>('[data-history]');
    if (histBtn) {
      this.applyHistory(histBtn.dataset.history ?? '');
      return;
    }
    if (t.closest('[data-clear-history]')) {
      this.history = [];
      writeHistory(this.scope, []);
      this.showHistory();
      return;
    }
    const resultLink = t.closest<HTMLAnchorElement>('a[data-title]');
    if (resultLink) {
      this.saveHistory(this.query.trim());
    }
  };

  private onKeydown = (e: KeyboardEvent): void => {
    if (e.isComposing) return;
    const t = e.target as HTMLElement;
    // Esc 对芯片与菜单同样生效；方向键与 Enter 只在输入框内
    const onCtx = t.closest('[data-role="ctx-btn"], [data-role="ctx-menu"]') != null;
    if (t !== this.input && !onCtx) return;
    switch (e.key) {
      case 'Escape':
        if (this.ctxMenu && !this.ctxMenu.hidden) {
          this.closeCtxMenu();
          // 菜单已消费 Esc，阻断传播，免得文档级监听连带反应
          e.stopPropagation();
        } else if (t === this.input) {
          this.query = '';
          this.input!.value = '';
          this.hideDropdown();
        }
        e.preventDefault();
        break;
      case 'ArrowDown':
        if (t !== this.input) return;
        this.moveCursor(1);
        e.preventDefault();
        break;
      case 'ArrowUp':
        if (t !== this.input) return;
        this.moveCursor(-1);
        e.preventDefault();
        break;
      case 'Enter':
        if (t !== this.input) return;
        this.doSearch();
        e.preventDefault();
        break;
    }
  };

  // MARK: - 状态切换

  private switchScope(scope: SearchScope): void {
    if (scope === this.scope) return;
    this.scope = scope;
    storageSetJson(SCOPE_KEY, scope);
    this.engineIdx = loadEngineIdx(scope);
    this.history = readHistory(scope);
    this.query = '';
    this.cursor = -1;
    if (this.input) this.input.value = '';
    this.invalidateSugs();
    this.hideDropdown();
    this.applyScopeState();
  }

  private setEngine(i: number): void {
    this.engineIdx = i;
    saveEngineIdx(this.scope, i);
    this.applyScopeState();
    this.invalidateSugs();
    if (this.query.trim()) this.updateDropdown();
  }

  private setMode(i: number): void {
    this.modeIdx = i;
    saveModeIdx(this.scope, this.engineIdx, i);
    this.applyScopeState();
  }

  // MARK: - 下拉面板

  private updateDropdown(): void {
    if (!this.dropdown) return;
    if (!this.query.trim()) {
      this.showHistory();
      return;
    }
    if (this.scope === 'site') {
      this.tokens = queryTokens(this.query);
      this.results = searchSites(this.records, this.query);
      this.renderResults();
      this.showDropdown();
    } else {
      this.scheduleSuggest();
    }
  }

  // MARK: - 引擎联想

  private scheduleSuggest(): void {
    clearTimeout(this.sugTimer);
    const q = this.query.trim();
    // 换了词就清空旧联想，免得 Enter 搜到上一个词
    if (q !== this.sugQuery) this.sugs = [];
    this.renderSuggest();
    if (!q || q === this.sugQuery) return;
    this.sugTimer = setTimeout(() => this.fetchSuggest(q), 300);
  }

  private fetchSuggest(q: string): void {
    const src = ENGINES[this.scope][this.engineIdx]?.suggest;
    if (!src) return;
    const gen = ++this.sugGen;
    const cbName = `navSugCb${gen}`;
    const globalWin = window as unknown as Record<string, unknown>;
    const script = document.createElement('script');
    const cleanup = (): void => {
      script.remove();
      // 留空函数：百度响应没有 typeof 守卫，delete 后迟到的回调会抛 ReferenceError
      globalWin[cbName] = () => {};
    };
    const done = (words: string[]): void => {
      if (gen !== this.sugGen) return;
      this.sugs = words;
      // 失败不缓存，同词可重试
      if (words.length > 0) this.sugQuery = q;
      if (q === this.query.trim()) this.renderSuggest();
    };
    // 4s 兜底：脚本迟迟不回调时回落成保底行
    setTimeout(() => {
      if (script.isConnected) {
        cleanup();
        done([]);
      }
    }, 4000);
    globalWin[cbName] = (data: unknown) => {
      cleanup();
      done(extractSugs(src.shape, data));
    };
    script.onerror = () => {
      cleanup();
      done([]);
    };
    script.src = src.url.replace('{q}', encodeURIComponent(q)).replace('{cb}', cbName);
    document.head.append(script);
  }

  private renderSuggest(): void {
    const d = this.dropdown!;
    this.panel = 'suggest';
    if (this.sugs.length === 0) {
      const engine = ENGINES[this.scope][this.engineIdx];
      const mode = engine.modes?.[this.modeIdx];
      d.innerHTML = `
        <div role="option" aria-selected="false" aria-disabled="true" class="flex items-center gap-3 px-4 py-3 text-sm text-muted">
          ${iconEl('search', 'h-4 w-4')}
          <span>按回车在 <span class="text-brand">${engine.name}</span> 中搜索${mode ? `<span class="text-brand">${escapeHtml(mode.label)}</span>` : ''}「<span class="text-ink">${escapeHtml(this.query.trim())}</span>」</span>
        </div>${this.footerHtml('跳转')}`;
      this.rowEls = [];
      this.showDropdown();
      return;
    }
    const tokens = queryTokens(this.query);
    d.innerHTML = `
      ${this.sugs
        .map(
          (sug, i) => `
          <button type="button" role="option" aria-selected="false" id="nav-search-opt-${i}"
            data-sug="${escapeHtml(sug)}"
            class="flex w-full items-center gap-2.5 px-3 py-2 text-left text-sm text-ink transition-colors hover:bg-surface/60">
            <span class="shrink-0 text-muted">${iconEl('search', 'h-3.5 w-3.5')}</span>
            <span class="min-w-0 truncate">${markHit(sug, tokens)}</span>
          </button>`,
        )
        .join('')}
      ${this.footerHtml('跳转')}`;
    this.rowEls = [...d.querySelectorAll<HTMLButtonElement>('button[data-sug]')];
    this.applyCursor();
    this.showDropdown();
  }

  /** 底部键盘提示，键帽样式在 base.css */
  private footerHtml(enterLabel: string): string {
    return `
      <div class="sticky bottom-0 z-(--z-content) hidden items-center gap-4 border-t border-line/60 bg-float px-3 py-1.5 text-note text-muted md:flex">
        <span class="flex items-center gap-1.5"><kbd>↑</kbd><kbd>↓</kbd>切换</span>
        <span class="flex items-center gap-1.5"><kbd>Enter</kbd>${enterLabel}</span>
      </div>`;
  }

  private invalidateSugs(): void {
    clearTimeout(this.sugTimer);
    this.sugGen++;
    this.sugs = [];
    this.sugQuery = '';
  }

  private renderResults(): void {
    const d = this.dropdown!;
    this.panel = 'results';
    if (this.results.length === 0) {
      d.innerHTML = `<div class="px-4 py-10 text-center text-sm text-muted">未找到相关链接，试试换个关键词</div>${this.footerHtml('跳转')}`;
      this.rowEls = [];
      return;
    }
    d.innerHTML = this.results
      .map(
        (r, i) => `
        <a href="${escapeHtml(r.url)}" target="_blank" rel="noopener noreferrer"${toCardDataHtml(toCardData(r))}
          role="option" aria-selected="false" id="nav-search-opt-${i}"
          title="${escapeHtml(`${r.title} · ${r.catName}/${r.subName}（首字母 ${r.pinyinFirst}）`)}"
          class="flex items-center gap-3 px-3 py-2 transition-colors hover:bg-surface/60">
          ${siteIconHtml(r.icon, r.title, 'h-8 w-8 shrink-0 rounded-(--r-md) object-cover')}
          <span class="min-w-0 flex-1">
            <span class="flex min-w-0 items-center gap-1.5">
              <span class="min-w-0 truncate text-sm text-ink">${markHit(r.title, this.tokens)}</span>
              ${r.badge ? `<span class="tile-badge">${escapeHtml(r.badge)}</span>` : ''}
            </span>
            ${r.desc ? `<span class="mt-0.5 block truncate text-note text-muted">${markHit(r.desc, this.tokens)}</span>` : ''}
          </span>
          <span class="flex shrink-0 items-center pl-2">
            <span class="max-w-36 truncate rounded-full border border-line/80 bg-surface/70 px-1.5 py-px text-chip text-muted">${escapeHtml(r.catName)} · ${escapeHtml(r.subName)}</span>
          </span>
        </a>`,
      )
      .join('')
      + this.footerHtml('跳转');
    this.rowEls = [...d.querySelectorAll<HTMLAnchorElement>('a[data-title]')];
    this.applyCursor();
  }

  private applyCursor(): void {
    this.rowEls.forEach((a, i) => {
      const active = i === this.cursor;
      a.classList.toggle('search-row-active', active);
      a.setAttribute('aria-selected', String(active));
    });
    const active = this.cursor >= 0 ? this.rowEls[this.cursor] : null;
    if (active?.id) this.input?.setAttribute('aria-activedescendant', active.id);
    else this.input?.removeAttribute('aria-activedescendant');
  }

  private showHistory(): void {
    const d = this.dropdown;
    if (!d) return;
    if (this.history.length === 0) {
      this.hideDropdown();
      return;
    }
    this.cursor = -1;
    this.panel = 'history';
    d.innerHTML = `
      <div class="sticky top-0 z-(--z-content) flex items-center justify-between border-b border-line/60 bg-float px-3 py-2 text-note text-muted">
        <span>最近搜索</span>
        <button type="button" data-clear-history class="rounded px-1.5 py-0.5 transition-colors hover:text-ink">清空</button>
      </div>
      ${this.history
        .map(
          (h, i) => `
          <button type="button" data-history="${escapeHtml(h)}"
            role="option" aria-selected="false" id="nav-search-hist-${i}"
            class="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-ink transition-colors hover:bg-surface/60">
            <span class="text-muted">${iconEl('history', 'h-3.5 w-3.5')}</span>
            <span class="truncate">${escapeHtml(h)}</span>
          </button>`,
        )
        .join('')}
      ${this.footerHtml(this.scope === 'site' ? '填入' : '跳转')}
    `;
    this.rowEls = [...d.querySelectorAll<HTMLButtonElement>('button[data-history]')];
    this.showDropdown();
  }

  private showDropdown(): void {
    if (!this.dropdown) return;
    this.closeCtxMenu();
    this.dropdown.hidden = false;
    this.input?.setAttribute('aria-expanded', 'true');
  }

  private hideDropdown(): void {
    if (!this.dropdown) return;
    this.dropdown.hidden = true;
    this.cursor = -1;
    this.rowEls = [];
    this.panel = 'results';
    this.input?.setAttribute('aria-expanded', 'false');
    this.input?.removeAttribute('aria-activedescendant');
    // 作废在途联想，防迟到响应把面板顶回来
    clearTimeout(this.sugTimer);
    this.sugGen++;
  }

  // MARK: - 键盘导航与搜索

  private moveCursor(dir: number): void {
    const n = this.rowEls.length;
    if (n === 0) return;
    this.cursor = (this.cursor + dir + n) % n;
    this.applyCursor();
    this.rowEls[this.cursor]?.scrollIntoView({ block: 'nearest' });
  }

  private doSearch(): void {
    if (this.panel === 'history') {
      // 必须在空查询守卫之前：历史面板下输入框是空的
      const picked = this.rowEls[this.cursor]?.getAttribute('data-history') ?? this.history[0];
      if (picked) {
        this.applyHistory(picked);
        return;
      }
    }
    const q = this.query.trim();
    if (!q) return;
    this.closeCtxMenu();

    if (this.scope === 'site') {
      const target = this.cursor >= 0 && this.results[this.cursor] ? this.results[this.cursor] : this.results[0];
      if (target) this.openResult(target);
    } else {
      const engine = ENGINES[this.scope][this.engineIdx];
      const sug = this.cursor >= 0 ? (this.rowEls[this.cursor] as HTMLButtonElement | undefined)?.dataset.sug : undefined;
      if (sug) {
        this.query = sug;
        if (this.input) this.input.value = sug;
      }
      window.open(engineUrlFor(engine, this.modeIdx, this.query.trim()), '_blank', 'noopener');
    }
    this.saveHistory(this.query.trim());
    this.hideDropdown();
  }

  private openResult(r: SiteRecord): void {
    const data = toCardData(r);
    if (!data.qr && !data.entries) {
      window.open(r.url, '_blank', 'noopener');
      return;
    }
    const open = new CustomEvent(NAV_OPEN_CARD_EVENT, { detail: data, bubbles: true, cancelable: true });
    this.dispatchEvent(open);
    if (!open.defaultPrevented) window.open(r.url, '_blank', 'noopener');
  }

  /** 站内只回填待选，其余范围回填后直接搜索 */
  private applyHistory(q: string): void {
    this.query = q;
    if (this.input) this.input.value = q;
    this.cursor = -1;
    if (this.scope === 'site') {
      this.updateDropdown();
      return;
    }
    // 先把 panel 挪出 history，防止 doSearch 重入历史分支
    this.panel = 'results';
    this.doSearch();
  }

  private saveHistory(q: string): void {
    this.history = pushHistory(this.scope, q, this.history);
  }
}

customElements.define('nav-search', NavSearch);
