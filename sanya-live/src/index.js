// 三亚行程实时天气 / 潮汐 / 风浪聚合接口。
// GET /api/conditions            默认 2026-12-26 ~ 2026-12-31
// GET /api/conditions?start=&end=  自定义日期范围
// GET /api/conditions?refresh=1    跳过缓存重新取数

import { parseCalendar } from './tide.js';
import { TIDE_FALLBACK } from './tide-fallback.js';
import { beaufort, dirText, wmo, chuhaiAdvice, ganhaiAdvice } from './advice.js';
import { createZipStream, crc32 as crc32Of, dosTime, dosDate } from './zip.js';

const LAT = 18.2528; // 三亚港
const LON = 109.512;
const TZ = 'Asia/Shanghai';
const DEFAULT_START = '2026-12-26';
const DEFAULT_END = '2026-12-31';
const CACHE_TTL = 1800; // 30 分钟
const UA = 'Mozilla/5.0 (compatible; sanya-live/1.0)';

const WEEKDAY = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, X-Album-Passcode',
  // 自定义响应头必须显式暴露，跨域时前端才读得到（进度条依赖 X-Export-Size）
  'Access-Control-Expose-Headers': 'Content-Length, X-Export-Size, X-Photo-Count, Content-Disposition',
};

// —— 照片直播 ——
const PHOTO_PREFIX = 'photos/';
const MAX_UPLOAD = 10 * 1024 * 1024; // 单张 10MB
const ALLOWED_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/avif',
  'image/heic',
  'image/heif',
]);
const EXT_BY_TYPE = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/avif': 'avif',
  'image/heic': 'heic',
  'image/heif': 'heif',
};

// 定长时间比较，避免口令被逐字节试探
function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const x = new TextEncoder().encode(a);
  const y = new TextEncoder().encode(b);
  if (x.length !== y.length) return false;
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

function authed(request, env) {
  if (!env.ALBUM_PASSCODE) return false; // 未配置口令时一律拒绝，避免变成公开上传
  return safeEqual(request.headers.get('X-Album-Passcode') || '', env.ALBUM_PASSCODE);
}

// 只允许「时间戳-序号-随机串.扩展名」这种形态，杜绝用 ../ 越界读到别的对象
function validPhotoName(name) {
  return /^[\w-]+\.[a-z0-9]{2,5}$/i.test(name);
}

function randomSuffix() {
  const b = new Uint8Array(4);
  crypto.getRandomValues(b);
  return Array.from(b, (v) => v.toString(16).padStart(2, '0')).join('');
}

async function listPhotos(env) {
  if (!env.PHOTOS) return [];
  const out = [];
  let cursor;
  do {
    const res = await env.PHOTOS.list({
      prefix: PHOTO_PREFIX,
      limit: 1000,
      cursor,
      include: ['customMetadata'],
    });
    for (const o of res.objects) {
      const name = o.key.slice(PHOTO_PREFIX.length);
      out.push({
        name,
        url: '/photo/' + encodeURIComponent(name),
        uploadedAt: o.uploaded.toISOString(),
        size: o.size,
        caption: o.customMetadata?.caption || '',
        uploader: o.customMetadata?.uploader || '',
        original: o.customMetadata?.original || '',
        // 上传端算好存入；导出打包时直接取用，省下实时算 CRC 的 CPU
        crc32: o.customMetadata?.crc32 ? Number(o.customMetadata.crc32) : null,
      });
    }
    cursor = res.truncated ? res.cursor : undefined;
  } while (cursor);

  // key 里带毫秒时间戳，字典序即时间序；最新的在前
  out.sort((a, b) => (a.name < b.name ? 1 : a.name > b.name ? -1 : 0));
  return out;
}

async function handlePhotoList(env) {
  try {
    return json({ photos: await listPhotos(env) });
  } catch (e) {
    return json({ error: '读取照片列表失败', detail: String(e?.message || e) }, 500);
  }
}

