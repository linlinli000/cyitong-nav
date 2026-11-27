/** 侧栏收起态的浮出容器：子分类面板与底部链接提示共用 */
import { CloseGate } from './close-gate';
import { onOverlayOpen } from './overlay';
import { placeRight } from './place';

const FLYOUT_PAD = 8;
// 150ms 关闸，够指针从触发器斜穿到浮层
const CLOSE_DELAY_MS = 150;

/** 浮层锚点：分类组或底部链接 */
function anchorOf(target: EventTarget | null): HTMLElement | null {
  return target instanceof Element
    ? target.closest<HTMLElement>('.sidebar-group, .footer-link')
    : null;
}

export class SidebarFlyout {
  private el: HTMLDivElement | null = null;
  private trigger: HTMLElement | null = null;
  private gate = new CloseGate(CLOSE_DELAY_MS, () => this.close(false));
  private suppressFocusOpen = false;
  private unyield: (() => void) | null = null;
  private pendingOpen: { item: HTMLElement; moveFocus: boolean } | null = null;

  constructor(
    private readonly host: HTMLElement,
    private readonly canOpen: () => boolean,
  ) {}

  // MARK: - 生命周期

  mount(): void {
    if (this.el) return;

    const el = document.createElement('div');
    el.className = 'sidebar-flyout';
    el.addEventListener('pointerenter', this.onSelfEnter);
    el.addEventListener('pointerleave', this.onSelfLeave);
    el.addEventListener('click', this.onSelfClick);
    el.addEventListener('keydown', this.onSelfKeydown);
    el.addEventListener('focusout', this.onSelfFocusOut);
    this.host.append(el);
    this.el = el;

    this.host.addEventListener('transitionend', this.onRailSettle);
    document.addEventListener('scroll', this.onDocScroll, true);
    document.addEventListener('click', this.onDocClickCapture, true);
    // 其他浮层打开时让位：浮层是 fixed，不跟着抽屉与弹窗收起就会压在上面
    this.unyield = onOverlayOpen('sidebar-flyout', () => this.close(false));
  }

  destroy(): void {
    this.gate.cancel();
    this.pendingOpen = null;
    this.unyield?.();
    this.unyield = null;
    this.host.removeEventListener('transitionend', this.onRailSettle);
    document.removeEventListener('scroll', this.onDocScroll, true);
    document.removeEventListener('click', this.onDocClickCapture, true);
    this.el?.remove();
    this.el = null;
    this.trigger = null;
  }

  isOpen(): boolean {
    return !!this.el?.classList.contains('open');
  }

  // MARK: - 宿主委托的事件

  onPointerOver = (e: PointerEvent): void => {
    if (!this.canOpen()) return;
    const item = anchorOf(e.target);
    if (!item) return;
    // 图标互换会补发 pointerover，锚点未变不算重新进入
    if (anchorOf(e.relatedTarget) === item) return;
    this.openFor(item, false);
  };

  onPointerOut = (e: PointerEvent): void => {
    const item = anchorOf(e.target);
    if (!item) return;
    const rel = e.relatedTarget as Node | null;
    if (rel && (item.contains(rel) || this.el?.contains(rel))) return;
    this.gate.schedule();
  };

  onFocusIn = (e: FocusEvent): void => {
    if (!this.canOpen() || this.suppressFocusOpen) return;
    const item = anchorOf(e.target);
    if (item) this.openFor(item, false);
  };

  onFocusOut = (e: FocusEvent): void => {
    const item = anchorOf(e.target);
    if (!item) return;
    const rel = e.relatedTarget as Node | null;
    if (!rel || (!item.contains(rel) && !this.el?.contains(rel))) this.close(false);
  };

  onKeydown = (e: KeyboardEvent): void => {
    if (!this.canOpen()) return;
    const toggle = (e.target as Element).closest<HTMLElement>('.sidebar-cat-toggle');
    if (!toggle) return;

    if (e.key === 'ArrowRight') {
      e.preventDefault();
      const group = toggle.closest<HTMLElement>('.sidebar-group');
      if (group) this.openGroup(group, true);
    } else if (e.key === 'ArrowLeft' && this.isOpen()) {
      e.preventDefault();
      this.close(true);
    }
  };

  onItemClick = (e: MouseEvent): void => {
    if ((e.target as Element).closest('.footer-link')) this.close(false);
  };

  // MARK: - 浮层自身的事件

  private onSelfEnter = (): void => this.gate.cancel();
  private onSelfLeave = (): void => this.gate.schedule();

  private onSelfClick = (e: MouseEvent): void => {
    if ((e.target as Element).closest('a.sub-link')) this.close(false);
  };

  private onSelfFocusOut = (e: FocusEvent): void => {
    const rel = e.relatedTarget as Node | null;
    if (!rel || !this.el?.contains(rel)) this.close(false);
  };

