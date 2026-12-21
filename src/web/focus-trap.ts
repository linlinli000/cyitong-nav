/** 模态抽屉的焦点陷阱：Tab 在容器内循环，焦点外泄时拉回 */
const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export interface FocusTrap {
  activate(): void;
  deactivate(): void;
}

export function createFocusTrap(container: HTMLElement): FocusTrap {
  let active = false;

  const focusables = (): HTMLElement[] =>
    [...container.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
      (el) => !el.closest('[inert]') && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden',
    );

  const onKeydown = (e: KeyboardEvent): void => {
    if (!active || e.key !== 'Tab') return;
    const els = focusables();
    if (!els.length) {
      e.preventDefault();
      container.focus();
      return;
    }
    const first = els[0];
    const last = els[els.length - 1];
    const cur = document.activeElement;
    if (e.shiftKey) {
      if (cur === first || cur === container || !container.contains(cur)) {
        e.preventDefault();
        last.focus();
      }
      return;
    }
    if (cur === last || !container.contains(cur)) {
      e.preventDefault();
      first.focus();
    }
  };

  const onFocusIn = (e: FocusEvent): void => {
    if (!active) return;
    if (container.contains(e.target as Node)) return;
    e.stopPropagation();
    (focusables()[0] ?? container).focus();
  };

  return {
    activate(): void {
      if (active) return;
      active = true;
      document.addEventListener('keydown', onKeydown, true);
      document.addEventListener('focusin', onFocusIn, true);
    },
    deactivate(): void {
      if (!active) return;
      active = false;
      document.removeEventListener('keydown', onKeydown, true);
      document.removeEventListener('focusin', onFocusIn, true);
    },
  };
}
