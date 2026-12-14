// 谐波潮汐拟合：用 eisk 潮历页 12/14–12/28 的满潮/干潮极值做线性最小二乘，
// 外推 12/29–12/31（并补齐源站缺失的 12/27）。
//
// 模型 h(t) = Z0 + Σ [a_i·cos(ω_i·t) + b_i·sin(ω_i·t)]，对参数线性。
// 每个观测极值提供两条方程：h(t_e) = h_obs 与 h'(t_e) = 0。
// 后者才是把「极值时刻」钉住的约束：潮汐在极值附近很平缓，
// 只拟合潮高会让干潮时间漂移近 1 小时，所以要扫描导数权重 LAMBDA 取最优。
//
// 产物：src/tide-fallback.js

import { readFileSync, writeFileSync } from 'node:fs';
import { parseCalendar } from '../src/tide.js';

const EPOCH = Date.parse('2026-12-14T00:00:00+08:00');
const hours = (date, hhmm) => (Date.parse(`${date}T${hhmm}:00+08:00`) - EPOCH) / 3600000;

// 分潮角速度（度/小时）
// 不含 P1：与 K1 角速度仅差 0.08°/h，15 天数据无法分离，会导致正规方程奇异。
const CONSTITUENTS = [
  { name: 'M2', speed: 28.9841042 },
  { name: 'S2', speed: 30.0 },
  { name: 'N2', speed: 28.4397295 },
  { name: 'K1', speed: 15.0410686 },
  { name: 'O1', speed: 13.9430356 },
];

const RIDGE = 1e-6; // 岭正则，抑制近共线分潮
const SUSPECT = new Set(['23:59', '01:00']); // 源站在日界处被截断/取整的疑似值

const html = readFileSync(new URL('./cal.html', import.meta.url), 'utf8');
const days = parseCalendar(html);

const obs = [];
for (const d of days) {
  for (const t of d.tides) {
    if (SUSPECT.has(t.time)) continue;
    obs.push({ date: d.date, time: t.time, kind: t.kind, height: t.height, th: hours(d.date, t.time) });
  }
}
console.log(`观测极值 ${obs.length} 个（已剔除日界疑似值 ${SUSPECT.size} 类）`);

const N = 1 + CONSTITUENTS.length * 2;

function buildRows(lambda) {
  const rows = [];
  const rhs = [];
  const s = Math.sqrt(lambda);
  for (const o of obs) {
    const row = [1];
    const drow = [0];
    for (const c of CONSTITUENTS) {
      const w = (c.speed * Math.PI) / 180;
      row.push(Math.cos(w * o.th), Math.sin(w * o.th));
      drow.push(-w * Math.sin(w * o.th), w * Math.cos(w * o.th));
    }
    rows.push(row);
    rhs.push(o.height);
    rows.push(drow.map((v) => v * s));
    rhs.push(0);
  }
  return { rows, rhs };
}

// 高斯-约旦消元（列主元）
function solve(A, b) {
  const n = b.length;
  const M = A.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    if (Math.abs(M[p][c]) < 1e-12) throw new Error(`矩阵在第 ${c} 列奇异，无法求解`);
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = M[r][c] / M[c][c];
      for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  return M.map((r, i) => r[n] / r[i]);
}

function fit(lambda) {
  const { rows, rhs } = buildRows(lambda);
  const badRow = rows.findIndex((r) => r.some((v) => !Number.isFinite(v)));
  if (badRow >= 0) throw new Error(`第 ${badRow} 行含非有限值`);
  const badRhs = rhs.findIndex((v) => !Number.isFinite(v));
  if (badRhs >= 0) throw new Error(`第 ${badRhs} 个右端项非有限`);

  const AtA = Array.from({ length: N }, () => new Array(N).fill(0));
  const Atb = new Array(N).fill(0);
  for (let r = 0; r < rows.length; r++) {
    for (let i = 0; i < N; i++) {
      Atb[i] += rows[r][i] * rhs[r];
      for (let j = 0; j < N; j++) AtA[i][j] += rows[r][i] * rows[r][j];
    }
  }
  for (let i = 0; i < N; i++) AtA[i][i] += RIDGE;

  const sol = solve(AtA, Atb);
  const hAt = (th) => {
    let v = sol[0];
    CONSTITUENTS.forEach((c, i) => {
      const w = (c.speed * Math.PI) / 180;
      v += sol[1 + i * 2] * Math.cos(w * th) + sol[2 + i * 2] * Math.sin(w * th);
    });
    return v;
  };
  return { sol, hAt };
}

// 整个观测窗口的极值（1 分钟步长）
function allExtremes(hAt, fromH, toH) {
  const out = [];
  const step = 1 / 60;
  let prev = hAt(fromH);
  let cur = hAt(fromH + step);
  for (let t = fromH + 2 * step; t <= toH; t += step) {
    const next = hAt(t);
    if (cur < prev && cur < next) out.push({ kind: 'low', th: t - step, height: cur });
    if (cur > prev && cur > next) out.push({ kind: 'high', th: t - step, height: cur });
    prev = cur;
    cur = next;
  }
  return out;
}