async function handlePhotoUpload(request, env) {
  if (!env.PHOTOS) return json({ error: '未配置存储桶' }, 500);
  if (!authed(request, env)) return json({ error: '口令不正确' }, 401);

  let form;
  try {
    form = await request.formData();
  } catch {
    return json({ error: '请求不是有效的表单' }, 400);
  }

  const caption = String(form.get('caption') || '').trim().slice(0, 200);
  const uploader = String(form.get('uploader') || '').trim().slice(0, 40);
  const files = form.getAll('file').filter((f) => f && typeof f === 'object' && typeof f.arrayBuffer === 'function');
  // 与 file 同序的 CRC32（十进制字符串）。缺失或非法就留空，导出时再补算。
  // 注意：不能用 Number() 直接判空——Number('') 是 0，而 0 是空文件的合法 CRC，
  // 会把「未提供」误当成「CRC 为 0」。这里先要求是非空纯数字串再转换。
  const crcs = form.getAll('crc32').map((v) => {
    const s = String(v ?? '').trim();
    if (!/^\d{1,10}$/.test(s)) return null;
    const n = Number(s);
    return Number.isSafeInteger(n) && n >= 0 && n <= 0xffffffff ? n : null;
  });

  if (!files.length) return json({ error: '没有收到照片' }, 400);

  const saved = [];
  const skipped = [];
  const base = Date.now();

  for (let i = 0; i < files.length; i++) {
    const f = files[i];
    const label = f.name || `第 ${i + 1} 张`;
    if (!ALLOWED_TYPES.has(f.type)) {
      skipped.push({ name: label, reason: `不支持的格式（${f.type || '未知'}）` });
      continue;
    }
    if (f.size > MAX_UPLOAD) {
      skipped.push({ name: label, reason: `超过 10MB（${(f.size / 1048576).toFixed(1)}MB）` });
      continue;
    }
    const ext = EXT_BY_TYPE[f.type] || 'jpg';
    const key = `${PHOTO_PREFIX}${base}-${String(i).padStart(3, '0')}-${randomSuffix()}.${ext}`;
    try {
      const meta = { caption, uploader, original: label.slice(0, 120) };
      if (crcs[i] != null) meta.crc32 = String(crcs[i]);
      await env.PHOTOS.put(key, await f.arrayBuffer(), {
        httpMetadata: { contentType: f.type },
        customMetadata: meta,
      });
      saved.push(key.slice(PHOTO_PREFIX.length));
    } catch (e) {
      skipped.push({ name: label, reason: '写入失败：' + String(e?.message || e) });
    }
  }

  return json({ ok: true, saved: saved.length, skipped }, saved.length ? 201 : 200);
}

async function handlePhotoDelete(request, env, name) {
  if (!env.PHOTOS) return json({ error: '未配置存储桶' }, 500);
  if (!authed(request, env)) return json({ error: '口令不正确' }, 401);
  if (!validPhotoName(name)) return json({ error: '照片名不合法' }, 400);
  await env.PHOTOS.delete(PHOTO_PREFIX + name);
  return json({ ok: true });
}

async function handlePhotoServe(env, name) {
  if (!env.PHOTOS) return new Response('Not Found', { status: 404 });
  if (!validPhotoName(name)) return new Response('Not Found', { status: 404 });
  const obj = await env.PHOTOS.get(PHOTO_PREFIX + name);
  if (!obj) return new Response('Not Found', { status: 404 });

  const headers = new Headers();
  obj.writeHttpMetadata(headers);
  headers.set('Cache-Control', 'public, max-age=31536000, immutable');
  headers.set('ETag', obj.httpEtag);
  return new Response(obj.body, { headers });
}

// —— 批量导出 ——

const EXPORT_MAX = 2000; // 单次导出的照片数上限，防止一次拉爆内存与子请求配额

