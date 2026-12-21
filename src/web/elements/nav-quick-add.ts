/**
 * <nav-quick-add>：添加与编辑快捷方式的对话框
 *
 * 图标解析顺序：上传 > 沿用原图（编辑未换址）> 站内同 host 收录 > favicon.im > 首字母兜底
 * 对话框不在首屏，按红线 1 的例外在客户端拼 DOM
 */
import { iconEl } from '../shared/icons';
import { announceOverlayOpen } from '../overlay';
import { lockScroll, unlockScroll } from '../scroll-lock';
import {
  MAX_PINS,
  QUICK_ADD_OPEN_EVENT,
  QUICK_STORE_CHANGED_EVENT,
  loadHidden,
  loadPins,
  normalizeUrl,
  saveHidden,
  savePins,
  type QuickSite,
} from '../quick-bar/quick-store';
import type { SiteRecord } from '../shared/search-utils';
import { siteIconHtml } from '../shared/site-icon';

// 96px 覆盖 2 倍屏的 48px 图位，再大只会撑爆 localStorage
const MAX_ICON_PX = 96;
const MAX_FILE_BYTES = 2 * 1024 * 1024;

/** 位图压成 96px 透明底 PNG dataURL，contain 居中；createImageBitmap 不认 SVG，原样转 dataURL */
async function fileToIcon(file: File): Promise<string> {
  if (!file.type.startsWith('image/')) throw new Error('unsupported type');
  if (file.size > MAX_FILE_BYTES) throw new Error('too large');
  if (file.type === 'image/svg+xml') {
    return await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as string);
      reader.onerror = () => reject(new Error('read failed'));
      reader.readAsDataURL(file);
    });
  }
  const bmp = await createImageBitmap(file);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = MAX_ICON_PX;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('no 2d context');
  const scale = Math.min(MAX_ICON_PX / bmp.width, MAX_ICON_PX / bmp.height);
  const w = Math.round(bmp.width * scale);
  const h = Math.round(bmp.height * scale);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bmp, (MAX_ICON_PX - w) / 2, (MAX_ICON_PX - h) / 2, w, h);
  bmp.close();
  return canvas.toDataURL('image/png');
}

function stripWww(host: string): string {
  return host.replace(/^www\./, '');
}

const INPUT_CLS =
  'quick-field min-w-0 flex-1 rounded-(--r-md) border border-line bg-field px-3 py-2 text-sm text-ink placeholder:text-muted';

class NavQuickAdd extends HTMLElement {
  private dlg: HTMLDialogElement | null = null;
  private opener: HTMLElement | null = null;
  private uploadedIcon = '';
  private editing: QuickSite | null = null;
  private previewTimer: ReturnType<typeof setTimeout> | null = null;

