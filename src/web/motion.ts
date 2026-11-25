/** 平滑滚动的行为值，跟随系统的「减少动态效果」。JS 侧滚动统一走这里 */
export function scrollBehavior(): 'smooth' | 'auto' {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
}
