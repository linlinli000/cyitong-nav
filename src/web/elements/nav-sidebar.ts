/** <nav-sidebar>：分类手风琴、滚动高亮、移动抽屉、桌面折叠 */
import { SidebarFlyout } from '../sidebar-flyout';
import { lockScroll, unlockScroll } from '../scroll-lock';
import { announceOverlayOpen, isDialogEsc, onOverlayOpen } from '../overlay';
import { BREAKPOINT_LG } from '../shared/breakpoints';
import { scrollBehavior } from '../motion';
import { createFocusTrap, type FocusTrap } from '../focus-trap';
import type { NavCatTabs } from './nav-cat-tabs';

/** 滚动高亮的判定线：视口高度的 18% */
const SPY_ANCHOR = 0.18;

class NavSidebar extends HTMLElement {
  private aside: HTMLElement | null = null;
  private backdrop: HTMLElement | null = null;
  private drawerShown = false;
  private mobileOpener: HTMLElement | null = null;
  private observer: IntersectionObserver | null = null;
  private sections: HTMLElement[] = [];
  private lastActive = '';

  private flyout = new SidebarFlyout(this, () => this.isCollapsed());
  private mqLg: MediaQueryList | null = null;
  private trap: FocusTrap | null = null;

  private onMqLgChange = (e: MediaQueryListEvent): void => {
    if (e.matches && this.drawerOpen()) this.closeDrawer();
    else this.syncDrawerSemantics();
  };

  private onDocClick = (e: MouseEvent): void => {
    if ((e.target as Element).closest('[data-sidebar-toggle]')) {
      e.preventDefault();
      // 移动端「收起」等于关抽屉，桌面端才是折叠成图标条
      if (window.innerWidth < BREAKPOINT_LG) {
        if (this.drawerOpen()) this.closeDrawer();
        return;
      }
      this.toggleRail();
      return;
    }
    const opener = (e.target as Element).closest<HTMLElement>('[data-mobile-nav-open]');
    if (opener) {
      e.preventDefault();
      // 同一个按钮兼作关闭，此时图标已切成 ×
      if (this.drawerOpen()) {
        this.closeDrawer();
        return;
      }
      this.mobileOpener = opener;
      this.openDrawer();
    }
  };

  /** 让位订阅：其他浮层打开时收起自家抽屉 */
  private unyield: (() => void) | null = null;

  private onSubLinkClick = (e: MouseEvent): void => {
    const link = (e.target as Element).closest<HTMLAnchorElement>('a.sub-link[data-sub-id]');
    if (!link) return;
    // 内容页的子链接指向首页锚点，交给浏览器导航
    if (!link.getAttribute('href')?.startsWith('#')) return;
    e.preventDefault();
    this.closeDrawer();
    this.focusCategory(link.dataset.cat, link.dataset.subId ?? '');
  };

  private onDocKeydown = (e: KeyboardEvent): void => {
    if (e.key !== 'Escape') return;
    // 焦点在 modal dialog 里时 Esc 归它，侧栏不连带关闭
    if (isDialogEsc(e)) return;
    if (this.flyout.isOpen()) {
      this.flyout.close(true);
      return;
    }
    // 只在自家抽屉打开时收起
    if (this.drawerOpen()) this.closeDrawer();
  };

  private onToggleClick = (e: MouseEvent): void => {
    const toggle = (e.target as Element).closest<HTMLElement>('.sidebar-cat-toggle');
    if (!toggle) return;
    const group = toggle.closest<HTMLElement>('.sidebar-group');
    if (!group) return;

    const hitChevron = !!(e.target as Element).closest('.sidebar-chevron');

    if (window.innerWidth >= BREAKPOINT_LG) {
      if (this.isCollapsed()) {
        this.jumpToCategory(group);
        return;
      }
      this.setGroupOpen(group, !group.classList.contains('open'));
      if (!hitChevron) this.jumpToCategory(group);
      return;
    }
    this.setGroupOpen(group, !group.classList.contains('open'));
  };

  private onBackdropClick = (): void => this.closeDrawer();

  connectedCallback(): void {
    this.aside = this.querySelector('#sidebar');
    this.backdrop = this.querySelector('[data-sidebar-backdrop]');
    if (this.aside) this.trap = createFocusTrap(this.aside);

    this.initCollapse();
    this.initSpy();
    this.initDrawer();
    this.initFlyout();
    this.syncToggleState();
    this.syncDrawerSemantics();
  }

