/** 契约门禁：data-* 生产端、运行时 Tailwind 类与断点同步 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const errors = [];
const fail = (msg) => errors.push(msg);

const walk = (dir, exts) => {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(p, exts));
    else if (exts.some((e) => entry.name.endsWith(e))) out.push(p);
  }
  return out;
};

const srcFiles = walk(join(ROOT, 'src'), ['.astro', '.ts', '.css']);
const codeFiles = srcFiles.filter((p) => !p.endsWith('.css'));
const cssFiles = srcFiles.filter((p) => p.endsWith('.css'));
const code = codeFiles.map((p) => readFileSync(p, 'utf8')).join('\n');
const css = cssFiles.map((p) => readFileSync(p, 'utf8')).join('\n');

// CSS 里出现的 data-* 选择器必须有人产出
const produced = new Set([...code.matchAll(/\b(data-[a-z0-9-]+)/g)].map((m) => m[1]));
for (const m of code.matchAll(/dataset\.([a-zA-Z0-9]+)\s*=/g)) {
  produced.add(`data-${m[1].replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`);
}
for (const file of cssFiles) {
  const text = readFileSync(file, 'utf8');
  for (const m of text.matchAll(/\[(data-[a-z0-9-]+)/g)) {
    if (!produced.has(m[1])) fail(`${relative(ROOT, file)}: 选择器 [${m[1]}] 没有源码生产端`);
  }
}

// TS 模板字符串里运行时拼的 Tailwind 类必须真的进了构建 CSS
const distCssFiles = walk(join(ROOT, 'dist'), ['.css']);
if (!distCssFiles.length) fail('dist 中没有 CSS，先运行 npm run build');
const distCss = distCssFiles.map((p) => readFileSync(p, 'utf8')).join('\n');
const utility =
  /^(?:[a-z-]+:)*(?:bg|text|border|ring|outline|shadow|fill|stroke|from|via|to|divide|placeholder|accent|caret|decoration|font|leading|tracking|rounded|p|px|py|pt|pr|pb|pl|m|mx|my|mt|mr|mb|ml|w|h|size|min-w|min-h|max-w|max-h|gap|space-x|space-y|grid-cols|col-span|row-span|flex|inline-flex|block|inline-block|hidden|grid|items|justify|content|self|place|relative|absolute|fixed|sticky|inset|top|right|bottom|left|z|overflow|truncate|whitespace|break|align|object|aspect|transition|duration|ease|animate|opacity|scale|rotate|translate|origin|cursor|select|pointer-events|sr-only|not-sr-only|group|peer|dark|backdrop|list|table|columns|basis|order|grow|shrink|isolation|mix-blend|filter|blur|brightness|contrast|grayscale|hue-rotate|invert|saturate|sepia|drop-shadow)(?:-|$|\/)/;
const escapeCss = (s) => s.replace(/[:/\[\]().,%#!]/g, (c) => `\\${c}`);
const seen = new Set();
for (const file of codeFiles) {
  const text = readFileSync(file, 'utf8');
  for (const m of text.matchAll(/class=["']([^"']+)["']/g)) {
    for (const token of m[1].split(/\s+/)) {
      if (!token || token.includes('$') || token.includes('{') || token.includes('}')) continue;
      if (!utility.test(token)) continue;
      if (seen.has(token)) continue;
      seen.add(token);
      if (!distCss.includes(escapeCss(token))) fail(`${relative(ROOT, file)}: 运行时类 "${token}" 未进入构建 CSS`);
    }
  }
}

// JS 断点常量必须能在 CSS @media 里找到
const bpText = readFileSync(join(ROOT, 'src/web/shared/breakpoints.ts'), 'utf8');
const mediaNums = new Set([...css.matchAll(/@media[^{]*\(min-width:\s*(\d+)px\)/g)].map((m) => m[1]));
for (const m of bpText.matchAll(/BREAKPOINT_[A-Z]+\s*=\s*(\d+)/g)) {
  if (!mediaNums.has(m[1])) fail(`breakpoints.ts: ${m[1]}px 没有对应的 CSS @media`);
}

for (const e of errors) console.error(`FAIL ${e}`);
console.log(`check-contracts: ${seen.size} 运行时类 / ${errors.length} 错误`);
if (errors.length) process.exit(1);
