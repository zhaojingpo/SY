// 把一次 /api/conditions 的返回结果写进天气页的离线快照标签里。
// 用途：接口不可达（断网、本地文件未配置线上地址）时页面仍有内容可看，并明确标注快照时间。
// 用法：node tools/snapshot.mjs <conditions.json> [目标 HTML]

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const src = process.argv[2];
const target = process.argv[3] || resolve(here, '..', '..', '三亚实时天气潮汐.html');

if (!src) {
  console.error('用法：node tools/snapshot.mjs <conditions.json> [目标 HTML]');
  process.exit(1);
}

const data = JSON.parse(readFileSync(src, 'utf8'));
if (!Array.isArray(data.days) || !data.days.length) {
  throw new Error('输入不是 /api/conditions 的返回结果（缺 days）');
}

let html = readFileSync(target, 'utf8');
const tag = '<script type="application/json" id="wx-snapshot">';
const start = html.indexOf(tag);
if (start < 0) throw new Error('目标 HTML 里没找到 #wx-snapshot 标签');
const end = html.indexOf('</script>', start);
if (end < 0) throw new Error('#wx-snapshot 标签没有闭合');

// 内联 JSON 里不能出现 < ，否则可能被当成标签提前结束
const json = JSON.stringify(data).replace(/</g, '\\u003c');

html = html.slice(0, start + tag.length) + json + html.slice(end);
writeFileSync(target, html, 'utf8');

console.log(`已写入离线快照：${data.days.length} 天，更新时间 ${data.updatedAt}`);
console.log(`目标：${target}`);