// 压缩包内的文件名：去掉路径分隔符与控制字符，避免解压时写到目录外
function safeEntryName(raw) {
  const cleaned = String(raw || '')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/[\\/]+/g, '_')
    .replace(/^\.+/, '')
    .trim();
  return cleaned.slice(0, 120) || 'photo';
}

// R2 里的时间戳是 UTC，压缩包内按北京时间显示，和页面上一致
const dtf = new Intl.DateTimeFormat('en-CA', {
  timeZone: TZ,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
});

function shanghaiParts(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const p = {};
  for (const part of dtf.formatToParts(d)) {
    if (part.type !== 'literal') p[part.type] = part.value;
  }
  return {
    year: Number(p.year),
    month: Number(p.month),
    day: Number(p.day),
    hour: Number(p.hour) % 24,
    minute: Number(p.minute),
    second: Number(p.second),
    stamp: `${p.year}${p.month}${p.day}_${p.hour}${p.minute}${p.second}`,
  };
}

async function handleExport(request, env, url) {
  if (!env.PHOTOS) return json({ error: '未配置存储桶' }, 500);

  const photos = await listPhotos(env);
  if (!photos.length) return json({ error: '还没有照片可以导出' }, 404);
  if (photos.length > EXPORT_MAX) {
    return json({ error: `照片太多（${photos.length} 张），单次最多导出 ${EXPORT_MAX} 张` }, 400);
  }

  // 导出按时间正序，和「翻相册」的顺序一致
  photos.reverse();

  const used = new Set();
  const entries = photos.map((p, i) => {
    const t = shanghaiParts(p.uploadedAt) || {
      year: 2026, month: 1, day: 1, hour: 0, minute: 0, second: 0, stamp: `00000000_000000`,
    };
    const base = safeEntryName(p.original || p.name);
    let name = `${t.stamp}_${base}`;
    let n = 2;
    while (used.has(name)) name = `${t.stamp}_${n}_${base}`;
    used.add(name);
    return {
      name,
      size: p.size,
      crc32: p.crc32,
      dosTime: dosTime(t),
      dosDate: dosDate(t),
      ref: p,
      index: i,
    };
  });

  // CRC32 的补算与校验。
  // 默认信任上传端存好的值——导出时实时算 CRC 会耗尽 Free 套餐的 CPU 额度。
  // ?verify=1 则忽略存量值、全部重算一遍并回写，用于修复错误元数据。
  // 两种情况都只读一遍算 CRC 就丢弃字节，随后由流式阶段重新读取，避免把照片堆在内存里。
  const verify = url.searchParams.get('verify') === '1';
  let recomputed = 0;
  for (const e of entries) {
    if (e.crc32 != null && !verify) continue;
    const obj = await env.PHOTOS.get(PHOTO_PREFIX + e.ref.name);
    if (!obj) continue; // 列表与读取之间被删了，后面 getObject 会报读取失败
    const bytes = new Uint8Array(await obj.arrayBuffer());
    e.crc32 = crc32Of(bytes);
    e.size = bytes.length;
    recomputed++;
    try {
      await env.PHOTOS.put(PHOTO_PREFIX + e.ref.name, bytes, {
        httpMetadata: { contentType: obj.httpMetadata?.contentType || 'image/jpeg' },
        customMetadata: {
          caption: e.ref.caption,
          uploader: e.ref.uploader,
          original: e.ref.original,
          crc32: String(e.crc32),
        },
      });
    } catch {
      /* 回写失败不影响本次导出 */
    }
  }

  const { stream, totalSize } = createZipStream(entries, async (e) => {
    const obj = await env.PHOTOS.get(PHOTO_PREFIX + e.ref.name);
    if (!obj) return null;
    return { body: obj.body };
  });

  const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  return new Response(stream, {
    headers: {
      'Content-Type': 'application/zip',
      // 流式响应下 Content-Length 常被中间层剥掉（改用 chunked 传输），
      // 所以额外给一个自定义头，前端进度条以它为准。
      'Content-Length': String(totalSize),
      'X-Export-Size': String(totalSize),
      'Content-Disposition': `attachment; filename="sanya-photos-${stamp}.zip"`,
      'Cache-Control': 'no-store',
      'X-Photo-Count': String(entries.length),
      'X-Recomputed': String(recomputed),
      ...CORS,
    },
  });
}

