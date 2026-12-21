/** 真实浏览器门禁：静态服务 + 系统 Chrome + 原生 CDP，无额外依赖 */
import { createServer } from 'node:http';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn, spawnSync } from 'node:child_process';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const DIST = join(ROOT, 'dist');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

if (!existsSync(DIST)) {
  console.error('dist/ 不存在，请先 npm run build');
  process.exit(1);
}

const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  'google-chrome',
  'google-chrome-stable',
  'chromium',
  'chromium-browser',
].filter(Boolean);
const chromePath = CHROME_CANDIDATES.find(
  (bin) => spawnSync(bin, ['--version'], { stdio: 'ignore' }).status === 0,
);
if (!chromePath) {
  console.warn('check-browser: 未找到 Chrome/Chromium，跳过真实浏览器检查（可设置 CHROME_PATH）');
  process.exit(process.env.CI === 'true' ? 1 : 3);
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.xml': 'application/xml; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
};

const server = createServer((req, res) => {
  try {
    const pathname = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname);
    const rel = pathname === '/' ? 'index.html' : pathname.endsWith('/') ? `${pathname.slice(1)}index.html` : pathname.slice(1);
    let file = resolve(DIST, rel);
    if (!file.startsWith(DIST) || !existsSync(file) || statSync(file).isDirectory()) {
      const alt = resolve(DIST, rel, 'index.html');
      file = existsSync(alt) ? alt : resolve(DIST, '404.html');
      if (!existsSync(file)) {
        res.writeHead(404).end('not found');
        return;
      }
      if (file.endsWith('404.html')) {
        res.writeHead(404, { 'content-type': MIME['.html'] }).end(readFileSync(file));
        return;
      }
    }
    res.writeHead(200, {
      'content-type': MIME[extname(file)] ?? 'application/octet-stream',
      'cache-control': 'no-store',
    });
    res.end(readFileSync(file));
  } catch (err) {
    res.writeHead(500).end(String(err));
  }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;

const profile = mkdtempSync(join(tmpdir(), 'cyitong-nav-chrome-'));
const chrome = spawn(
  chromePath,
  [
    '--headless=new',
    '--no-sandbox',
    '--disable-gpu',
    '--disable-dev-shm-usage',
    '--hide-scrollbars',
    '--no-first-run',
    '--disable-extensions',
    '--remote-debugging-port=0',
    `--user-data-dir=${profile}`,
    '--window-size=1280,900',
    'about:blank',
  ],
  { stdio: 'ignore' },
);

class CDP {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.id = 0;
    this.pending = new Map();
    this.handlers = new Map();
  }
  async connect() {
    this.ws = new WebSocket(this.wsUrl);
    await new Promise((res, rej) => {
      this.ws.onopen = res;
      this.ws.onerror = rej;
    });
    this.ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(JSON.stringify(msg.error)));
        else resolve(msg.result);
      } else if (msg.method) {
        for (const h of this.handlers.get(msg.method) ?? []) h(msg.params);
      }
    };
    return this;
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  on(method, fn) {
    if (!this.handlers.has(method)) this.handlers.set(method, []);
    this.handlers.get(method).push(fn);
  }
  waitEvent(method, timeout = 15000) {
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error(`timeout ${method}`)), timeout);
      const fn = (p) => {
        clearTimeout(t);
        const arr = this.handlers.get(method);
        arr.splice(arr.indexOf(fn), 1);
        resolve(p);
      };
      this.on(method, fn);
    });
  }
  async init() {
    await this.send('Page.enable');
    await this.send('Runtime.enable');
    await this.send('Network.enable');
    this.exceptions = [];
    this.consoleErrors = [];
    this.on('Runtime.exceptionThrown', (p) =>
      this.exceptions.push(`${p.exceptionDetails.text} ${p.exceptionDetails.exception?.description ?? ''}`),
    );
    this.on('Runtime.consoleAPICalled', (p) => {
      if (p.type === 'error') {
        this.consoleErrors.push(p.args.map((a) => a.value ?? a.description).join(' '));
      }
    });
    return this;
  }
  async navigate(url, waitMs = 700) {
    const loaded = this.waitEvent('Page.loadEventFired').catch(() => null);
    await this.send('Page.navigate', { url });
    await loaded;
    await sleep(waitMs);
  }
  async eval(expression) {
    const r = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) {
      throw new Error(`${r.exceptionDetails.text} ${r.exceptionDetails.exception?.description ?? ''}`);
    }
    return r.result.value;
  }
  async viewport(width, height, mobile = false) {
    await this.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile });
  }
  async reducedMotion(reduce) {
    await this.send('Emulation.setEmulatedMedia', {
      features: [{ name: 'prefers-reduced-motion', value: reduce ? 'reduce' : 'no-preference' }],
    });
  }
  async key(key, code, vk, text) {
    await this.send('Input.dispatchKeyEvent', {
      type: 'keyDown',
      key,
      code,
      windowsVirtualKeyCode: vk,
      nativeVirtualKeyCode: vk,
      text,
    });
    await this.send('Input.dispatchKeyEvent', {
      type: 'keyUp',
      key,
      code,
      windowsVirtualKeyCode: vk,
      nativeVirtualKeyCode: vk,
    });
  }
  close() {
    this.ws?.close();
  }
}

