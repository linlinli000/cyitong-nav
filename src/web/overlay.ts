/**
 * 浮层互斥与 Esc 归属
 *
 * modal dialog 的 Esc 由浏览器消费，非模态浮层不随之关闭
 */

const OPEN_EVENT = 'nav-overlay-open';

/** 打开浮层前广播：已开的其他浮层据此让位 */
export function announceOverlayOpen(name: string): void {
  document.dispatchEvent(new CustomEvent(OPEN_EVENT, { detail: name }));
}

/**
 * 订阅互斥广播，来源不是 name 时调用 yieldClose
 *
 * 返回退订函数
 */
export function onOverlayOpen(name: string, yieldClose: () => void): () => void {
  const fn = (e: Event): void => {
    if ((e as CustomEvent<string>).detail !== name) yieldClose();
  };
  document.addEventListener(OPEN_EVENT, fn);
  return () => document.removeEventListener(OPEN_EVENT, fn);
}

/** 焦点落在打开的 modal dialog 内：Esc 归该 dialog */
export function isDialogEsc(e: KeyboardEvent): boolean {
  return !!(e.target as Element).closest?.('dialog[open]');
}