  private onSelfKeydown = (e: KeyboardEvent): void => {
    const isDown = e.key === 'ArrowDown';
    const isUp = e.key === 'ArrowUp';
    if (!isDown && !isUp && e.key !== 'Escape') return;

    if (isDown || isUp) {
      e.preventDefault();
      const links = Array.from(this.el?.querySelectorAll<HTMLAnchorElement>('a.sub-link') ?? []);
      if (!links.length) return;
      const cur = document.activeElement as Element | null;
      let idx = cur ? links.indexOf(cur as HTMLAnchorElement) : -1;
      if (isDown) idx = idx < 0 ? 0 : (idx + 1) % links.length;
      else idx = idx < 0 ? links.length - 1 : (idx - 1 + links.length) % links.length;
      links[idx]?.focus();
      return;
    }

    e.preventDefault();
    e.stopPropagation();
    this.close(true);
  };

  private onDocScroll = (): void => this.close(false);

  private onDocClickCapture = (e: MouseEvent): void => {
    if (!this.isOpen()) return;
    const t = e.target as Element;
    if (!this.el?.contains(t) && !t.closest('.sidebar-cat-toggle')) this.close(false);
  };

  // MARK: - 打开与关闭

  private openFor(item: HTMLElement, moveFocus: boolean): void {
    this.gate.cancel();
    // 过渡中量到的是中间宽度
    if (this.railBusy()) {
      this.pendingOpen = { item, moveFocus };
      return;
    }
    this.openNow(item, moveFocus);
  }

  /** 跳过过渡判定，立即打开 */
  private openNow(item: HTMLElement, moveFocus: boolean): void {
    this.pendingOpen = null;
    if (this.shownFor(item)) return;
    if (item.classList.contains('sidebar-group')) this.openGroup(item, moveFocus);
    else this.openTip(item);
  }

  /** 折展过渡是否在跑 */
  private railBusy(): boolean {
    return this.host
      .getAnimations()
      .some((a) => (a as Partial<CSSTransition>).transitionProperty === 'flex-basis');
  }

  /** 过渡收尾，补开被推迟的浮层 */
  private onRailSettle = (e: TransitionEvent): void => {
    if (e.target !== this.host || e.propertyName !== 'flex-basis') return;
    const pending = this.pendingOpen;
    this.pendingOpen = null;
    if (!pending || !this.canOpen()) return;
    const stillThere =
      pending.item.matches(':hover') || pending.item.contains(document.activeElement);
    if (stillThere) this.openNow(pending.item, pending.moveFocus);
  };

  /** 组内指针移动会反复触发 pointerover，比对触发器避免重复重建浮层 DOM */
  private shownFor(item: HTMLElement): boolean {
    if (!this.isOpen()) return false;
    const trigger = item.classList.contains('sidebar-group')
      ? item.querySelector<HTMLElement>('.sidebar-cat-toggle')
      : item;
    return this.trigger === trigger;
  }

  private openGroup(group: HTMLElement, moveFocus: boolean): void {
    if (!this.canOpen() || !this.el) return;
    this.gate.cancel();

    const sub = group.querySelector<HTMLElement>('.sidebar-sub');
    if (!sub) return;

    const title = document.createElement('div');
    title.className = 'sidebar-flyout-title';
    const name = document.createElement('span');
    name.textContent = group.querySelector('.sidebar-cat-name')?.textContent ?? '';
    const count = document.createElement('span');
    count.className = 'count-badge';
    count.setAttribute('aria-hidden', 'true');
    count.textContent = String(sub.querySelectorAll('a.sub-link').length);
    title.append(name, count);

    this.el.classList.remove('sidebar-tip');
    this.el.replaceChildren(title, sub.cloneNode(true));
    this.trigger = group.querySelector<HTMLElement>('.sidebar-cat-toggle');
    this.layout(group, false);

    if (moveFocus) this.moveFocusTo(this.el.querySelector<HTMLElement>('a.sub-link'));
  }

  private openTip(link: HTMLElement): void {
    if (!this.canOpen() || !this.el) return;
    this.gate.cancel();

    const label = document.createElement('span');
    label.className = 'sidebar-tip-text';
    label.textContent = link.querySelector('.footer-link-label')?.textContent?.trim() ?? '';
    if (!label.textContent) return;

    this.el.classList.add('sidebar-tip');
    this.el.replaceChildren(label);
    this.trigger = link;
    this.layout(link, true);
  }

  close(returnFocus: boolean): void {
    this.gate.cancel();
    if (!this.isOpen()) return;
    this.el!.classList.remove('open');
    if (returnFocus) this.moveFocusTo(this.trigger);
  }

  /** focus() 会触发 focusin 重开浮层，移焦期间临时挂起 */
  private moveFocusTo(target: HTMLElement | null): void {
    this.suppressFocusOpen = true;
    target?.focus();
    window.setTimeout(() => {
      this.suppressFocusOpen = false;
    }, 0);
  }

  private layout(anchor: HTMLElement, centerVertical: boolean): void {
    if (!this.el) return;
    const r = anchor.getBoundingClientRect();
    this.el.classList.add('open');
    const fw = this.el.offsetWidth;
    const fh = this.el.offsetHeight;
    const { left, top } = placeRight(r, fw, fh, centerVertical, FLYOUT_PAD, FLYOUT_PAD);
    this.el.style.left = `${left}px`;
    this.el.style.top = `${top}px`;
  }
}
