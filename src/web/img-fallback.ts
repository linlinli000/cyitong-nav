/** 图标加载失败换成同尺寸首字色块 */
let registered = false;

function toFallback(img: HTMLImageElement): void {
  const s = document.createElement('span');
  s.className = `${img.className.replace(/\bobject-cover\b/, '')} icon-fallback`;
  s.textContent = img.dataset.letter ?? '·';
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
