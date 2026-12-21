/** 验收总入口：内容 → 构建 → 产物 → 契约 → 性能 → 浏览器 */
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const run = (cmd, args, env = process.env) => spawnSync(cmd, args, { cwd: ROOT, stdio: 'inherit', env });

const steps = ['check-content', 'build', 'check-dist', 'check-contracts', 'check-perf'];
for (const step of steps) {
  console.log(`\n▶ ${step}`);
  const res = run('npm', ['run', step]);
  if (res.status !== 0) process.exit(res.status ?? 1);
}

console.log('\n▶ check-browser');
const browser = run(process.execPath, ['scripts/check-browser.mjs']);
if (browser.status === 3) {
  if (process.env.CI === 'true') {
    console.error('CI 环境缺少 Chrome，浏览器门禁失败');
    process.exit(1);
  }
  console.warn('本地缺少 Chrome，已跳过浏览器门禁');
} else if (browser.status !== 0) {
  process.exit(browser.status ?? 1);
}

console.log('\naccept: 全部门禁通过');
