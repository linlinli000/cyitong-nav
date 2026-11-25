/** 图标路径：public/icons/<分类 id>/<链接 id>.webp，与 content.config.ts 的校验同源 */
export function iconPath(categoryId: string, linkId: string): string {
  return `/icons/${categoryId}/${linkId}.webp`;
}

declare const __ICON_HASHES__: Record<string, string>;

/** 带内容哈希的图标 URL；磁盘校验要用 iconPath，哈希表里只有这个带版本的键 */
export function iconUrl(categoryId: string, linkId: string): string {
  const path = iconPath(categoryId, linkId);
  return `${path}?v=${__ICON_HASHES__[path]}`;
}

/** 给 /icons/ 下的路径附加内容哈希，其余原样返回 */
export function versionedIcon(url: string): string {
  return url.startsWith('/icons/') ? `${url}?v=${__ICON_HASHES__[url]}` : url;
}
