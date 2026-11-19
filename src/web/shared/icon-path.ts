/** 图标路径约定：public/icons/<分类id>/<链接id>.webp，与 content.config.ts 的校验同源 */
export function iconPath(categoryId: string, linkId: string): string {
  return `/icons/${categoryId}/${linkId}.webp`;
}

declare const __ICON_HASHES__: Record<string, string>;

/** 图标 URL，附内容哈希；磁盘校验须用 iconPath */
export function iconUrl(categoryId: string, linkId: string): string {
  const path = iconPath(categoryId, linkId);
  return `${path}?v=${__ICON_HASHES__[path]}`;
}

/** 为 /icons/ 路径附加内容哈希，其余原样返回 */
export function versionedIcon(url: string): string {
  return url.startsWith('/icons/') ? `${url}?v=${__ICON_HASHES__[url]}` : url;
}
