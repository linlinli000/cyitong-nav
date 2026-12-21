/** <nav-dialog>：拦截卡片入口与二维码的点击，弹出对应对话框 */
import { escapeHtml } from '../shared/html-escape';
import type { Entry } from '../../content.config';
import { iconEl } from '../shared/icons';
import { announceOverlayOpen } from '../overlay';
import { lockScroll, unlockScroll } from '../scroll-lock';
import { NAV_OPEN_CARD_EVENT, toCardDataFromDataset, type CardData } from '../shared/card-attrs';

class NavDialog extends HTMLElement {
  private dlg: HTMLDialogElement | null = null;

  private onDocClick = (e: MouseEvent): void => {
    const a = (e.target as Element).closest<HTMLAnchorElement>('a[data-entries], a[data-qr]');
    if (!a) return;
    // 修饰键放行浏览器默认行为；二维码卡在桌面端另有直开出口
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    this.openFromData(toCardDataFromDataset(a.dataset));
  };

  private onOpenCard = (e: Event): void => {
    e.preventDefault();
    this.openFromData((e as CustomEvent<CardData>).detail);
  };

  private openFromData(d: CardData): void {
    if (d.entries) {
      try {
        const entries = JSON.parse(d.entries) as Entry[];
        if (entries.length) {
          this.openEntries(d.title, d.icon, entries);
          return;
        }
      } catch {}
    }
    if (d.qr) void this.openQr(d.title, d.icon, d.qr, d.qrNote);
  }

  connectedCallback(): void {
    this.innerHTML = `
      <dialog class="m-auto w-[min(90vw,22rem)] rounded-(--r-xl) border border-line bg-float p-5 text-ink shadow-(--shadow-menu) backdrop:bg-(--scrim)" aria-labelledby="nav-dialog-title">
        <div class="flex items-center justify-between gap-4">
          <div class="flex min-w-0 items-center gap-2">
            <img data-role="icon" alt="" hidden class="h-6 w-6 shrink-0 rounded-(--r-sm) object-contain">
            <h3 id="nav-dialog-title" data-role="title" class="truncate text-base">链接入口</h3>
          </div>
          <button type="button" data-role="close" class="shrink-0 text-muted transition-colors hover:text-ink" aria-label="关闭">
            ${iconEl('x', 'h-5 w-5')}
          </button>
        </div>
        <div data-role="body" class="mt-4"></div>
      </dialog>`;

    this.dlg = this.querySelector('dialog');
    this.dlg!.addEventListener('click', (e) => {
      if (e.target === this.dlg) this.dlg?.close();
    });
    this.dlg!.addEventListener('close', () => unlockScroll());
    this.querySelectorAll('[data-role="close"]').forEach((btn) =>
      btn.addEventListener('click', () => this.dlg?.close()),
    );

    document.addEventListener('click', this.onDocClick);
    document.addEventListener(NAV_OPEN_CARD_EVENT, this.onOpenCard);
  }

  disconnectedCallback(): void {
    document.removeEventListener('click', this.onDocClick);
    document.removeEventListener(NAV_OPEN_CARD_EVENT, this.onOpenCard);
    if (this.dlg?.open) unlockScroll();
  }

  private showModal(): void {
    if (this.dlg!.open) return;
    this.dlg!.showModal();
    lockScroll();
    announceOverlayOpen('dialog');
  }

  private setHeader(title: string, icon: string): void {
    const t = this.dlg!.querySelector('[data-role="title"]')!;
    t.textContent = title;
    const img = this.dlg!.querySelector<HTMLImageElement>('[data-role="icon"]')!;
    img.alt = title;
    if (icon) {
      img.src = icon;
      img.hidden = false;
    } else {
      img.removeAttribute('src');
      img.hidden = true;
    }
  }

  private async openQr(title: string, icon: string, url: string, note?: string): Promise<void> {
    this.setHeader(title, icon);
    const body = this.dlg!.querySelector('[data-role="body"]')!;
    body.innerHTML = '';
    const go = document.createElement('a');
    go.href = url;
    go.target = '_blank';
    go.rel = 'noopener noreferrer';
    go.title = url;
    go.className = 'dlg-row mb-3 sm:hidden';
    go.innerHTML = `
      <span class="min-w-0">
        <span class="block truncate text-sm">移动端点击此处打开链接</span>
        <span class="block truncate text-note text-muted">${escapeHtml(url)}</span>
      </span>
      ${iconEl('chevron-right', 'dlg-row-arrow h-4 w-4 shrink-0')}`;
    body.appendChild(go);
    const img = document.createElement('img');
    img.alt = `${title} 二维码`;
    // 二维码固定白底，暗色模式下也要保住黑白对比
    img.className = 'mx-auto h-64 w-64 rounded-(--r-lg) bg-white p-2';
    body.appendChild(img);
    if (note) {
      const p = document.createElement('p');
      p.className = 'mt-3 text-center text-sm text-muted';
      p.textContent = note;
      body.appendChild(p);
    }
    // 先开盖再异步生成，qrcode 首次加载有延迟
    this.showModal();
    try {
      const { default: QRCode } = await import('qrcode');
      img.src = await QRCode.toDataURL(url, { width: 256, margin: 1, errorCorrectionLevel: 'M' });
    } catch {
      // 等待期间可能已开了别的卡片，内容被换掉就不回写
      if (img.isConnected) {
        body.innerHTML = '<p class="py-8 text-center text-sm text-muted">二维码生成失败</p>';
      }
    }
  }

  private openEntries(title: string, icon: string, entries: Entry[]): void {
    this.setHeader(title, icon);
    this.dlg!.querySelector('[data-role="body"]')!.innerHTML = `
      <ul class="dlg-list">
        ${entries
          .map(
            (entry) => `
          <li>
            <a href="${escapeHtml(entry.url)}" target="_blank" rel="noopener noreferrer" title="${escapeHtml(entry.url)}"
              class="dlg-row">
              <span class="min-w-0">
                <span class="block truncate text-sm">${escapeHtml(entry.label)}</span>
                <span class="block truncate text-note text-muted">${escapeHtml(entry.url)}</span>
              </span>
              ${iconEl('chevron-right', 'dlg-row-arrow h-4 w-4 shrink-0')}
            </a>
          </li>`,
          )
          .join('')}
      </ul>`;
    this.showModal();
  }
}

customElements.define('nav-dialog', NavDialog);
