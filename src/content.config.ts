/**
 * sites 集合的 schema 与构建期校验
 *
 * 校验图标存在、分类内 id 不重复、qr 与多入口互斥
 */
import { defineCollection } from 'astro:content';
import { z } from 'astro/zod';
import { glob } from 'astro/loaders';
import { existsSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { iconPath } from './web/shared/icon-path';

const SITES_DIR = fileURLToPath(new URL('./content/sites', import.meta.url));

/** 一级分类以 YAML 文件名为唯一真源，新增文件即新增分类 */
const CATEGORY_IDS = readdirSync(SITES_DIR)
  .filter((file) => file.endsWith('.yaml'))
  .map((file) => file.replace(/\.yaml$/, ''))
  .sort() as [string, ...string[]];
if (!CATEGORY_IDS.length) throw new Error('[content] src/content/sites 下没有分类 YAML');

/** 只放行 http(s) 与明确需要的应用协议，避免 javascript:// 等危险 scheme 混入 */
const ALLOWED_PROTOCOLS = new Set(['http:', 'https:', 'alipays:']);
const absoluteUrl = z.string().refine(
  (s) => {
    try {
      const url = new URL(s);
      if (!ALLOWED_PROTOCOLS.has(url.protocol)) return false;
      if (url.protocol === 'http:' || url.protocol === 'https:') return Boolean(url.hostname);
      return true;
    } catch {
      return false;
    }
  },
  { message: 'url 仅支持 http(s) 或白名单应用协议（如 alipays://）' },
);

/** 入口条目：label 必填，无缺省值 */
const entrySchema = z.object({
  label: z.string().min(1),
  url: absoluteUrl,
});

export type Entry = z.infer<typeof entrySchema>;

const linkBaseSchema = z.object({
  id: z.string().regex(/^[a-z0-9]+$/i, '链接 id 需与图标文件名一致（小写字母/数字）'),
  title: z.string().min(1),
  desc: z.string().max(40).optional(),
  pinyin: z.string().regex(/^[a-z]+$/, 'pinyin 必填且只允许小写字母'),
  pinyinFirst: z.string().regex(/^[a-z]+$/, 'pinyinFirst 必填且只允许小写字母'),
  url: z.union([
    absoluteUrl,
    z.array(entrySchema).min(2, '多入口列表至少两条；只有一条时直接写成字符串'),
  ]),
  badge: z.string().min(1).optional(),
  qr: z.boolean().optional(),
  qrNote: z.string().optional(),
}).strict();

export type Link = Omit<z.infer<typeof linkBaseSchema>, 'url'> & {
  url: string;
  entries?: Entry[];
};

/** 单条直接跳转，多条弹窗选入口；url 收窄成字符串 */
const linkSchema = linkBaseSchema.transform((link): Link => {
  if (!Array.isArray(link.url)) return { ...link, url: link.url };
  const entries = link.url;
  return { ...link, url: entries[0].url, entries };
});

const subSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/i),
  name: z.string().min(1),
  links: z.array(linkSchema).min(1, '二级分类下至少一个链接'),
});

const sites = defineCollection({
  loader: glob({ pattern: '*.yaml', base: './src/content/sites' }),
  schema: z
    .object({
      order: z.number().int(),
      id: z.enum(CATEGORY_IDS),
      name: z.string().min(1),
      icon: z.string().min(1),
      subs: z.array(subSchema).min(1, '至少一个二级分类'),
    })
    .superRefine((data, ctx) => {
      const seen = new Set<string>();
      for (const link of data.subs.flatMap((s) => s.links)) {
        const where = `（链接 "${link.title}"）`;
        const issue = (message: string): void => {
          ctx.addIssue({ code: 'custom', message: `${message}${where}` });
        };
        if (!existsSync(`public${iconPath(data.id, link.id)}`)) {
          issue(`图标缺失：public${iconPath(data.id, link.id)}`);
        }
        if (seen.has(link.id)) {
          issue(`同一分类下 id 重复："${link.id}" 会跟前面的链接共用同一个图标`);
        }
        seen.add(link.id);
        if (link.qr && link.entries) {
          issue('qr 与多入口 url 只能二选一：点击只会弹入口列表，二维码点不到');
        }
        if (link.qrNote && !link.qr) {
          issue('qrNote 需要配合 qr: true，否则不会显示');
        }
      }
    }),
});

export const collections = { sites };