  connectedCallback(): void {
    this.innerHTML = `
      <dialog class="m-auto w-[min(90vw,24rem)] rounded-(--r-xl) border border-line bg-float p-5 text-ink shadow-(--shadow-menu) backdrop:bg-(--scrim)" aria-labelledby="quick-add-title">
        <div class="flex items-center justify-between gap-4">
          <h3 id="quick-add-title" data-role="heading" class="text-base">添加快捷方式</h3>
          <button type="button" data-role="close" class="shrink-0 text-muted transition-colors hover:text-ink" aria-label="关闭">
            ${iconEl('x', 'h-5 w-5')}
          </button>
        </div>
        <form data-role="form" class="mt-4" novalidate>
          <div class="flex items-center gap-3">
            <span class="w-13 shrink-0 text-right text-dense text-muted">网址：</span>
            <input data-role="url" type="url" inputmode="url" autocomplete="off" spellcheck="false" placeholder="https://example.com" aria-label="网址" class="${INPUT_CLS}" />
          </div>
          <div class="mt-3 flex items-center gap-3">
            <span class="w-13 shrink-0 text-right text-dense text-muted">名称：</span>
            <input data-role="title" type="text" maxlength="20" autocomplete="off" spellcheck="false" placeholder="留空则取域名" aria-label="名称" class="${INPUT_CLS}" />
          </div>
          <div class="mt-3 flex items-center gap-3">
            <span class="w-13 shrink-0 text-right text-dense text-muted">图标：</span>
            <span data-role="preview" class="grid h-10 w-10 shrink-0 place-items-center overflow-hidden rounded-(--r-lg) border border-line bg-surface"></span>
            <input data-role="file" type="file" accept="image/*" class="hidden" />
            <span class="min-w-0 truncate text-note text-muted" title="留空自动抓取；站内已收录的站点会复用其图标">留空自动抓取</span>
          </div>
          <p data-role="err" class="mt-2.5 hidden text-note text-danger"></p>
          <div class="mt-5 flex items-center gap-2">
            <button type="button" data-role="pick" class="btn-upload flex flex-1 items-center justify-center gap-1.5 rounded-(--r-lg) py-2 text-sm">
              ${iconEl('upload', 'h-4 w-4')}
              <span>上传图片</span>
            </button>
            <button type="submit" data-role="submit" class="btn-brand flex-1 rounded-(--r-lg) py-2 text-sm">添加</button>
          </div>
        </form>
      </dialog>`;

    this.dlg = this.querySelector('dialog');
    this.dlg?.addEventListener('click', (e) => {
      if (e.target === this.dlg) this.dlg?.close();
    });
    this.dlg?.addEventListener('close', () => {
      unlockScroll();
      // 添加成功会同步重建磁贴行，opener 已脱离文档时改焦当前添加格
      const target = this.opener?.isConnected
        ? this.opener
        : document.querySelector<HTMLElement>('[data-quick-add]');
      target?.focus({ preventScroll: true });
    });
    this.querySelectorAll('[data-role="close"]').forEach((btn) =>
      btn.addEventListener('click', () => this.dlg?.close()),
    );
    this.querySelector('[data-role="form"]')?.addEventListener('submit', (e) => this.onSubmit(e));
    this.querySelector('[data-role="pick"]')?.addEventListener('click', () =>
      this.querySelector<HTMLInputElement>('[data-role="file"]')?.click(),
    );
    this.querySelector('[data-role="file"]')?.addEventListener('change', (e) => {
      const input = e.target as HTMLInputElement;
      void this.onPickFile(input.files?.[0]);
      input.value = '';
    });
    for (const role of ['url', 'title']) {
      this.querySelector(`[data-role="${role}"]`)?.addEventListener('input', () => {
        if (this.previewTimer) clearTimeout(this.previewTimer);
        this.previewTimer = setTimeout(() => this.refreshPreview(), 250);
      });
    }

    document.addEventListener(QUICK_ADD_OPEN_EVENT, this.onOpenEvent);
  }

  disconnectedCallback(): void {
    document.removeEventListener(QUICK_ADD_OPEN_EVENT, this.onOpenEvent);
    if (this.dlg?.open) unlockScroll();
  }

  private onOpenEvent = (e: Event): void => {
    const d = (e as CustomEvent<{ opener?: HTMLElement; edit?: QuickSite }>).detail;
    this.editing = d?.edit ?? null;
    this.opener = d?.opener ?? null;
    this.open();
  };

  private open(): void {
    if (!this.dlg || this.dlg.open) return;
    this.uploadedIcon = '';
    this.querySelector<HTMLInputElement>('[data-role="url"]')!.value = this.editing?.url ?? '';
    this.querySelector<HTMLInputElement>('[data-role="title"]')!.value = this.editing?.title ?? '';
    this.querySelector('[data-role="heading"]')!.textContent = this.editing
      ? '编辑快捷方式'
      : '添加快捷方式';
    this.querySelector<HTMLButtonElement>('[data-role="submit"]')!.textContent = this.editing
      ? '保存'
      : '添加';
    this.refreshPreview();
    this.hideErr();
    this.dlg.showModal();
    lockScroll();
    announceOverlayOpen('dialog');
    this.querySelector<HTMLInputElement>('[data-role="url"]')?.focus();
  }

