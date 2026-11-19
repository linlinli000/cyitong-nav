/** 站点数据读取口（服务端专用） */

import { getCollection, type CollectionEntry } from 'astro:content';
import { execSync } from 'node:child_process';
import type { SiteRecord } from '../web/shared/search-utils';
import { iconPath } from '../web/shared/icon-path';

/** 收录数据最后提交日期（构建期读 git ） */
export const lastUpdated = execSync('git log -1 --format=%cs -- src/content/sites', {
  encoding: 'utf8',
}).trim();

export interface SiteData {
  categories: CollectionEntry<'sites'>[];
  searchIndex: SiteRecord[];
  totalLinks: number;
}

export async function getSiteData(): Promise<SiteData> {
  const categories = (await getCollection('sites')).sort((a, b) => a.data.order - b.data.order);

  const searchIndex: SiteRecord[] = categories.flatMap((c) =>
    c.data.subs.flatMap((s) =>
      s.links.map((l) => ({
        ...l,
        desc: l.desc ?? '',
        catId: c.data.id,
        catName: c.data.name,
        subName: s.name,
        icon: iconPath(c.data.id, l.id),
      })),
    ),
  );

  return { categories, searchIndex, totalLinks: searchIndex.length };
}

/** 分类下的链接总数（侧栏与分类块共用） */
export function categoryLinkCount(cat: CollectionEntry<'sites'>): number {
  return cat.data.subs.reduce((n, s) => n + s.links.length, 0);
}
