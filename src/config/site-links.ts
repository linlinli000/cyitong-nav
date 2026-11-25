/** 站点级导航链接与品牌回链；页脚、侧栏、顶栏共用，改一处即可 */
export const SITE_LINKS = [
  { href: '/about/', label: '关于本站', icon: 'lucide:info' },
  { href: '/contribute/', label: '投稿与反馈', icon: 'lucide:messages-square' },
] as const;

/** 侧栏与工具箱抽屉底部固定区，倒序排列：投稿与反馈在前，与顶栏菜单一致 */
export const FOOTER_LINKS = [...SITE_LINKS].reverse();

/** 品牌链接指向：首页锚到页顶，内容页回首页 */
export function brandHref(isHome: boolean): string {
  return isHome ? '#top' : '/';
}
