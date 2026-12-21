/** 内容门禁：YAML 完整性、拼音、图标与 URL 白名单 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SITES_DIR = join(ROOT, 'src/content/sites');
const ICONS_DIR = join(ROOT, 'public/icons');
const ALLOWED_PROTOCOLS = new Set(['http:', 'https:', 'alipays:']);
const errors = [];
const warnings = [];

const fail = (msg) => errors.push(msg);
const warn = (msg) => warnings.push(msg);

const files = readdirSync(SITES_DIR).filter((f) => f.endsWith('.yaml')).sort();
const orders = new Map();
const allLinks = [];
const usedIcons = new Set();

for (const file of files) {
  const id = file.replace(/\.yaml$/, '');
  const data = parse(readFileSync(join(SITES_DIR, file), 'utf8'));
  if (data.id !== id) fail(`${file}: id "${data.id}" 与文件名不一致`);
  if (orders.has(data.order)) fail(`${file}: order ${data.order} 与 ${orders.get(data.order)} 重复`);
  orders.set(data.order, file);
  if (!Array.isArray(data.subs) || data.subs.length === 0) fail(`${file}: subs 为空`);

  const seenLinkIds = new Set();
  const seenSubIds = new Set();
  for (const sub of data.subs ?? []) {
    if (seenSubIds.has(sub.id)) fail(`${file}: 二级分类 id 重复 "${sub.id}"`);
    seenSubIds.add(sub.id);
    for (const link of sub.links ?? []) {
      const where = `${file} → ${sub.id}/${link.id}（${link.title}）`;
      if (seenLinkIds.has(link.id)) fail(`${where}: 同一分类内 id 重复`);
      seenLinkIds.add(link.id);

      if (!link.title?.trim()) fail(`${where}: title 为空`);
      if (link.desc && link.desc.length > 40) fail(`${where}: desc 超过 40 字符（${link.desc.length}）`);
      if (!/^[a-z]+$/.test(link.pinyin ?? '')) fail(`${where}: pinyin 只允许小写字母，当前 "${link.pinyin}"`);
      if (!/^[a-z]+$/.test(link.pinyinFirst ?? '')) fail(`${where}: pinyinFirst 只允许小写字母，当前 "${link.pinyinFirst}"`);
      const letters = (s) => [...String(s)].filter((c) => /[a-z]/.test(c)).join('');
      const first = letters(link.pinyinFirst);
      let i = 0;
      for (const c of letters(link.pinyin)) if (c === first[i]) i++;
      if (first && i !== first.length) fail(`${where}: pinyinFirst "${link.pinyinFirst}" 不是 pinyin "${link.pinyin}" 的首字母子序列`);

      const urls = Array.isArray(link.url) ? link.url.map((e) => e.url) : [link.url];
      if (Array.isArray(link.url) && link.url.length < 2) fail(`${where}: 多入口至少两条`);
      for (const raw of urls) {
        try {
          const url = new URL(raw);
          if (!ALLOWED_PROTOCOLS.has(url.protocol)) fail(`${where}: 不允许的 URL scheme ${url.protocol}（${raw}）`);
          if ((url.protocol === 'http:' || url.protocol === 'https:') && !url.hostname) fail(`${where}: URL 缺少主机名（${raw}）`);
          if (url.protocol === 'http:') warn(`${where}: 明文 http:// 链接（${raw}）`);
        } catch {
          fail(`${where}: URL 无法解析（${raw}）`);
        }
      }
      if (link.qr && Array.isArray(link.url)) fail(`${where}: qr 与多入口冲突`);
      if (link.qrNote && !link.qr) fail(`${where}: qrNote 缺少 qr: true`);

      const iconRel = `icons/${data.id}/${link.id}.webp`;
      const iconAbs = join(ROOT, 'public', iconRel);
      usedIcons.add(iconRel);
      if (!existsSync(iconAbs)) {
        fail(`${where}: 图标缺失 public/${iconRel}`);
      } else {
        const buf = readFileSync(iconAbs);
        const size = statSync(iconAbs).size;
        if (size === 0) fail(`${where}: 图标为空文件 public/${iconRel}`);
        if (size > 200 * 1024) fail(`${where}: 图标超过 200KB（${Math.round(size / 1024)}KB）`);
        if (buf.subarray(0, 4).toString() !== 'RIFF' || buf.subarray(8, 12).toString() !== 'WEBP') {
          fail(`${where}: 图标不是 webp public/${iconRel}`);
        }
      }
      allLinks.push({ cat: data.id, file, ...link });
    }
  }
}

const byUrl = new Map();
const byTitle = new Map();
for (const link of allLinks) {
  const urls = Array.isArray(link.url) ? link.url.map((e) => e.url) : [link.url];
  for (const u of urls) {
    if (!byUrl.has(u)) byUrl.set(u, []);
    byUrl.get(u).push(`${link.cat}/${link.id}`);
  }
  if (!byTitle.has(link.title)) byTitle.set(link.title, []);
  byTitle.get(link.title).push(`${link.cat}/${link.id}`);
}
for (const [u, refs] of byUrl) if (refs.length > 1) fail(`URL 重复 ${u}: ${refs.join(' | ')}`);
for (const [t, refs] of byTitle) if (refs.length > 1) fail(`标题重复 ${t}: ${refs.join(' | ')}`);

const iconFiles = [];
const walk = (dir) => {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name);
    if (entry.isDirectory()) walk(p);
    else iconFiles.push(p);
  }
};
if (existsSync(ICONS_DIR)) walk(ICONS_DIR);
const orphans = iconFiles
  .filter((p) => !p.includes('/icons/topbar/'))
  .map((p) => relative(join(ROOT, 'public'), p).replaceAll('\\', '/'))
  .filter((rel) => !usedIcons.has(rel));
if (orphans.length) warn(`孤儿图标 ${orphans.length} 个：${orphans.join(', ')}`);

for (const w of warnings) console.warn(`WARN ${w}`);
for (const e of errors) console.error(`FAIL ${e}`);
console.log(`check-content: ${files.length} 分类 / ${allLinks.length} 链接 / ${errors.length} 错误 / ${warnings.length} 警告`);
if (errors.length) process.exit(1);