  private async onPickFile(file: File | undefined): Promise<void> {
    if (!file) return;
    try {
      this.uploadedIcon = await fileToIcon(file);
      this.hideErr();
      this.refreshPreview();
    } catch {
      this.uploadedIcon = '';
      this.showErr('图片读取失败：需 2MB 内的图片文件');
    }
  }

  private refreshPreview(): void {
    const preview = this.querySelector('[data-role="preview"]');
    if (!preview) return;
    const raw = this.querySelector<HTMLInputElement>('[data-role="url"]')?.value.trim() ?? '';
    const title = this.querySelector<HTMLInputElement>('[data-role="title"]')?.value.trim() ?? '';
    const icon = raw ? this.iconFor(raw) : this.uploadedIcon;
    preview.innerHTML = icon
      ? siteIconHtml(icon, title || '预览', 'h-10 w-10 rounded-(--r-lg) object-cover', { alt: '', size: 40 })
      : '';
  }

  /** 站内收录按去掉 www 的 host 相等匹配，未命中再走 favicon.im */
  private iconFor(rawUrl: string): string {
    if (this.uploadedIcon) return this.uploadedIcon;
    const url = normalizeUrl(rawUrl);
    if (this.editing && url === this.editing.url) return this.editing.icon;
    if (!url) return '';
    const host = stripWww(new URL(url).hostname);
    const hit = this.readSiteIndex().find((r) => {
      try {
        return stripWww(new URL(r.url).hostname) === host;
      } catch {
        return false;
      }
    });
    return hit ? hit.icon : `https://a.favicon.im/${host}?throw-error-on-404=true`;
  }

  private readSiteIndex(): SiteRecord[] {
    try {
      const el = document.getElementById('site-index');
      return el?.textContent ? (JSON.parse(el.textContent) as SiteRecord[]) : [];
    } catch {
      return [];
    }
  }

  private onSubmit(e: Event): void {
    e.preventDefault();
    const editing = this.editing;
    const raw = this.querySelector<HTMLInputElement>('[data-role="url"]')?.value.trim() ?? '';
    if (!raw) return this.showErr('请填写网址');
    const url = normalizeUrl(raw);
    if (!url) return this.showErr('网址格式不对，需要 http(s) 链接');
    const pins = loadPins();
    const at = editing ? pins.findIndex((p) => p.url === editing.url) : -1;
    if (editing && at < 0) return this.showErr('这张卡片已不在固定磁贴中');
    if (url !== editing?.url && pins.some((p) => p.url === url)) return this.showErr('该网址已在磁贴中');
    if (!editing && pins.length >= MAX_PINS) return this.showErr(`最多固定 ${MAX_PINS} 个，先取消一个再试`);
    const title =
      this.querySelector<HTMLInputElement>('[data-role="title"]')?.value.trim() ||
      stripWww(new URL(url).hostname);
    const item: QuickSite = { url, title, icon: this.iconFor(url) };
    if (editing) pins[at] = item;
    else pins.unshift(item);
    if (!savePins(pins)) return this.showErr('保存失败，浏览器存储空间不足');
    const hidden = loadHidden();
    let hiddenChanged = false;
    if (editing && url !== editing.url && !hidden.has(editing.url)) {
      hidden.add(editing.url);
      hiddenChanged = true;
    }
    // 固定即解除「已移除」，口径同 togglePin；否则取消固定后磁贴会彻底消失
    if (hidden.delete(url)) hiddenChanged = true;
    if (hiddenChanged) saveHidden(hidden);
    document.dispatchEvent(new CustomEvent(QUICK_STORE_CHANGED_EVENT));
    if (editing) {
      const tile = document.querySelector<HTMLAnchorElement>(
        `a.quick-tile[href="${CSS.escape(url)}"]`,
      );
      if (tile) this.opener = tile;
    }
    this.dlg?.close();
  }

  private showErr(msg: string): void {
    const el = this.querySelector('[data-role="err"]');
    if (!el) return;
    el.textContent = msg;
    el.classList.remove('hidden');
  }

  private hideErr(): void {
    this.querySelector('[data-role="err"]')?.classList.add('hidden');
  }
}

customElements.define('nav-quick-add', NavQuickAdd);
