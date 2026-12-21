/** 产物门禁：页面元信息、内部链接、SSR 宿主、sprite 与客户端边界 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const DIST = join(ROOT, 'dist');
const SITE = 'https://nav.cyitong.top';
const errors = [];
const fail = (msg) => errors.push(msg);

if (!existsSync(DIST)) {
  console.error('dist/ 不存在，请先 npm run build');
  process.exit(1);
}

const pages = ['index.html', 'about/index.html', 'contribute/index.html', '404.html'];
const walk = (dir) => {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(p));
    else out.push(p);
  }
  return out;
};
const allFiles = walk(DIST);
const relFiles = new Set(allFiles.map((p) => relative(DIST, p).replaceAll('\\', '/')));

for (const page of pages) if (!relFiles.has(page)) fail(`缺少页面 ${page}`);

const resolveDist = (pathname) => {
  const clean = decodeURIComponent(pathname.split(/[?#]/)[0]);
  if (clean.endsWith('/')) return `${clean.slice(1)}index.html`;
  return clean.slice(1);
};

const idsByPage = new Map();
const htmlByPage = new Map();
const usesByPage = new Map();
const symbolsByPage = new Map();

for (const page of pages) {
  if (!relFiles.has(page)) continue;
  const html = readFileSync(join(DIST, page), 'utf8');
  htmlByPage.set(page, html);
  const uses = new Set();
  usesByPage.set(page, uses);
  symbolsByPage.set(
    page,
    new Set([...html.matchAll(/<symbol\b[^>]*\bid="([^"]+)"/g)].map((m) => m[1])),
  );
  const ids = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]));
  idsByPage.set(page, ids);
  const is404 = page === '404.html';

  if (html.includes('astro-island')) fail(`${page}: 出现 astro-island`);
  if (/v=undefined/.test(html)) fail(`${page}: 出现 v=undefined`);
  if (/href="(?:javascript|data):/i.test(html)) fail(`${page}: 出现危险 href`);
  if (is404) {
    if (!/<meta name="robots" content="[^"]*noindex/.test(html)) fail(`${page}: 缺少 noindex`);
    if (/rel="canonical"/.test(html)) fail(`${page}: 404 不应输出 canonical`);
  } else {
    if (!/<meta name="robots" content="index, follow"/.test(html)) fail(`${page}: 缺少 index, follow`);
    if (!/<link rel="canonical" href="https:\/\/nav\.cyitong\.top\//.test(html)) fail(`${page}: 缺少 canonical`);
    if (!/<meta property="og:title"/.test(html) || !/<meta property="og:image"/.test(html)) fail(`${page}: 缺少 OG 标签`);
    const ld = html.match(/<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/);
    if (!ld) fail(`${page}: 缺少 JSON-LD`);
    else {
      try {
        JSON.parse(ld[1]);
      } catch {
        fail(`${page}: JSON-LD 无法解析`);
      }
    }
  }

  for (const m of html.matchAll(/<a\b[^>]*\bhref="([^"]+)"/g)) {
    const href = m[1];
    if (href.startsWith('#')) {
      if (href.length > 1 && !ids.has(href.slice(1))) fail(`${page}: 锚点 ${href} 不存在`);
      continue;
    }
    if (/^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith('//')) continue;
    if (href.startsWith('/')) {
      const target = resolveDist(href);
      if (target && !relFiles.has(target)) fail(`${page}: 内部链接 ${href} 不存在（${target}）`);
      if (href.includes('#')) {
        const [path, hash] = href.split('#');
        const targetPage = resolveDist(path || '/');
        if (hash && idsByPage.has(targetPage) && !idsByPage.get(targetPage).has(hash)) {
          fail(`${page}: 跨页锚点 ${href} 不存在`);
        }
      }
    }
  }

  for (const m of html.matchAll(/\b(?:src|href)="(\/[^"]+)"/g)) {
    const raw = m[1];
    if (raw.startsWith('//')) continue;
    if (/\.(?:js|css|woff2?|png|jpe?g|webp|svg|ico|xml|txt|json)(?:\?|$)/i.test(raw)) {
      const target = resolveDist(raw);
      if (!relFiles.has(target)) fail(`${page}: 资源 ${raw} 不存在（${target}）`);
    }
  }

  for (const m of html.matchAll(/<use\b[^>]*\bhref="#([^"]+)"/g)) uses.add(m[1]);

  if (page === 'index.html') {
    const ctx = html.match(/<span[^>]*data-role="ctx-label"[^>]*>([\s\S]*?)<\/span>/);
    if (!ctx) fail('index.html: 缺少 ctx-label');
    else if (!ctx[1].replace(/<[^>]+>/g, '').trim()) fail('index.html: ctx-label SSR 内容为空');
    if (!/aria-label="搜索范围：/.test(html)) fail('index.html: ctx-btn 缺少 SSR aria-label');
  }
}

for (const host of ['nav-backtotop', 'nav-theme-toggle', 'nav-tools', 'nav-cat-tabs', 'nav-search', 'nav-sidebar']) {
  const html = htmlByPage.get('index.html') ?? '';
  const m = html.match(new RegExp(`<${host}\\b[^>]*>([\\s\\S]*?)</${host}>`));
  if (!m) fail(`index.html: 缺少宿主 <${host}>`);
  else if (!m[1].trim()) fail(`index.html: 首屏宿主 <${host}> 内容为空`);
}

for (const [page, uses] of usesByPage) {
  const symbols = symbolsByPage.get(page);
  for (const use of uses) if (!symbols.has(use)) fail(`${page}: <use href="#${use}"> 在 sprite 中不存在`);
}

const sitemap = relFiles.has('sitemap.xml') ? readFileSync(join(DIST, 'sitemap.xml'), 'utf8') : '';
const locs = new Set([...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]));
for (const path of ['/', '/about/', '/contribute/']) {
  if (!locs.has(`${SITE}${path}`)) fail(`sitemap 缺少 ${path}`);
}
if ([...locs].some((l) => l.includes('404'))) fail('sitemap 不应包含 404');

const jsFiles = allFiles.filter((p) => p.endsWith('.js'));
const banned = ['astro:content', 'getCollection(', 'node:fs', 'execSync', '__ICON_HASHES__'];
for (const file of jsFiles) {
  const code = readFileSync(file, 'utf8');
  for (const token of banned) {
    if (code.includes(token)) fail(`${relative(DIST, file)}: 客户端 JS 含服务端内容 "${token}"`);
  }
}

const fonts = allFiles.filter((p) => p.endsWith('.woff2'));
if (!fonts.length) fail('dist 中没有 woff2 字体');
for (const page of pages) {
  const html = htmlByPage.get(page);
  if (!html) continue;
  const preload = html.match(/<link[^>]*rel="preload"[^>]*href="([^"]+\.woff2)"[^>]*>/);
  if (!preload) fail(`${page}: 缺少字体 preload`);
  else if (!relFiles.has(resolveDist(preload[1]))) fail(`${page}: 字体 preload 指向不存在的文件 ${preload[1]}`);
}

for (const e of errors) console.error(`FAIL ${e}`);
console.log(`check-dist: ${pages.length} 页面 / ${jsFiles.length} JS / ${fonts.length} 字体 / ${errors.length} 错误`);
if (errors.length) process.exit(1);