const results = [];
const check = (name, pass, detail = '') => {
  results.push({ name, pass: Boolean(pass), detail: String(detail ?? '') });
  console.log(`${pass ? 'PASS' : 'FAIL'} ${name}${pass ? '' : ` — ${detail}`}`);
};

let cdp = null;
let exitCode = 0;
try {
  const portFile = join(profile, 'DevToolsActivePort');
  for (let i = 0; i < 100 && !existsSync(portFile); i++) await sleep(100);
  if (!existsSync(portFile)) throw new Error('Chrome 未生成 DevToolsActivePort');
  const [port] = readFileSync(portFile, 'utf8').trim().split('\n');
  let pageWs = '';
  for (let i = 0; i < 50 && !pageWs; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      pageWs = list.find((t) => t.type === 'page')?.webSocketDebuggerUrl ?? '';
    } catch {}
    if (!pageWs) await sleep(100);
  }
  if (!pageWs) throw new Error('Chrome 未返回 page target');
  cdp = await new CDP(pageWs).connect();
  await cdp.init();

  // 1. 桌面首页：SSR 搜索范围芯片、skip link、隐藏子链接不可聚焦、aria-controls 目标
  await cdp.viewport(1280, 900, false);
  await cdp.navigate(`${base}/?q=xxw`);
  const desktop = await cdp.eval(`(() => {
    const ctxLabel = document.querySelector('[data-role="ctx-label"]');
    const ctxBtn = document.querySelector('[data-role="ctx-btn"]');
    const firstFocusable = [...document.body.querySelectorAll('a[href],button:not([disabled]),input:not([disabled]),select,textarea,[tabindex]:not([tabindex="-1"])')]
      .find(e => e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden');
    const controlsOk = [...document.querySelectorAll('[aria-controls]')].every(b => document.getElementById(b.getAttribute('aria-controls')));
    const hiddenSubs = [...document.querySelectorAll('.sidebar-group')].every(g => {
      const sub = g.querySelector('.sidebar-sub');
      if (!sub) return true;
      return g.classList.contains('open') || getComputedStyle(sub).visibility === 'hidden';
    });
    const dialogsOk = [...document.querySelectorAll('dialog')].every(d => {
      const id = d.getAttribute('aria-labelledby');
      return id && document.getElementById(id)?.textContent?.trim();
    });
    const titles = [...document.querySelectorAll('nav-search a[data-title]')].map(a => a.dataset.title);
    const history = document.querySelector('#topbar-history');
    return {
      ctxLabel: ctxLabel?.textContent?.trim(),
      ctxAria: ctxBtn?.getAttribute('aria-label'),
      input: document.querySelector('nav-search [data-role="input"]')?.value,
      hit: titles.some(t => t.includes('学信网')),
      firstClass: typeof firstFocusable?.className === 'string' ? firstFocusable.className : '',
      controlsOk,
      hiddenSubs,
      dialogsOk,
      historyRole: history?.getAttribute('role'),
      historyLabel: history?.getAttribute('aria-label'),
    };
  })()`);
  check('搜索范围芯片有内容且 aria-label 与文本同步', desktop.ctxLabel && desktop.ctxAria === `搜索范围：${desktop.ctxLabel}`, JSON.stringify(desktop));
  check('?q=xxw 命中站内结果', desktop.input === 'xxw' && desktop.hit, JSON.stringify(desktop));
  await cdp.eval(`document.activeElement?.blur()`);
  await cdp.key('Tab', 'Tab', 9);
  await sleep(250);
  const skipState = await cdp.eval(`(() => { const s = document.querySelector('a.skip-link'); return { active: document.activeElement === s, focused: s?.matches(':focus'), top: s?.getBoundingClientRect().top ?? -999 }; })()`);
  check('skip link 是首个可聚焦元素且聚焦后可见', desktop.firstClass.includes('skip-link') && skipState.active && skipState.focused && skipState.top >= 0 && skipState.top < 80, `${desktop.firstClass} ${JSON.stringify(skipState)}`);
  const fontState = await cdp.eval(`(async () => { await document.fonts.ready; const faces = [...document.fonts].filter(f => f.family.includes('DingTalk')); return { faces: faces.length, loaded: faces.some(f => f.status === 'loaded'), family: getComputedStyle(document.body).fontFamily }; })()`);
  check('字体已加载并应用到正文', fontState.loaded && fontState.family.includes('DingTalk'), JSON.stringify(fontState));
  check('aria-controls 目标均存在', desktop.controlsOk, JSON.stringify(desktop));
  check('桌面关闭的侧栏子菜单 visibility:hidden', desktop.hiddenSubs, JSON.stringify(desktop));
  check('dialog 均有非空 aria-labelledby', desktop.dialogsOk, JSON.stringify(desktop));
  check('历史浮层有 dialog 角色与可访问名', desktop.historyRole === 'dialog' && desktop.historyLabel === '搜索历史', JSON.stringify(desktop));

  await cdp.eval(`document.querySelector('.sidebar-cat-toggle').focus()`);
  await cdp.key('Tab', 'Tab', 9);
  const afterToggleTab = await cdp.eval(`(() => {
    const a = document.activeElement;
    return { inSub: !!a.closest('.sidebar-sub'), cls: typeof a.className === 'string' ? a.className : '', text: (a.textContent || '').trim().slice(0, 12) };
  })()`);
  check('Tab 不落入隐藏的侧栏子链接', !afterToggleTab.inSub, JSON.stringify(afterToggleTab));

  // 2. 多入口 dialog 与 QR dialog
  await cdp.navigate(`${base}/?q=scihub`);
  await cdp.eval(`document.querySelector('nav-search a[data-entries]')?.click()`);
  await sleep(150);
  const multi = await cdp.eval(`(() => {
    const d = document.querySelector('nav-dialog dialog');
    const id = d?.getAttribute('aria-labelledby');
    return { open: d?.open, label: id ? document.getElementById(id)?.textContent?.trim() : '', locked: document.body.classList.contains('overflow-hidden') };
  })()`);
  check('多入口弹窗有可访问名并锁定滚动', multi.open && multi.label && multi.locked, JSON.stringify(multi));
  await cdp.key('Escape', 'Escape', 27);
  await sleep(150);
  const multiClosed = await cdp.eval(`({ open: document.querySelector('nav-dialog dialog')?.open, locked: document.body.classList.contains('overflow-hidden') })`);
  check('Esc 关闭多入口弹窗并解锁', !multiClosed.open && !multiClosed.locked, JSON.stringify(multiClosed));

  await cdp.navigate(`${base}/?q=alipay`);
  await cdp.eval(`document.querySelector('nav-search a[data-qr]')?.click()`);
  await sleep(800);
  const qr = await cdp.eval(`(() => { const d = document.querySelector('nav-dialog dialog'); return { open: d?.open, img: [...(d?.querySelectorAll('img') ?? [])].some(i => i.src.startsWith('data:image')), title: d?.querySelector('[data-role="title"]')?.textContent?.trim() }; })()`);
  check('二维码弹窗正常打开并渲染图片', qr.open && qr.img && qr.title, JSON.stringify(qr));
  await cdp.key('Escape', 'Escape', 27);
  await sleep(150);

  // 3. 快捷方式弹窗可访问名
  await cdp.navigate(`${base}/`);
  await cdp.eval(`document.querySelector('[data-quick-add]')?.click()`);
  await sleep(150);
  const quickDlg = await cdp.eval(`(() => {
    const d = document.querySelector('nav-quick-add dialog');
    const id = d?.getAttribute('aria-labelledby');
    return { open: d?.open, label: id ? document.getElementById(id)?.textContent?.trim() : '', locked: document.body.classList.contains('overflow-hidden') };
  })()`);
  check('快捷方式弹窗有可访问名', quickDlg.open && quickDlg.label === '添加快捷方式' && quickDlg.locked, JSON.stringify(quickDlg));
  await cdp.key('Escape', 'Escape', 27);
  await sleep(150);
  const quickClosed = await cdp.eval(`({ open: document.querySelector('nav-quick-add dialog')?.open, locked: document.body.classList.contains('overflow-hidden') })`);
  check('Esc 关闭快捷方式弹窗并解锁', !quickClosed.open && !quickClosed.locked, JSON.stringify(quickClosed));

  // 4. 移动端关闭抽屉不可聚焦；打开后语义、焦点陷阱、Esc 归还
  await cdp.viewport(390, 844, true);
  await cdp.navigate(`${base}/`);
  const closedDrawer = await cdp.eval(`(() => {
    const aside = document.querySelector('#sidebar');
    return { inert: aside?.hasAttribute('inert'), hidden: aside?.getAttribute('aria-hidden'), visibility: getComputedStyle(aside).visibility };
  })()`);
  check('移动端关闭抽屉 inert + aria-hidden', closedDrawer.inert && closedDrawer.hidden === 'true', JSON.stringify(closedDrawer));

  await cdp.eval(`document.querySelector('[data-mobile-nav-open]')?.click()`);
  await sleep(320);
  const openDrawer = await cdp.eval(`(() => {
    const aside = document.querySelector('#sidebar');
    const opener = document.querySelector('[data-mobile-nav-open]');
    const els = [...aside.querySelectorAll('a[href],button:not([disabled])')].filter(e => e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden');
    els[els.length - 1]?.focus();
    return {
      role: aside.getAttribute('role'),
      modal: aside.getAttribute('aria-modal'),
      label: aside.getAttribute('aria-label'),
      inert: aside.hasAttribute('inert'),
      expanded: opener.getAttribute('aria-expanded'),
      openerLabel: opener.getAttribute('aria-label'),
      locked: document.body.classList.contains('overflow-hidden'),
      last: (document.activeElement?.textContent || '').trim().slice(0, 12),
    };
  })()`);
  check('移动端打开抽屉有 dialog 语义并锁定滚动', openDrawer.role === 'dialog' && openDrawer.modal === 'true' && openDrawer.label && !openDrawer.inert && openDrawer.locked, JSON.stringify(openDrawer));
  check('菜单按钮展开时标签与 aria-expanded 同步', openDrawer.expanded === 'true' && openDrawer.openerLabel === '关闭菜单', JSON.stringify(openDrawer));
  await cdp.key('Tab', 'Tab', 9);
  const drawerTrap = await cdp.eval(`({ inside: !!document.activeElement.closest('#sidebar'), text: (document.activeElement.textContent || '').trim().slice(0, 12) })`);
  check('移动端抽屉焦点陷阱：末尾 Tab 回到开头', drawerTrap.inside && drawerTrap.text, JSON.stringify(drawerTrap));
  await cdp.key('Escape', 'Escape', 27);
  await sleep(150);
  const closedAgain = await cdp.eval(`(() => {
    const aside = document.querySelector('#sidebar');
    const opener = document.querySelector('[data-mobile-nav-open]');
    return {
      inert: aside.hasAttribute('inert'),
      hidden: aside.getAttribute('aria-hidden'),
      expanded: opener.getAttribute('aria-expanded'),
      openerLabel: opener.getAttribute('aria-label'),
      locked: document.body.classList.contains('overflow-hidden'),
      focusBack: document.activeElement === opener,
      role: aside.getAttribute('role'),
    };
  })()`);
  check('Esc 关闭抽屉后语义恢复、解锁并归还焦点', closedAgain.inert && closedAgain.hidden === 'true' && closedAgain.expanded === 'false' && closedAgain.openerLabel === '打开菜单' && !closedAgain.locked && closedAgain.focusBack && !closedAgain.role, JSON.stringify(closedAgain));

  // 5. 工具箱抽屉：语义、标签、焦点陷阱、Esc、reduced-motion
  await cdp.eval(`document.querySelector('[data-role="tools-open"]')?.click()`);
  await sleep(200);
  const tools = await cdp.eval(`(() => {
    const panel = document.querySelector('[data-role="tools-panel"]');
    const opener = document.querySelector('[data-role="tools-open"]');
    const els = [...panel.querySelectorAll('a[href],button:not([disabled])')].filter(e => e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden');
    els[els.length - 1]?.focus();
    return {
      hidden: panel.hidden,
      role: panel.getAttribute('role'),
      modal: panel.getAttribute('aria-modal'),
      label: panel.getAttribute('aria-label'),
      expanded: opener.getAttribute('aria-expanded'),
      openerLabel: opener.getAttribute('aria-label'),
      locked: document.body.classList.contains('overflow-hidden'),
    };
  })()`);
  check('工具箱打开有 dialog 语义与标签同步', !tools.hidden && tools.role === 'dialog' && tools.modal === 'true' && tools.label === '工具箱' && tools.expanded === 'true' && tools.openerLabel === '关闭工具箱' && tools.locked, JSON.stringify(tools));
  await cdp.key('Tab', 'Tab', 9);
  const toolsTrap = await cdp.eval(`({ inside: !!document.activeElement.closest('[data-role="tools-panel"]'), text: (document.activeElement.textContent || '').trim().slice(0, 12) })`);
  check('工具箱焦点陷阱：末尾 Tab 回到开头', toolsTrap.inside && toolsTrap.text, JSON.stringify(toolsTrap));
  await cdp.key('Escape', 'Escape', 27);
  await sleep(420);
  const toolsClosed = await cdp.eval(`(() => {
    const panel = document.querySelector('[data-role="tools-panel"]');
    const opener = document.querySelector('[data-role="tools-open"]');
    return { hidden: panel.hidden, expanded: opener.getAttribute('aria-expanded'), openerLabel: opener.getAttribute('aria-label'), locked: document.body.classList.contains('overflow-hidden'), focusBack: document.activeElement === opener };
  })()`);
  check('Esc 关闭工具箱后恢复状态并归还焦点', toolsClosed.hidden && toolsClosed.expanded === 'false' && toolsClosed.openerLabel === '打开工具箱' && !toolsClosed.locked && toolsClosed.focusBack, JSON.stringify(toolsClosed));

  await cdp.reducedMotion(true);
  await cdp.eval(`document.querySelector('[data-role="tools-open"]')?.click()`);
  await sleep(150);
  await cdp.key('Escape', 'Escape', 27);
  await sleep(180);
  const reduced = await cdp.eval(`(() => { const panel = document.querySelector('[data-role="tools-panel"]'); return { hidden: panel.hidden, locked: document.body.classList.contains('overflow-hidden') }; })()`);
  check('reduced-motion 下工具箱可关闭', reduced.hidden && !reduced.locked, JSON.stringify(reduced));
  await cdp.reducedMotion(false);

  // 6. 分类 tab 筛选与 aria-labelledby
  await cdp.viewport(1280, 900, false);
  await cdp.navigate(`${base}/`);
  const tabsBefore = await cdp.eval(`({ visible: [...document.querySelectorAll('.cat-grid .link-tile')].filter(p => !p.hidden).length, more: !!document.querySelector('.cat-more:not([hidden])') })`);
  await cdp.eval(`document.querySelector('.cat-more:not([hidden])')?.click()`);
  await sleep(350);
  const tabsMore = await cdp.eval(`({ visible: [...document.querySelectorAll('.cat-grid .link-tile')].filter(p => !p.hidden).length })`);
  check('分类更多面板可展开', tabsBefore.more && tabsMore.visible > tabsBefore.visible, JSON.stringify({ tabsBefore, tabsMore }));
  await cdp.eval(`document.querySelectorAll('.cat-tab')[1]?.click()`);
  await sleep(250);
  const tabsState = await cdp.eval(`(() => {
    const tabs = [...document.querySelectorAll('.cat-tab')];
    const active = tabs.find(t => t.getAttribute('aria-selected') === 'true');
    const panel = active ? document.getElementById(active.getAttribute('aria-controls')) : null;
    return { active: active?.id, labelledby: panel?.getAttribute('aria-labelledby'), panels: document.querySelectorAll('.cat-grid').length };
  })()`);
  check('分类 tab 切换同步 aria-labelledby', tabsState.panels > 0 && tabsState.labelledby && tabsState.labelledby === tabsState.active, JSON.stringify(tabsState));

  // 7. 快捷方式新增、持久化与损坏存储恢复
  await cdp.navigate(`${base}/`);
  await cdp.eval(`localStorage.clear()`);
  await cdp.navigate(`${base}/`);
  await cdp.eval(`document.querySelector('[data-quick-add]')?.click()`);
  await sleep(120);
  await cdp.eval(`(() => {
    const d = document.querySelector('nav-quick-add');
    d.querySelector('[data-role="url"]').value = 'https://example.com/';
    d.querySelector('[data-role="title"]').value = '示例站点';
    d.querySelector('[data-role="form"]').requestSubmit();
  })()`);
  await sleep(350);
  const added = await cdp.eval(`({ tile: [...document.querySelectorAll('#quick-tiles a.quick-tile')].some(a => a.dataset.title === '示例站点'), stored: localStorage.getItem('nav:pinned-sites')?.includes('example.com') })`);
  check('快捷方式可添加并写入 localStorage', added.tile && added.stored, JSON.stringify(added));
  await cdp.navigate(`${base}/`);
  const persisted = await cdp.eval(`[...document.querySelectorAll('#quick-tiles a.quick-tile')].some(a => a.dataset.title === '示例站点')`);
  check('快捷方式刷新后持久化', persisted, String(persisted));
  await cdp.eval(`localStorage.setItem('nav:pinned-sites', '{bad json')`);
  await cdp.navigate(`${base}/`);
  const corrupt = await cdp.eval(`({ tiles: document.querySelectorAll('#quick-tiles a.quick-tile').length, defaultTile: !!document.querySelector('#quick-tiles a.quick-tile') })`);
  check('损坏的快捷方式存储不导致白屏', corrupt.tiles > 0, JSON.stringify(corrupt));

  // 8. 运行期无异常与控制台错误
  const noise = cdp.consoleErrors.filter((msg) => !/favicon/i.test(msg));
  check('浏览器运行期无未捕获异常', cdp.exceptions.length === 0, JSON.stringify(cdp.exceptions.slice(0, 3)));
  check('浏览器运行期无 console error', noise.length === 0, JSON.stringify(noise.slice(0, 3)));

  if (results.some((r) => !r.pass)) exitCode = 1;
} catch (err) {
  console.error(`check-browser 崩溃: ${err.stack || err}`);
  exitCode = 1;
} finally {
  cdp?.close();
  chrome.kill('SIGKILL');
  server.close();
  await sleep(150);
  rmSync(profile, { recursive: true, force: true });
}

const passed = results.filter((r) => r.pass).length;
console.log(`check-browser: ${passed}/${results.length} 通过`);
process.exit(exitCode);
