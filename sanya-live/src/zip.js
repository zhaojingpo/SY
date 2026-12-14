// 流式 ZIP（STORE / 无压缩）。
//
// 照片本身已经是 JPEG、PNG 这类压缩格式，再做一次 deflate 几乎没有收益，
// 反而会白白吃掉 Workers 的 CPU 额度（Free 套餐每次请求只有约 10ms CPU）。
// 所以这里只负责「打包」，不做「压缩」：
//   - 每个文件写一个 local file header + 原始字节
//   - 全部写完后写 central directory 与 EOCD
//   - 全程用 ReadableStream 边读 R2 边吐字节，内存占用与照片数量无关
//
// CRC32 无法在打包时顺手算（header 在数据之前），因此约定由上传端预先算好、
// 存进 R2 对象的 customMetadata.crc32，打包时直接取用。
// 缺少该字段的历史对象会在导出前补算一次。

const textEncoder = new TextEncoder();

const U32_MAX = 0xffffffff;
const U16_MAX = 0xffff;

const SIG_LOCAL = 0x04034b50;
const SIG_CENTRAL = 0x02014b50;
const SIG_EOCD = 0x06054b50;
const SIG_Z64_EOCD = 0x06064b50;
const SIG_Z64_LOCATOR = 0x07064b50;

const FLAG_UTF8 = 0x0800; // 文件名按 UTF-8 解释，中文名才不会乱码
const METHOD_STORE = 0;
const VERSION_20 = 20;
const VERSION_45 = 45; // 需要 ZIP64 时的版本号

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[i] = c >>> 0;
  }
  return t;
})();

export function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

// DOS 时间格式：时(5) 分(6) 秒/2(5)
export function dosTime({ hour, minute, second }) {
  return ((hour & 31) << 11) | ((minute & 63) << 5) | ((second >> 1) & 31);
}

// DOS 日期格式：年-1980(7) 月(4) 日(5)
export function dosDate({ year, month, day }) {
  const y = Math.min(2107, Math.max(1980, year));
  return (((y - 1980) & 127) << 9) | ((month & 15) << 5) | (day & 31);
}

// ZIP64 扩展字段：只写入对应固定字段被置为 0xFFFFFFFF 的那些值
function zip64Extra(values) {
  const buf = new Uint8Array(4 + values.length * 8);
  const dv = new DataView(buf.buffer);
  dv.setUint16(0, 0x0001, true);
  dv.setUint16(2, values.length * 8, true);
  values.forEach((v, i) => dv.setBigUint64(4 + i * 8, BigInt(v), true));
  return buf;
}

function localHeader(nameBytes, entry, use64) {
  const extra = use64 ? zip64Extra([entry.size, entry.size]) : null;
  const len = 30 + nameBytes.length + (extra ? extra.length : 0);
  const buf = new Uint8Array(len);
  const dv = new DataView(buf.buffer);
  dv.setUint32(0, SIG_LOCAL, true);
  dv.setUint16(4, use64 ? VERSION_45 : VERSION_20, true);
  dv.setUint16(6, FLAG_UTF8, true);
  dv.setUint16(8, METHOD_STORE, true);
  dv.setUint16(10, entry.dosTime, true);
  dv.setUint16(12, entry.dosDate, true);
  dv.setUint32(14, entry.crc32 >>> 0, true);
  dv.setUint32(18, use64 ? U32_MAX : entry.size, true);
  dv.setUint32(22, use64 ? U32_MAX : entry.size, true);
  dv.setUint16(26, nameBytes.length, true);
  dv.setUint16(28, extra ? extra.length : 0, true);
  buf.set(nameBytes, 30);
  if (extra) buf.set(extra, 30 + nameBytes.length);
  return buf;
}

function centralHeader(nameBytes, entry, offset, zip64) {
  const sizeBig = entry.size > U32_MAX;
  const offBig = offset > U32_MAX;
  const use64 = zip64 && (sizeBig || offBig);

  const values = [];
  if (sizeBig) values.push(entry.size, entry.size);
  if (offBig) values.push(offset);
  const extra = use64 ? zip64Extra(values) : null;

  const len = 46 + nameBytes.length + (extra ? extra.length : 0);
  const buf = new Uint8Array(len);
  const dv = new DataView(buf.buffer);
  dv.setUint32(0, SIG_CENTRAL, true);
  dv.setUint16(4, use64 ? VERSION_45 : VERSION_20, true); // version made by
  dv.setUint16(6, use64 ? VERSION_45 : VERSION_20, true); // version needed
  dv.setUint16(8, FLAG_UTF8, true);
  dv.setUint16(10, METHOD_STORE, true);
  dv.setUint16(12, entry.dosTime, true);
  dv.setUint16(14, entry.dosDate, true);
  dv.setUint32(16, entry.crc32 >>> 0, true);
  dv.setUint32(20, sizeBig ? U32_MAX : entry.size, true);
  dv.setUint32(24, sizeBig ? U32_MAX : entry.size, true);
  dv.setUint16(28, nameBytes.length, true);
  dv.setUint16(30, extra ? extra.length : 0, true);
  dv.setUint16(32, 0, true); // 注释长度
  dv.setUint16(34, 0, true); // 起始磁盘号
  dv.setUint16(36, 0, true); // 内部属性
  dv.setUint32(38, 0, true); // 外部属性
  dv.setUint32(42, offBig ? U32_MAX : offset, true);
  buf.set(nameBytes, 46);
  if (extra) buf.set(extra, 46 + nameBytes.length);
  return buf;
}

