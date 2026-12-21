/** 性能门禁：字体/HTML/CSS/首屏 JS 的 gzip 预算 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const DIST = join(ROOT, 'dist');
const KB = 1024;
const BUDGET = { html: 80 * KB, css: 20 * KB, js: 45 * KB };
const errors = [];
const fail = (msg) => errors.push(msg);

if (!existsSync(DIST)) {
  console.error('dist/ 不存在，请先 npm run build');
  process.exit(1);
}

const walk = (dir) => {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(p));
    else out.push(p);
  }
  return out;
};
const files = walk(DIST);
const gz = (buf) => gzipSync(buf, { level: 9 }).length;
const fmt = (n) => `${(n / KB).toFixed(1)}KB`;

const indexHtml = readFileSync(join(DIST, 'index.html'));
const htmlGz = gz(indexHtml);
if (htmlGz > BUDGET.html) fail(`index.html gzip ${fmt(htmlGz)} > ${fmt(BUDGET.html)}`);

const cssFiles = files.filter((p) => p.endsWith('.css'));
const cssGz = cssFiles.reduce((sum, p) => sum + gz(readFileSync(p)), 0);
if (cssGz > BUDGET.css) fail(`CSS gzip ${fmt(cssGz)} > ${fmt(BUDGET.css)}`);

const entryScripts = [...indexHtml.toString().matchAll(/<script[^>]*type="module"[^>]*src="([^"]+)"/g)].map(
  (m) => m[1],
);
if (!entryScripts.length) fail('index.html 中没有入口 module 脚本');
const visited = new Set();
const queue = entryScripts.map((src) => join(DIST, src.replace(/^\//, '')));
while (queue.length) {
  const file = queue.pop();
  if (visited.has(file)) continue;
  if (!existsSync(file)) {
    fail(`入口脚本不存在 ${relative(DIST, file)}`);
    continue;
  }
  visited.add(file);
  const code = readFileSync(file, 'utf8');
  for (const m of code.matchAll(/(?:from\s*|import\s*)["']\.\/([^"']+)["']/g)) {
    queue.push(join(dirname(file), m[1]));
  }
}
const jsGz = [...visited].reduce((sum, p) => sum + gz(readFileSync(p)), 0);
if (jsGz > BUDGET.js) fail(`首屏 JS gzip ${fmt(jsGz)} > ${fmt(BUDGET.js)}`);

for (const e of errors) console.error(`FAIL ${e}`);
console.log(
  `check-perf: html ${fmt(htmlGz)} / css ${fmt(cssGz)} / js ${fmt(jsGz)} (${visited.size} 初始 chunk) / ${errors.length} 错误`,
);
if (errors.length) process.exit(1);