function evaluate(hAt) {
  const ex = allExtremes(hAt, -12, 16 * 24);
  let hSq = 0;
  let hMax = 0;
  const tErr = [];
  for (const o of obs) {
    const e = hAt(o.th) - o.height;
    hSq += e * e;
    hMax = Math.max(hMax, Math.abs(e));
    let best = null;
    for (const x of ex) {
      if (x.kind !== o.kind) continue;
      const d = Math.abs(x.th - o.th);
      if (!best || d < best) best = d;
    }
    if (best != null) tErr.push(best * 60);
  }
  tErr.sort((a, b) => a - b);
  return {
    hRms: Math.sqrt(hSq / obs.length),
    hMax,
    tMean: tErr.reduce((a, b) => a + b, 0) / tErr.length,
    tMax: tErr[tErr.length - 1],
    tP90: tErr[Math.floor(tErr.length * 0.9)],
  };
}

console.log('\n=== 导数权重扫描 ===');
console.log('lambda   潮高RMS   潮高max   时刻均差   时刻P90   时刻max  (分钟)');
const candidates = [0.06, 0.3, 1, 3, 10, 30, 100, 300];
let best = null;
for (const lam of candidates) {
  const { hAt } = fit(lam);
  const m = evaluate(hAt);
  console.log(
    `${String(lam).padStart(6)}   ${m.hRms.toFixed(3)}     ${m.hMax.toFixed(3)}     ` +
      `${m.tMean.toFixed(1).padStart(6)}   ${m.tP90.toFixed(1).padStart(6)}   ${m.tMax.toFixed(1).padStart(6)}`
  );
  const score = m.tMean + m.hRms * 60; // 1 分钟时刻误差 ≈ 0.0167 小时；按 60 倍折算与潮高同权
  if (!best || score < best.score) best = { lam, score, m };
}
console.log(`\n选定 lambda = ${best.lam}（时刻均差 ${best.m.tMean.toFixed(1)} 分钟，潮高 RMS ${best.m.hRms.toFixed(3)} m）`);

const { sol, hAt } = fit(best.lam);

console.log('\n=== 分潮振幅 ===');
console.log(`Z0 = ${sol[0].toFixed(3)} m`);
CONSTITUENTS.forEach((c, i) => {
  const a = sol[1 + i * 2];
  const b = sol[2 + i * 2];
  console.log(
    `${c.name} 振幅 ${Math.hypot(a, b).toFixed(3)} m  相位 ${(((Math.atan2(b, a) * 180) / Math.PI + 360) % 360).toFixed(1)}°`
  );
});

function extremesFor(date) {
  const start = hours(date, '00:00');
  return allExtremes(hAt, start, start + 24).map((e) => {
    const min = Math.round((e.th - start) * 60); // e.th 是相对 EPOCH 的小时数，换算成当天分钟
    const hh = String(Math.floor(min / 60)).padStart(2, '0');
    const mm = String(min % 60).padStart(2, '0');
    return { time: `${hh}:${mm}`, kind: e.kind, height: Math.round(e.height * 10) / 10 };
  });
}

const TARGET = ['2026-12-26', '2026-12-27', '2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31'];
const table = {};
console.log('\n=== 12/26–12/31 推算极值 ===');
for (const d of TARGET) {
  const ex = extremesFor(d);
  table[d] = ex;
  console.log(`${d}  ` + ex.map((e) => `${e.time}${e.kind === 'high' ? '满' : '干'}${e.height.toFixed(1)}m`).join('  '));
}

console.log('\n=== 推算 vs 源站（重叠日）===');
for (const d of days) {
  if (!TARGET.includes(d.date)) continue;
  for (const kind of ['low', 'high']) {
    const src = d.tides.filter((t) => t.kind === kind);
    const fitEx = table[d.date].filter((t) => t.kind === kind);
    if (!src.length && !fitEx.length) continue;
    const s = src.length ? src.map((t) => `${t.time} ${t.height}m`).join(' / ') : '(缺失)';
    const f = fitEx.length ? fitEx.map((t) => `${t.time} ${t.height.toFixed(1)}m`).join(' / ') : '-';
    console.log(`${d.date} ${kind === 'low' ? '干潮' : '满潮'}  源站 ${s}   推算 ${f}`);
  }
}

const body =
  '// 由 tools/fit-tide.mjs 生成：谐波拟合外推的潮汐兜底表。\n' +
  '// 源站（eisk 潮历，国家海洋信息中心数据）仅提供未来 14 天，窗口外的日期用此表并标注「推算」。\n' +
  `// 拟合区间 2026-12-14 ~ 2026-12-28，导数权重 lambda=${best.lam}，` +
  `潮高 RMS ${best.m.hRms.toFixed(3)} m，极值时刻均差 ${best.m.tMean.toFixed(1)} 分钟。\n` +
  'export const TIDE_FALLBACK = ' +
  JSON.stringify(table, null, 2) +
  ';\n';

writeFileSync(new URL('../src/tide-fallback.js', import.meta.url), body, 'utf8');
console.log('\n已写入 src/tide-fallback.js');