function dateRange(start, end) {
  const out = [];
  const d = new Date(`${start}T00:00:00Z`);
  const last = new Date(`${end}T00:00:00Z`);
  for (let guard = 0; d <= last && guard < 60; guard++) {
    out.push(d.toISOString().slice(0, 10));
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return out;
}

function isDate(s) {
  return /^\d{4}-\d{2}-\d{2}$/.test(s || '');
}

function num(v) {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

async function fetchJson(url, timeout = 9000) {
  const r = await fetch(url, { signal: AbortSignal.timeout(timeout), headers: { 'User-Agent': UA } });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}

async function fetchText(url, timeout = 12000) {
  const r = await fetch(url, { signal: AbortSignal.timeout(timeout), headers: { 'User-Agent': UA } });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.text();
}

// 把 Open-Meteo 的 daily 数组转成按日期取值的函数
function dailyAccessor(daily) {
  const times = daily?.time;
  if (!Array.isArray(times)) return () => null;
  const idx = new Map(times.map((t, i) => [t, i]));
  return (date, key) => {
    const i = idx.get(date);
    if (i == null) return null;
    return num(daily[key]?.[i]);
  };
}

async function buildConditions(start, end) {
  const dates = dateRange(start, end);

  const weatherUrl =
    `https://api.open-meteo.com/v1/forecast?latitude=${LAT}&longitude=${LON}` +
    `&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,precipitation_probability_max,` +
    `wind_speed_10m_max,wind_gusts_10m_max,wind_direction_10m_dominant` +
    `&timezone=${encodeURIComponent(TZ)}&forecast_days=16`;

  const marineUrl =
    `https://marine-api.open-meteo.com/v1/marine?latitude=${LAT}&longitude=${LON}` +
    `&daily=wave_height_max,wave_direction_dominant,wave_period_max,swell_wave_height_max,wind_wave_height_max` +
    `&timezone=${encodeURIComponent(TZ)}&forecast_days=16`;

  const eiskUrl = 'https://www.eisk.cn/Calendar/1001.html';

  const [weatherRes, marineRes, eiskRes] = await Promise.allSettled([
    fetchJson(weatherUrl),
    fetchJson(marineUrl),
    // 潮汐源是抓 HTML 页面，跨境访问偶尔很慢或抖动。
    // 给足 20 秒并重试一次，避免偶发失败把本该有官方数据的日期降级成推算值。
    fetchText(eiskUrl, 20000).catch(() => fetchText(eiskUrl, 20000)),
  ]);

  const errors = [];
  let wDaily = null;
  if (weatherRes.status === 'fulfilled') wDaily = weatherRes.value?.daily;
  else errors.push(`天气接口失败：${weatherRes.reason?.message || weatherRes.reason}`);

  let mDaily = null;
  if (marineRes.status === 'fulfilled') mDaily = marineRes.value?.daily;
  else errors.push(`海洋接口失败：${marineRes.reason?.message || marineRes.reason}`);

  let eiskDays = [];
  if (eiskRes.status === 'fulfilled') {
    try {
      eiskDays = parseCalendar(eiskRes.value);
    } catch (e) {
      errors.push(`潮汐页面解析失败：${e.message}`);
    }
  } else {
    errors.push(`潮汐源失败：${eiskRes.reason?.message || eiskRes.reason}`);
  }

  const W = dailyAccessor(wDaily);
  const M = dailyAccessor(mDaily);
  const eiskByDate = new Map(eiskDays.map((d) => [d.date, d]));

  const days = dates.map((date) => {
    const e = eiskByDate.get(date) || null;
    const brief = e?.brief || {};

    // —— 天气：Open-Meteo 优先，其次潮汐站自带简报 ——
    const omCode = W(date, 'weather_code');
    let weather;
    if (omCode != null) {
      const [text, icon] = wmo(omCode);
      weather = {
        text,
        icon,
        tempMax: W(date, 'temperature_2m_max'),
        tempMin: W(date, 'temperature_2m_min'),
        precipProb: W(date, 'precipitation_probability_max'),
        precipSum: W(date, 'precipitation_sum'),
        source: 'open-meteo',
      };
    } else if (brief.sky) {
      weather = {
        text: brief.sky,
        icon: null,
        tempMax: brief.airTemp,
        tempMin: null,
        precipProb: null,
        precipSum: null,
        source: 'eisk',
      };
    } else {
      weather = { text: null, icon: null, tempMax: null, tempMin: null, precipProb: null, precipSum: null, source: 'none' };
    }

    // —— 风：Open-Meteo 优先 ——
    const omWind = W(date, 'wind_speed_10m_max');
    let wind;
    if (omWind != null) {
      const dirDeg = W(date, 'wind_direction_10m_dominant');
      wind = {
        kmh: omWind,
        gustKmh: W(date, 'wind_gusts_10m_max'),
        level: beaufort(omWind),
        dirDeg,
        dirText: dirText(dirDeg),
        source: 'open-meteo',
      };
    } else if (brief.windLevel != null || brief.windSpeed != null) {
      wind = {
        kmh: brief.windSpeed,
        gustKmh: null,
        level: brief.windLevel,
        dirDeg: null,
        dirText: brief.windDir,
        source: 'eisk',
      };
    } else {
      wind = { kmh: null, gustKmh: null, level: null, dirDeg: null, dirText: null, source: 'none' };
    }

    // —— 浪：Open-Meteo 优先 ——
    const omWave = M(date, 'wave_height_max');
    let sea;
    if (omWave != null) {
      sea = {
        waveMax: omWave,
        waveDir: M(date, 'wave_direction_dominant'),
        wavePeriod: M(date, 'wave_period_max'),
        swellMax: M(date, 'swell_wave_height_max'),
        windWaveMax: M(date, 'wind_wave_height_max'),
        waveClass: null,
        source: 'open-meteo',
      };
    } else if (brief.waveHeight != null || brief.waveMax != null) {
      sea = {
        waveMax: brief.waveMax ?? brief.waveHeight,
        waveDir: null,
        wavePeriod: null,
        swellMax: null,
        windWaveMax: null,
        waveClass: brief.waveClass,
        source: 'eisk',
      };
    } else {
      sea = { waveMax: null, waveDir: null, wavePeriod: null, swellMax: null, windWaveMax: null, waveClass: null, source: 'none' };
    }

    // —— 潮汐：潮汐站实测优先，窗口外用谐波推算 ——
    const eTides = e?.tides?.length ? e.tides : null;
    const fbTides = TIDE_FALLBACK[date] || null;
    let tide;
    if (eTides) {
      tide = {
        tides: eTides,
        type: e.tideType || null,
        status: e.tideStatus || null,
        lunar: e.lunar || null,
        ganhaiScore: e.ganhai?.score ?? null,
        // 源站偶尔丢失「满潮/干潮」标签，时间与潮高仍是官方值，类型由交替规律补出
        kindInferred: !!e.hasInferredKind,
        source: 'official',
      };
    } else if (fbTides) {
      tide = { tides: fbTides, type: null, status: null, lunar: null, ganhaiScore: null, kindInferred: false, source: 'estimate' };
    } else {
      tide = { tides: [], type: null, status: null, lunar: null, ganhaiScore: null, kindInferred: false, source: 'none' };
    }

    const lows = tide.tides.filter((t) => t.kind === 'low');
    const highs = tide.tides.filter((t) => t.kind === 'high');
    const lowest = lows.length ? lows.reduce((a, b) => (b.height < a.height ? b : a)) : null;

    return {
      date,
      weekday: WEEKDAY[new Date(`${date}T00:00:00Z`).getUTCDay()],
      weather,
      wind,
      sea,
      tide: { ...tide, lows, highs, lowest },
      advice: {
        chuhai: chuhaiAdvice({ waveMax: sea.waveMax, windLevel: wind.level }),
        ganhai: ganhaiAdvice({ low: lowest, score: tide.ganhaiScore }),
      },
    };
  });

  const notes = [];
  const est = days.filter((d) => d.tide.source === 'estimate').map((d) => d.date);
  const none = days.filter((d) => d.tide.source === 'none').map((d) => d.date);
  const tideSourceOk = eiskRes.status === 'fulfilled' && eiskDays.length > 0;
  if (est.length) {
    notes.push(
      tideSourceOk
        ? `潮汐源只提供未来 14 天，${est.join('、')} 尚未发布官方潮汐，暂用谐波模型推算（与源站重叠日对比：干潮时刻差约 5 分钟、潮高一致）。官方数据一经发布会自动替换，出发前 3 天请复核。`
        : `潮汐源本次未能取得，${est.join('、')} 暂用谐波模型推算，页面数据可能偏旧，请稍后刷新。`
    );
  }
  if (none.length) notes.push(`${none.join('、')} 暂无潮汐数据。`);
  const kindInferred = days.filter((d) => d.tide.kindInferred).map((d) => d.date);
  if (kindInferred.length) {
    notes.push(`${kindInferred.join('、')} 源站缺少「满潮/干潮」标签，时刻与潮高为官方值，类型按相邻极值交替规律补出。`);
  }
  const noWave = days.filter((d) => d.sea.source === 'none').map((d) => d.date);
  if (noWave.length) {
    notes.push(`${noWave.join('、')} 浪高预报尚未发布（海洋模式预报期较短，目前只覆盖到约 9 天后），出海判断暂不可用。`);
  }
  const noWeather = days.filter((d) => d.weather.source === 'none').map((d) => d.date);
  if (noWeather.length) {
    notes.push(`${noWeather.join('、')} 天气预报尚未覆盖到（天气模式约提前 16 天），临近会逐步补齐。`);
  }
  if (errors.length) notes.push(...errors);

  return {
    location: { name: '三亚港', lat: LAT, lon: LON, timezone: TZ },
    range: { start, end },
    updatedAt: new Date().toISOString(),
    cacheTtlSeconds: CACHE_TTL,
    days,
    notes,
    sources: {
      weather: { name: 'Open-Meteo Forecast API', url: 'https://open-meteo.com/', horizon: '16 天' },
      sea: { name: 'Open-Meteo Marine API', url: 'https://open-meteo.com/en/docs/marine-weather-api', horizon: '约 9 天' },
      tide: {
        name: 'eisk.cn 三亚港潮历（潮汐数据来自国家海洋信息中心）',
        url: 'https://www.eisk.cn/Calendar/1001.html',
        horizon: '14 天',
        fallback: '谐波拟合推算（tools/fit-tide.mjs）',
      },
    },
  };
}

function json(body, status = 200, extra = {}) {
  return new Response(JSON.stringify(body, null, 2), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...CORS,
      ...extra,
    },
  });
}

