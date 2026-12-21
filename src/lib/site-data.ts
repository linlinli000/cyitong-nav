/** 站点数据读取口，服务端专用 */

import { getCollection, type CollectionEntry } from 'astro:content';
import { execSync } from 'node:child_process';
import type { SiteRecord } from '../web/shared/search-utils';
import { iconUrl } from '../web/shared/icon-path';

/** 收录数据的最后提交日期；无 git 环境回退到构建日期 */
function readLastUpdated(): string {
  try {
    const date = execSync('git log -1 --format=%cs -- src/content/sites', {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    if (date) return date;
  } catch {
    // tarball / 无 git 部署：继续走回退
  }
  return process.env.BUILD_DATE?.trim() || new Date().toISOString().slice(0, 10);
}

export const lastUpdated = readLastUpdated();

export interface SiteData {
  categories: CollectionEntry<'sites'>[];
  searchIndex: SiteRecord[];
  totalLinks: number;
}

export async function getSiteData(): Promise<SiteData> {
  const categories = (await getCollection('sites')).sort((a, b) => a.data.order - b.data.order);
  for (const cat of categories) {
    if (cat.id !== cat.data.id) {
      throw new Error(`[site-data] 分类文件名与 id 不一致：${cat.id} ≠ ${cat.data.id}`);
    }
  }

  const searchIndex: SiteRecord[] = categories.flatMap((c) =>
    c.data.subs.flatMap((s) =>
      s.links.map((l) => ({
        ...l,
        desc: l.desc ?? '',
        catId: c.data.id,
        catName: c.data.name,
        subName: s.name,
        icon: iconUrl(c.data.id, l.id),
      })),
    ),
  );

  return { categories, searchIndex, totalLinks: searchIndex.length };
}

/** 分类下的链接总数，侧栏与分类块共用 */
export function categoryLinkCount(cat: CollectionEntry<'sites'>): number {
  return cat.data.subs.reduce((n, s) => n + s.links.length, 0);
}
