// 适宜度判断：把潮汐、风、浪折算成「能不能出海钓鱼」「适不适合赶海」。

const DIRS = ['北', '东北', '东', '东南', '南', '西南', '西', '西北'];

// 蒲福风级（km/h 下限），0 级为 <1 km/h
const BEAUFORT = [1, 6, 12, 20, 29, 39, 50, 62, 75, 89, 103, 118];

export function beaufort(kmh) {
  if (kmh == null || !Number.isFinite(kmh)) return null;
  let n = 0;
  for (let i = 0; i < BEAUFORT.length; i++) if (kmh >= BEAUFORT[i]) n = i + 1;
  return n;
}

export function dirText(deg) {
  if (deg == null || !Number.isFinite(deg)) return null;
  return DIRS[Math.round(deg / 45) % 8] + '风';
}

const WMO = {
  0: ['晴', '☀️'],
  1: ['晴间多云', '🌤️'],
  2: ['多云', '⛅'],
  3: ['阴', '☁️'],
  45: ['雾', '🌫️'],
  48: ['雾凇', '🌫️'],
  51: ['小毛毛雨', '🌦️'],
  53: ['毛毛雨', '🌦️'],
  55: ['大毛毛雨', '🌧️'],
  56: ['冻毛毛雨', '🌧️'],
  57: ['强冻毛毛雨', '🌧️'],
  61: ['小雨', '🌦️'],
  63: ['中雨', '🌧️'],
  65: ['大雨', '🌧️'],
  66: ['冻雨', '🌧️'],
  67: ['强冻雨', '🌧️'],
  71: ['小雪', '🌨️'],
  73: ['中雪', '🌨️'],
  75: ['大雪', '❄️'],
  77: ['雪粒', '🌨️'],
  80: ['小阵雨', '🌦️'],
  81: ['阵雨', '🌧️'],
  82: ['强阵雨', '⛈️'],
  85: ['小阵雪', '🌨️'],
  86: ['强阵雪', '❄️'],
  95: ['雷阵雨', '⛈️'],
  96: ['雷阵雨伴冰雹', '⛈️'],
  99: ['强雷阵雨伴冰雹', '⛈️'],
};

export function wmo(code) {
  if (code == null) return null;
  return WMO[code] || ['未知', '🌡️'];
}

function toMinutes(hhmm) {
  const m = /^(\d{2}):(\d{2})$/.exec(hhmm || '');
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

function fmtMinutes(min) {
  const v = ((min % 1440) + 1440) % 1440;
  return `${String(Math.floor(v / 60)).padStart(2, '0')}:${String(v % 60).padStart(2, '0')}`;
}

// 出海钓鱼：看浪高和风力。2 岁半孩子不同行，但成人独自出海也要能随时可控。
// 浪高或风力任一缺失都不能判「适宜」——缺数据时给 0 会把没预报说成风平浪静。
export function chuhaiAdvice({ waveMax, windLevel }) {
  if (waveMax == null || windLevel == null) {
    const known = [];
    if (waveMax != null) known.push(`浪 ${waveMax.toFixed(1)} m`);
    if (windLevel != null) known.push(`${windLevel} 级风`);
    const knownText = known.length ? `目前只知${known.join('、')}，` : '';
    return {
      level: 'unknown',
      label: '数据不全',
      text: `${knownText}浪高或风力预报还没出，无法判断能否出海，出发前请再查一次。`,
    };
  }
  const w = waveMax;
  const b = windLevel;
  if (w <= 1.0 && b <= 4) {
    return { level: 'good', label: '适宜出海', text: `浪 ${w.toFixed(1)} m、${b} 级风，条件平稳，可以正常出海。` };
  }
  if (w <= 1.5 && b <= 5) {
    return {
      level: 'caution',
      label: '谨慎出海',
      text: `浪 ${w.toFixed(1)} m、${b} 级风，颠簸会明显，订船前跟船家确认是否照常开航。`,
    };
  }
  return {
    level: 'bad',
    label: '不建议出海',
    text: `浪 ${w.toFixed(1)} m、${b} 级风，浪大易晕船，建议改岸钓或换到室内项目。`,
  };
}

// 赶海：看干潮潮高（越低滩露越多）和干潮时刻是否落在白天。
// 带 2 岁半孩子，实际可用窗口取干潮前 2 小时，且不早于 07:00。
export function ganhaiAdvice({ low, score }) {
  if (!low) {
    return { level: 'unknown', label: '暂无数据', text: '当天潮汐数据还没出，出发前请再查一次。', window: null };
  }
  const t = toMinutes(low.time);
  const h = low.height;
  let level;
  let label;
  if (h <= 0.3) {
    level = 'good';
    label = '滩露大';
  } else if (h <= 0.6) {
    level = 'good';
    label = '滩露较好';
  } else if (h <= 1.0) {
    level = 'caution';
    label = '滩露一般';
  } else {
    level = 'bad';
    label = '滩露小';
  }

  const start = Math.max(t - 120, 7 * 60);
  const end = t;
  const daytime = t >= 7 * 60 && t <= 18 * 60;
  const window = daytime ? { start: fmtMinutes(start), end: fmtMinutes(end) } : null;

  const scoreText = score != null ? `源站赶海评分 ${score} 分。` : '';
  const windowText = window
    ? `建议 ${window.start}–${window.end} 去（干潮 ${low.time}，潮高 ${h.toFixed(1)} m）。`
    : `干潮在 ${low.time}，落在夜间或傍晚，带小娃不方便，改天更合适。`;

  return { level, label, text: `${scoreText}${windowText}`, window };
}
