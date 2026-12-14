// 解析 eisk.cn 潮历页（三亚港 1001），一次请求拿到未来 15 天潮汐 + 天气简报。
// 潮汐数据来源：国家海洋信息中心。

const DATE_SPLIT = /<a href="\/Tides\/\d+\.html\?date=/;

function first(re, s) {
  const m = s.match(re);
  return m ? m[1].trim() : null;
}

function num(v) {
  if (v == null) return null;
  const n = parseFloat(String(v).replace(/[^\d.-]/g, ''));
  return Number.isFinite(n) ? n : null;
}

export function parseCalendar(html) {
  const days = [];
  const parts = html.split(DATE_SPLIT).slice(1);

  for (const part of parts) {
    const date = (part.match(/^(\d{4}-\d{2}-\d{2})/) || [])[1];
    if (!date) continue;

    const tides = [];
    // 源站偶尔会把类型标签渲染成 "???"（实测 12/27 的 08:50 就是），所以不能只认「满潮/干潮」。
    // 先原样收下时间与潮高，类型留空，稍后按极值严格交替的规律统一推断。
    const tideRe = /(\d{2}:\d{2})\s*<span[^>]*>([^<]*)<\/span>\s*([\d.]+)\s*米/g;
    let m;
    while ((m = tideRe.exec(part)) !== null) {
      const label = m[2].trim();
      const kind = label === '满潮' ? 'high' : label === '干潮' ? 'low' : null;
      tides.push({ time: m[1], kind, height: num(m[3]) });
    }

    const ganhai = part.match(/赶海时间：\s*(\d{2}:\d{2})\s*-\s*(\d{2}:\d{2})\s*\(\s*([\d.]+)\s*分/);

    days.push({
      date,
      lunar: first(/<div class="temperature">([^<]*)<\/div>/, part),
      tideType: first(/<div class="humidity">([^<]*)<\/div>/, part),
      tideStatus: first(/<div class="temperature" style="color: #ff91a0 ">([^<]*)<\/div>/, part),
      tides,
      ganhai: ganhai
        ? { start: ganhai[1], end: ganhai[2], score: num(ganhai[3]) }
        : null,
      // 以下为该站自带的气象简报，仅在 Open-Meteo 无数据时兜底
      brief: {
        sky: first(/<div class="skycon">([^<]*)<\/div>/, part),
        airTemp: num(first(/气温\s*([-\d.]+)\s*°C/, part)),
        waterTemp: num(first(/水温\s*([-\d.]+)\s*°C/, part)),
        pressure: num(first(/气压\s*([-\d.]+)\s*hpa/i, part)),
        waveClass: first(/<div class="wave2">([^<]*)<\/div>/, part),
        waveHeight: num(first(/<div class="wave1">([\d.]+)\s*米/, part)),
        waveMax: num(first(/<div class="wave3">Max\s*([\d.]+)\s*米/, part)),
        windLevel: num(first(/<div class="wind2">(\d+)\s*级/, part)),
        windSpeed: num(first(/<div class="wind1">([\d.]+)\s*km\/h/, part)),
        windDir: first(/<div class="wind3">([^<]*)<\/div>/, part),
      },
    });
  }

  inferMissingKinds(days);
  return days;
}

// 源站偶尔丢失「满潮/干潮」标签（渲染成 "???"），但时间和潮高是好的。
// 潮汐极值在时间上严格高低交替，所以用前后最近的已知极值反推缺失的类型。
// 时间与潮高始终是源站原值，这里只补类型，并给该极值打上 inferred 标记。
function inferMissingKinds(days) {
  const flat = [];
  days.forEach((d, di) => {
    d.tides.forEach((t, ti) => {
      flat.push({ di, ti, stamp: `${d.date} ${t.time}`, kind: t.kind, height: t.height });
    });
  });
  flat.sort((a, b) => (a.stamp < b.stamp ? -1 : a.stamp > b.stamp ? 1 : 0));

  const opposite = (k) => (k === 'high' ? 'low' : 'high');

  for (let i = 0; i < flat.length; i++) {
    const cur = flat[i];
    if (cur.kind) continue;

    let p = i - 1;
    while (p >= 0 && !flat[p].kind) p--;
    let n = i + 1;
    while (n < flat.length && !flat[n].kind) n++;

    const prevKind = p >= 0 ? flat[p].kind : null;
    const nextKind = n < flat.length ? flat[n].kind : null;

    // 从前后两个方向各推一次，两边一致才采信
    const fromPrev = prevKind ? (i - p) % 2 === 0 ? prevKind : opposite(prevKind) : null;
    const fromNext = nextKind ? (n - i) % 2 === 0 ? nextKind : opposite(nextKind) : null;

    let kind = null;
    if (fromPrev && fromNext) {
      if (fromPrev === fromNext) kind = fromPrev;
    } else {
      kind = fromPrev || fromNext;
    }

    // 方向推不出、或前后矛盾（说明源站中间漏了极值）时，退回用潮高相对邻居判断
    if (!kind) {
      const neigh = [p >= 0 ? flat[p] : null, n < flat.length ? flat[n] : null].filter(Boolean);
      if (neigh.length) {
        const ref = neigh.reduce((a, b) => a + b.height, 0) / neigh.length;
        if (Number.isFinite(cur.height) && Number.isFinite(ref)) {
          kind = cur.height < ref ? 'low' : 'high';
        }
      }
    }

    if (!kind) continue;

    const target = days[cur.di].tides[cur.ti];
    target.kind = kind;
    target.inferred = true;
    days[cur.di].hasInferredKind = true;
  }
}
