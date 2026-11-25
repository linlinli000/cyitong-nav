/** 横向滚动容器的端缘渐隐，结果写到 data-fade-x 供 CSS 取用 */
// 1px 容差：亚像素滚动位置会让 scrollLeft 与 max 差零点几
const EDGE = 1;

export function updateScrollFade(el: HTMLElement): void {
  const max = el.scrollWidth - el.clientWidth;
  if (max <= EDGE) {
    el.dataset.fadeX = 'none';
    return;
  }
  const atStart = el.scrollLeft <= EDGE;
  const atEnd = el.scrollLeft >= max - EDGE;
  el.dataset.fadeX = atStart && atEnd ? 'none' : atStart ? 'end' : atEnd ? 'start' : 'both';
}

/** 挂载滚动与尺寸监听，同步初始态，返回卸载函数 */
export function watchScrollFade(el: HTMLElement): () => void {
  let raf = 0;
  const queue = (): void => {
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(() => updateScrollFade(el));
  };
  el.addEventListener('scroll', queue, { passive: true });
  const ro = new ResizeObserver(queue);
  ro.observe(el);
  updateScrollFade(el);
  return () => {
    cancelAnimationFrame(raf);
    el.removeEventListener('scroll', queue);
    ro.disconnect();
  };
}