  disconnectedCallback(): void {
    this.trap?.deactivate();
    this.observer?.disconnect();
    this.mqLg?.removeEventListener('change', this.onMqLgChange);
    document.removeEventListener('click', this.onDocClick);
    document.removeEventListener('keydown', this.onDocKeydown);
    this.unyield?.();
    this.removeEventListener('click', this.onToggleClick);
    this.removeEventListener('click', this.onSubLinkClick);
    this.removeEventListener('pointerover', this.flyout.onPointerOver);
    this.removeEventListener('pointerout', this.flyout.onPointerOut);
    this.removeEventListener('focusin', this.flyout.onFocusIn);
    this.removeEventListener('focusout', this.flyout.onFocusOut);
    this.removeEventListener('keydown', this.flyout.onKeydown);
    this.removeEventListener('click', this.flyout.onItemClick);
    this.backdrop?.removeEventListener('click', this.onBackdropClick);
    this.flyout.destroy();
    if (this.drawerOpen()) unlockScroll();
  }

  // MARK: - 折叠与展开

  private drawerOpen(): boolean {
    return this.drawerShown;
  }

  // .open 与 aria-expanded 只在这里一起切换
  private setGroupOpen(group: HTMLElement, open: boolean): void {
    group.classList.toggle('open', open);
    group.querySelector<HTMLElement>('.sidebar-cat-toggle')?.setAttribute('aria-expanded', String(open));
  }

  private initCollapse(): void {
    this.addEventListener('click', this.onToggleClick);
  }

  // MARK: - 滚动高亮

  private initSpy(): void {
    this.sections = [...document.querySelectorAll<HTMLElement>('[data-spy]')];
    this.observer = new IntersectionObserver(() => this.syncActive(), {
      rootMargin: `0px 0px -${Math.round((1 - SPY_ANCHOR) * 100)}% 0px`,
      threshold: 0,
    });
    this.sections.forEach((sec) => this.observer?.observe(sec));
  }

