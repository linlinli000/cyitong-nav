/**
 * <nav-theme-toggle>：切换 .dark 并持久化
 *
 * 首屏的初始主题由 Layout 里的 inline 脚本决定，这里只管用户主动切换
 */
import { storageSet } from '../storage';

class NavThemeToggle extends HTMLElement {
  private btn: HTMLButtonElement | null = null;

  private onClick = (): void => {
    const dark = !document.documentElement.classList.contains('dark');
    document.documentElement.classList.toggle('dark', dark);
    storageSet('theme', dark ? 'dark' : 'light');
  };

  connectedCallback(): void {
    this.btn = this.querySelector<HTMLButtonElement>('[data-theme-toggle]');
    this.btn?.addEventListener('click', this.onClick);
  }

  disconnectedCallback(): void {
    this.btn?.removeEventListener('click', this.onClick);
  }
}

customElements.define('nav-theme-toggle', NavThemeToggle);