// URL 里的照片名可能编码异常，解不开就当作非法
function safeDecode(s) {
  try {
    return decodeURIComponent(s);
  } catch {
    return null;
  }
}

// —— 自定义域名分发 ——
// 三个域名指向同一个 Worker：主域名给行程页，另外两个子域名各自只服务对应页面。
// 页面之间仍用相对链接（index.html / weather.html / album.html），
// 访问到「不属于当前域名」的页面时直接 302 到它自己的域名，避免出现串域名的怪链接。
const PAGE_HOSTS = {
  index: 'sy.19860213.xyz',
  weather: 'sy-weather.19860213.xyz',
  album: 'sy-album.19860213.xyz',
};
const HOST_HOME = {
  'sy.19860213.xyz': 'index',
  'sy-weather.19860213.xyz': 'weather',
  'sy-album.19860213.xyz': 'album',
};

// /index.html、/weather、/album/ 等写法都归一成页面名
function pageKey(pathname) {
  const m = pathname.match(/^\/(index|weather|album)(?:\.html)?\/?$/);
  return m ? m[1] : null;
}


export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS });
    }

    if (url.pathname === '/api/conditions') {
      const start = isDate(url.searchParams.get('start')) ? url.searchParams.get('start') : DEFAULT_START;
      const end = isDate(url.searchParams.get('end')) ? url.searchParams.get('end') : DEFAULT_END;
      if (start > end) return json({ error: 'start 不能晚于 end' }, 400);

      const cache = caches.default;
      const cacheKey = new Request(`${url.origin}/api/conditions?start=${start}&end=${end}`, { method: 'GET' });
      const force = url.searchParams.get('refresh') === '1';

      if (!force) {
        const hit = await cache.match(cacheKey);
        if (hit) {
          const body = await hit.text();
          return new Response(body, {
            status: 200,
            headers: { 'Content-Type': 'application/json; charset=utf-8', ...CORS, 'X-Cache': 'HIT' },
          });
        }
      }

      try {
        const data = await buildConditions(start, end);
        const resp = json(data, 200, {
          'Cache-Control': `public, max-age=${CACHE_TTL}`,
          'X-Cache': 'MISS',
        });
        ctx.waitUntil(cache.put(cacheKey, resp.clone()));
        return resp;
      } catch (e) {
        return json({ error: '聚合数据失败', detail: String(e?.message || e) }, 502);
      }
    }

    if (url.pathname === '/api/photos') {
      if (request.method === 'GET') return handlePhotoList(env);
      if (request.method === 'POST') return handlePhotoUpload(request, env);
      return json({ error: '不支持的请求方法' }, 405);
    }

    if (url.pathname === '/api/export' && request.method === 'GET') {
      try {
        return await handleExport(request, env, url);
      } catch (e) {
        return json({ error: '导出失败', detail: String(e?.message || e) }, 500);
      }
    }

    const delMatch = url.pathname.match(/^\/api\/photos\/(.+)$/);
    if (delMatch && request.method === 'DELETE') {
      const name = safeDecode(delMatch[1]);
      if (!name) return json({ error: '照片名不合法' }, 400);
      return handlePhotoDelete(request, env, name);
    }

    const photoMatch = url.pathname.match(/^\/photo\/(.+)$/);
    if (photoMatch && request.method === 'GET') {
      const name = safeDecode(photoMatch[1]);
      if (!name) return new Response('Not Found', { status: 404 });
      return handlePhotoServe(env, name);
    }

    // —— 自定义域名分发 ——
    // API 与图片直出在三个域名下都可用（页面用相对路径调用），
    // 页面本身则按域名各归各位：根路径给本域名的首页，其它页面的路径 302 到它自己的域名。
    const home = HOST_HOME[url.hostname];
    if (home && env.ASSETS) {
      const key = pageKey(url.pathname);
      if (key && key !== home) {
        return Response.redirect(`https://${PAGE_HOSTS[key]}/`, 302);
      }
      if (url.pathname === '/' && home !== 'index') {
        // 根路径改写成本域名的首页。index 除外：assets 会把 /index 规范化回 /，
        // 改写它会造成 307 自循环，直接原样交给 assets 即可。
        return env.ASSETS.fetch(new Request(new URL(`/${home}`, request.url), request));
      }
    }

    if (env.ASSETS) return env.ASSETS.fetch(request);
    return new Response('Not Found', { status: 404 });
  },
};