function concat(parts) {
  let total = 0;
  for (const p of parts) total += p.length;
  const out = new Uint8Array(total);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

// 目录尾部：按需写 ZIP64 EOCD + 定位器，最后才是经典 EOCD
function endRecords(count, cdSize, cdOffset, zip64) {
  const parts = [];
  if (zip64) {
    const rec = new Uint8Array(56);
    const dv = new DataView(rec.buffer);
    dv.setUint32(0, SIG_Z64_EOCD, true);
    dv.setBigUint64(4, 44n, true); // 后续固定字段长度
    dv.setUint16(12, VERSION_45, true);
    dv.setUint16(14, VERSION_45, true);
    dv.setUint32(16, 0, true);
    dv.setUint32(20, 0, true);
    dv.setBigUint64(24, BigInt(count), true);
    dv.setBigUint64(32, BigInt(count), true);
    dv.setBigUint64(40, BigInt(cdSize), true);
    dv.setBigUint64(48, BigInt(cdOffset), true);
    parts.push(rec);

    const loc = new Uint8Array(20);
    const ldv = new DataView(loc.buffer);
    ldv.setUint32(0, SIG_Z64_LOCATOR, true);
    ldv.setUint32(4, 0, true);
    ldv.setBigUint64(8, BigInt(cdOffset + cdSize), true);
    ldv.setUint32(16, 1, true);
    parts.push(loc);
  }

  const eocd = new Uint8Array(22);
  const dv = new DataView(eocd.buffer);
  dv.setUint32(0, SIG_EOCD, true);
  dv.setUint16(4, 0, true);
  dv.setUint16(6, 0, true);
  dv.setUint16(8, Math.min(count, U16_MAX), true);
  dv.setUint16(10, Math.min(count, U16_MAX), true);
  dv.setUint32(12, Math.min(cdSize, U32_MAX), true);
  dv.setUint32(16, Math.min(cdOffset, U32_MAX), true);
  dv.setUint16(20, 0, true);
  parts.push(eocd);

  return concat(parts);
}

function layout(entries, zip64) {
  const items = [];
  let offset = 0;
  for (const entry of entries) {
    const nameBytes = textEncoder.encode(entry.name);
    const header = localHeader(nameBytes, entry, zip64 && entry.size > U32_MAX);
    items.push({ entry, nameBytes, header, offset });
    offset += header.length + entry.size;
  }
  const central = concat(items.map((it) => centralHeader(it.nameBytes, it.entry, it.offset, zip64)));
  const tail = endRecords(entries.length, central.length, offset, zip64);
  return { items, central, tail, totalSize: offset + central.length + tail.length };
}

// 先按非 ZIP64 排一遍，超过 4GB 或 65535 个文件就整体改用 ZIP64 重排。
// 因为所有大小在开始前就已知（来自 R2 list），可以一次定死，不需要流式回填。
function planZip(entries) {
  const plain = layout(entries, false);
  if (entries.length > U16_MAX || plain.totalSize > U32_MAX) return layout(entries, true);
  return plain;
}

/**
 * 生成 ZIP 字节流。
 * @param entries  [{ name, size, crc32, dosTime, dosDate, ref }]
 * @param getObject async (entry) => ({ bytes } | { body })；ref 由调用方自己解释
 * @returns {{ stream: ReadableStream, totalSize: number }}
 */
export function createZipStream(entries, getObject) {
  const plan = planZip(entries);

  // 预取包装：提前发出的读取即使失败也不产生 unhandled rejection，
  // 等轮到它时再把错误抛出来
  const settle = (p) =>
    Promise.resolve(p).then(
      (value) => ({ value }),
      (error) => ({ error })
    );

  async function* generate() {
    // 边吐当前照片边预取下一张的流，R2 读取延迟和传输重叠，
    // 导出总时长不再是每张延迟的简单相加。最多同时开两个对象流。
    let next = plan.items.length ? settle(getObject(plan.items[0].entry)) : null;
    for (let idx = 0; idx < plan.items.length; idx++) {
      const item = plan.items[idx];
      yield item.header;
      const settled = await next;
      next = idx + 1 < plan.items.length ? settle(getObject(plan.items[idx + 1].entry)) : null;
      if (settled.error) throw settled.error;
      const got = settled.value;
      if (!got) throw new Error(`读取失败：${item.entry.name}`);

      if (got.bytes) {
        if (got.bytes.length !== item.entry.size) throw new Error(`大小不一致：${item.entry.name}`);
        yield got.bytes;
        continue;
      }

      const reader = got.body.getReader();
      let seen = 0;
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          if (!value || !value.byteLength) continue;
          seen += value.byteLength;
          yield value;
        }
      } finally {
        reader.releaseLock();
      }
      // 大小对不上会让后续所有偏移错位，ZIP 直接损坏，宁可中断下载
      if (seen !== item.entry.size) throw new Error(`大小不一致：${item.entry.name}`);
    }
    yield plan.central;
    yield plan.tail;
  }

  const it = generate();
  const stream = new ReadableStream({
    async pull(controller) {
      try {
        const { value, done } = await it.next();
        if (done) controller.close();
        else controller.enqueue(value);
      } catch (e) {
        controller.error(e);
      }
    },
    async cancel() {
      try {
        await it.return();
      } catch {
        /* 取消时忽略 */
      }
    },
  });

  return { stream, totalSize: plan.totalSize };
}
