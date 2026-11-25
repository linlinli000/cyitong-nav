/** 构建期为 public/icons 下的 webp 生成内容短哈希，供 URL 加版本号 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { createHash } from 'node:crypto';

/** 返回 URL → 8 位哈希 */
export function buildIconHashes(root = 'public'): Record<string, string> {
  const map: Record<string, string> = {};
  const walk = (dir: string) => {
    for (const ent of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, ent.name);
      if (ent.isDirectory()) walk(full);
      else if (ent.name.endsWith('.webp')) {
        const url = `/${relative(root, full)}`;
        map[url] = createHash('sha1').update(readFileSync(full)).digest('hex').slice(0, 8);
      }
    }
  };
  walk(join(root, 'icons'));
  return map;
}