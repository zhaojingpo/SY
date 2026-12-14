// 把工作区根目录的三个页面复制成部署用的静态文件。
// 根目录那三份是唯一来源，改完跑一次 npm run build 再部署。
//
//   三亚亲子行程_2026-12-26至31.html  →  public/index.html    行程主页
//   三亚实时天气潮汐.html             →  public/weather.html  天气 / 潮汐 / 风浪
//   三亚照片直播.html                 →  public/album.html    照片直播

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..', '..');
const outDir = resolve(here, '..', 'public');

const PAGES = [
  { src: '三亚亲子行程_2026-12-26至31.html', out: 'index.html', mustInclude: 'class="quick"' },
  { src: '三亚实时天气潮汐.html', out: 'weather.html', mustInclude: 'id="grid"' },
  { src: '三亚照片直播.html', out: 'album.html', mustInclude: 'id="list"' },
];

mkdirSync(outDir, { recursive: true });

for (const p of PAGES) {
  const html = readFileSync(resolve(root, p.src), 'utf8');
  if (!html.includes(p.mustInclude)) {
    throw new Error(`${p.src} 里没找到预期标记 ${p.mustInclude}，请确认改的是根目录那份文件`);
  }
  const target = resolve(outDir, p.out);
  writeFileSync(target, html, 'utf8');
  console.log(`${p.src} → public/${p.out}  (${(Buffer.byteLength(html, 'utf8') / 1024).toFixed(1)} KB)`);
}