  private syncActive(): void {
    if (!this.sections.length) return;
    if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2) {
      this.setActive(this.sections[this.sections.length - 1].id);
      return;
    }
    const anchor = window.innerHeight * SPY_ANCHOR;
    let best = this.sections[0].id;
    for (const sec of this.sections) {
      if (sec.getBoundingClientRect().top > anchor) break;
      best = sec.id;
    }
    this.setActive(best);
  }

  private setActive(id: string): void {
    if (id === this.lastActive) return;
    this.lastActive = id;

    this.querySelectorAll<HTMLElement>('.sidebar-cat-link').forEach((link) => {
      const match = link.closest<HTMLElement>('.sidebar-group')?.dataset.cat === id;
      link.classList.toggle('active', match);
      if (match) link.setAttribute('aria-current', 'true');
      else link.removeAttribute('aria-current');
    });

    // 侧栏只列主分类，子分类点开才见；这里只同步高亮与滚动位置
    const group = this.querySelector<HTMLElement>(`.sidebar-group[data-cat="${id}"]`);
    if (group) {
      group.scrollIntoView({ block: 'nearest', behavior: scrollBehavior() });
    }
  }

  // MARK: - 图标条

  private isCollapsed(): boolean {
    return !!this.aside?.classList.contains('is-collapsed') && window.innerWidth >= BREAKPOINT_LG;
  }

  /** 折叠态只活在本次会话，不写 localStorage；桌面端每次加载都默认展开 */
  private toggleRail(): void {
    this.aside?.classList.toggle('is-collapsed');
    this.syncToggleState();
    this.flyout.close(false);
  }

  private syncToggleState(): void {
    const collapsed = this.aside?.classList.contains('is-collapsed') ?? false;
    document.querySelectorAll<HTMLElement>('[data-sidebar-toggle]').forEach((btn) => {
      btn.setAttribute('aria-expanded', String(!collapsed));
      btn.setAttribute('aria-label', collapsed ? '展开侧边栏' : '收起侧边栏');
    });
  }

  private jumpToCategory(group: HTMLElement): void {
    this.flyout.close(false);
    this.focusCategory(group.dataset.cat, '');
  }

  /** 滚到分类块并切 tab，侧栏分类项与子链接共用 */
  private focusCategory(cat: string | undefined, filter: string): void {
    if (!cat) return;
    const section = document.querySelector<HTMLElement>(`[data-cat-block="${cat}"]`);
    if (!section) {
      // 内容页没有分类区块：回首页锚点，页内也没有分类块就静默
      if (!document.querySelector('[data-cat-block]')) window.location.href = `/#${cat}`;
      return;
    }
    section.querySelector<NavCatTabs>('nav-cat-tabs')?.activate(filter);
    section.scrollIntoView({ behavior: scrollBehavior(), block: 'start' });
    this.setActive(cat);
  }

  // MARK: - 收起态浮层

  private initFlyout(): void {
    this.flyout.mount();
    this.addEventListener('pointerover', this.flyout.onPointerOver);
    this.addEventListener('pointerout', this.flyout.onPointerOut);
    this.addEventListener('focusin', this.flyout.onFocusIn);
    this.addEventListener('focusout', this.flyout.onFocusOut);
    this.addEventListener('keydown', this.flyout.onKeydown);
    this.addEventListener('click', this.flyout.onItemClick);
  }

  // MARK: - 移动端抽屉

  private initDrawer(): void {
    document.addEventListener('click', this.onDocClick);
    document.addEventListener('keydown', this.onDocKeydown);
    this.unyield = onOverlayOpen('sidebar', () => {
      if (this.drawerOpen()) this.closeDrawer();
    });
    this.mqLg = window.matchMedia(`(min-width: ${BREAKPOINT_LG}px)`);
    this.mqLg.addEventListener('change', this.onMqLgChange);

    this.backdrop?.addEventListener('click', this.onBackdropClick);

    this.addEventListener('click', this.onSubLinkClick);
  }

  /** 关闭的移动抽屉不可聚焦、不可被读屏访问；桌面侧栏常驻，不加模态语义 */
  private syncDrawerSemantics(): void {
    const aside = this.aside;
    if (!aside) return;
    if (window.innerWidth >= BREAKPOINT_LG) {
      aside.removeAttribute('inert');
      aside.removeAttribute('aria-hidden');
      aside.removeAttribute('role');
      aside.removeAttribute('aria-modal');
      aside.removeAttribute('aria-label');
      return;
    }
    if (this.drawerShown) {
      aside.removeAttribute('inert');
      aside.removeAttribute('aria-hidden');
      aside.setAttribute('role', 'dialog');
      aside.setAttribute('aria-modal', 'true');
      aside.setAttribute('aria-label', '分类导航');
      return;
    }
    aside.setAttribute('inert', '');
    aside.setAttribute('aria-hidden', 'true');
    aside.removeAttribute('role');
    aside.removeAttribute('aria-modal');
    aside.removeAttribute('aria-label');
  }

  private openDrawer(): void {
    // 先广播，让已开的工具箱与历史面板收起
    announceOverlayOpen('sidebar');
    this.drawerShown = true;
    this.aside?.classList.remove('-translate-x-full');
    this.aside?.classList.add('translate-x-0');
    this.backdrop?.classList.add('open');
    this.syncDrawerSemantics();
    this.trap?.activate();
    lockScroll();
    this.setOpenerExpanded(true);
    // 焦点落在抽屉自身（tabindex="-1"）：键盘打开时焦点环在抽屉上，鼠标打开不显环
    this.aside?.focus({ preventScroll: true });
  }

  private closeDrawer(): void {
    const wasOpen = this.drawerShown;
    this.drawerShown = false;
    this.flyout.close(false);
    this.aside?.classList.remove('translate-x-0');
    this.aside?.classList.add('-translate-x-full');
    this.backdrop?.classList.remove('open');
    if (wasOpen) {
      this.trap?.deactivate();
      unlockScroll();
    }
    this.setOpenerExpanded(false);
    this.syncDrawerSemantics();
    // 只从打开态关闭时才归还焦点
    if (wasOpen) this.mobileOpener?.focus({ preventScroll: true });
  }

  private setOpenerExpanded(expanded: boolean): void {
    document.querySelectorAll('[data-mobile-nav-open]').forEach((btn) => {
      btn.setAttribute('aria-expanded', String(expanded));
      btn.setAttribute('aria-label', expanded ? '关闭菜单' : '打开菜单');
    });
  }
}

customElements.define('nav-sidebar', NavSidebar);
