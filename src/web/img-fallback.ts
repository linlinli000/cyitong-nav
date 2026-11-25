/** 图标加载失败时换成同尺寸的首字色块 */
let registered = false;

function toFallback(img: HTMLImageElement): void {
  const s = document.createElement('span');
  s.className = `${img.className.replace(/\bobject-cover\b/, '')} icon-fallback`;
  s.textContent = img.dataset.letter ?? '·';
  // 0.42 让首字高度约占色块四成，视觉重量接近它替换掉的图标
  s.style.fontSize = `${Math.max(12, Math.round((img.offsetHeight || 40) * 0.42))}px`;
  img.replaceWith(s);
}

export function registerLetterFallback(): void {
  if (registered) return;
  registered = true;
  document.addEventListener(
    'error',
    (e) => {
      const img = e.target;
      if (!(img instanceof HTMLImageElement) || !('letter' in img.dataset)) return;
      toFallback(img);
    },
    true,
  );
  // 模块 deferred，注册前已失败的不发 error，补扫一次
  document.querySelectorAll<HTMLImageElement>('img[data-letter]').forEach((img) => {
    if (img.complete && img.naturalWidth === 0) toFallback(img);
  });
}
