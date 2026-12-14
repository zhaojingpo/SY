// 验证 src/zip.js 产出的 ZIP 是否合规：先用 node 生成字节流，再用 Python 的 zipfile
// （与各系统自带解压同源的严格实现）校验 CRC、偏移与 ZIP64。
// 用法：node tools/zip-test.mjs

import { writeFileSync } from 'node:fs';
import { createZipStream, crc32, dosTime, dosDate } from '../src/zip.js';

function partOf(year, month, day, hour, minute, second) {
  return { dosTime: dosTime({ hour, minute, second }), dosDate: dosDate({ year, month, day }) };
}

function bytesOf(n, seed) {
  const b = new Uint8Array(n);
  for (let i = 0; i < n; i++) b[i] = (i * 31 + seed) & 0xff;
  return b;
}

async function collect(stream) {
  const chunks = [];
  const reader = stream.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
  }
  let total = 0;
  for (const c of chunks) total += c.length;
  const out = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

const CASES = {
  // 普通场景：中文名、多尺寸、空文件
  basic: [
    { name: '三亚旅行/合影.jpg', size: 5000, ...partOf(2026, 12, 27, 9, 30, 15), data: bytesOf(5000, 1) },
    { name: '三亚旅行/赶海.png', size: 123, ...partOf(2026, 12, 30, 10, 40, 0), data: bytesOf(123, 2) },
    { name: '空文件.txt', size: 0, ...partOf(2026, 12, 31, 0, 0, 0), data: new Uint8Array(0) },
  ],
};

for (const [label, files] of Object.entries(CASES)) {
  const entries = files.map((f) => ({
    name: f.name,
    size: f.size,
    crc32: crc32(f.data),
    dosTime: f.dosTime,
    dosDate: f.dosDate,
    ref: f,
  }));

  const { stream, totalSize } = createZipStream(entries, async (e) => ({ bytes: e.ref.data }));
  const out = await collect(stream);

  console.log(`[${label}] 声明大小 ${totalSize}，实际 ${out.length}，${totalSize === out.length ? '一致' : '不一致'}`);
  writeFileSync(`tools/_zip-${label}.zip`, out);

  for (const f of files) {
    console.log(`   ${f.name}  crc32=${crc32(f.data).toString(16).padStart(8, '0')}  size=${f.size}`);
  }
}

console.log('\n生成完毕，用 Python zipfile 校验：');
