/** 站内搜索：分词、字段加权、首字母宽容匹配，拼音与 bigram 兜底 */

import type { Link } from '../../content.config';

export interface SiteRecord extends Omit<Link, 'desc'> {
  desc: string;
  catId: string;
  catName: string;
  subName: string;
  icon: string;
}

/** 字段权重。标题远高于其余字段；URL 只在三个字以上的词参与，避开域名噪声 */
const FIELD = { title: 100, cat: 33, sub: 47, pinyin: 30, desc: 24, url: 18 } as const;

// 全角字母与全角空格，输入法状态下常见
const FULLWIDTH = /[！-～]/g;
const SPACES = /[　 ]/g;

function toHalf(s: string): string {
  return s
    .replace(FULLWIDTH, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(SPACES, ' ');
}

function norm(s: string): string {
  return toHalf(s).toLowerCase();
}

/** 二元组 Dice 系数，用于标题与拼音的模糊兜底 */
function bigramDice(a: string, b: string): number {
  if (a.length < 2 || b.length < 2) return 0;
  const grams = new Map<string, number>();
  for (let i = 0; i + 1 < a.length; i++) {
    const g = a.slice(i, i + 2);
    grams.set(g, (grams.get(g) ?? 0) + 1);
  }
  let overlap = 0;
  for (let i = 0; i + 1 < b.length; i++) {
    const g = b.slice(i, i + 2);
    const n = grams.get(g) ?? 0;
    if (n > 0) {
      overlap++;
      grams.set(g, n - 1);
    }
  }
  return (2 * overlap) / Math.max(1, a.length - 1 + b.length - 1);
}

/** 子序列匹配：首字母之间允许夹字，xgw 能命中 xuegongwang */
function isSubseq(s: string, q: string): boolean {
  let i = 0;
  for (const ch of s) {
    if (ch === q[i]) i++;
    if (i === q.length) return true;
  }
  return i === q.length;
}

/** 单个词的命中分；0 表示这条记录出局 */
function tokenScore(rec: SiteRecord, tok: string): number {
  const t = tok;
  const title = norm(rec.title);

  if (title === t) return FIELD.title;
  if (title.startsWith(t)) return Math.round(FIELD.title * 0.8);
  if (title.includes(t)) return Math.round(FIELD.title * 0.55);

  const fi = norm(rec.pinyinFirst);
  if (fi.startsWith(t)) return 32;
  if (t.length >= 2 && fi.includes(t)) return 24;
  if (t.length >= 2 && isSubseq(fi, t)) return 15;

  if (norm(rec.pinyin).includes(t)) return FIELD.pinyin;

  if (norm(rec.subName).includes(t)) return FIELD.sub;
  if (norm(rec.catName).includes(t)) return FIELD.cat;
  if (norm(rec.desc).includes(t)) return FIELD.desc;

  if (t.length >= 3) {
    if (norm(rec.url).includes(t)) return FIELD.url;
    const dice = Math.max(bigramDice(title, t), bigramDice(norm(rec.pinyin), t));
    // 0.35 以下多为同域噪声，0.35 起算疑似拼写变体
    if (dice >= 0.35) return Math.round(FIELD.title * 0.28 * dice);
  }

  return 0;
}

/** 命中的字段数，作为同分时的次序 */
function extraHits(rec: SiteRecord, tok: string): number {
  const t = tok;
  let n = 0;
  if (norm(rec.title).includes(t)) n++;
  if (norm(rec.pinyinFirst).includes(t)) n++;
  if (norm(rec.pinyin).includes(t)) n++;
  if (norm(rec.catName).includes(t)) n++;
  if (norm(rec.subName).includes(t)) n++;
  if (norm(rec.desc).includes(t)) n++;
  if (t.length >= 3 && norm(rec.url).includes(t)) n++;
  return n;
}

/** 按空白与中英文标点切词 */
export function queryTokens(query: string): string[] {
  return norm(query).split(/[\s,，、;；。]+/).filter(Boolean);
}

/** 全部词都要命中才算候选；排序依次看总分、命中字段数、拼音 */
export function searchSites(records: SiteRecord[], query: string, limit = 30): SiteRecord[] {
  const tokens = queryTokens(query);
  if (tokens.length === 0) return [];

  const scored: { rec: SiteRecord; score: number; extra: number }[] = [];
  for (const rec of records) {
    let score = 0;
    let extra = 0;
    for (const tok of tokens) {
      const s = tokenScore(rec, tok);
      if (s === 0) {
        score = 0;
        break;
      }
      score += s;
      extra += extraHits(rec, tok);
    }
    if (score > 0) scored.push({ rec, score, extra });
  }

  return scored
    .sort(
      (a, b) =>
        b.score - a.score ||
        b.extra - a.extra ||
        norm(a.rec.pinyinFirst).localeCompare(norm(b.rec.pinyinFirst)),
    )
    .slice(0, limit)
    .map((x) => x.rec);
}
