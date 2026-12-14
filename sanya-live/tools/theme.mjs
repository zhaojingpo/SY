// 三亚亲子主题美化：把「海岛 + 儿童」风格注入三个页面。
// 做法是追加一段覆盖式样式（不改动原有功能与选择器），并在 header 内插入装饰元素。
// 可重复执行：已存在 #sanya-theme / .hdeco 时会先移除旧版再注入。
// 用法：node tools/theme.mjs

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(here, '..', '..');

const CSS = `
<style id="sanya-theme">
  /* —— 三亚海岛配色：碧海 / 沙滩 / 珊瑚 / 椰绿 / 阳光黄 —— */
  :root{
    --ink:#12414d;--ink-soft:#4f7480;
    --sea:#0fa3b8;--sea-deep:#0a7488;
    --aqua:#3fd0d8;--sky:#e9f9fc;
    --sand:#fff4dc;--sand-deep:#f6d79a;
    --coral:#ff6f59;--sun:#ffc940;--palm:#2fae7b;--pink:#ff9cc0;--lilac:#b79cf0;
    --bg:#f4fbfc;--card:#ffffff;--line:#d7edf0;
    --shadow:0 10px 30px rgba(10,116,136,.13);
  }
  html{scroll-behavior:smooth}
  body{
    background:
      radial-gradient(circle at 8% 6%, rgba(255,201,64,.26) 0 110px, transparent 112px),
      radial-gradient(circle at 92% 12%, rgba(63,208,216,.22) 0 150px, transparent 152px),
      radial-gradient(circle at 86% 78%, rgba(255,156,192,.16) 0 170px, transparent 172px),
      radial-gradient(circle at 10% 82%, rgba(47,174,123,.14) 0 150px, transparent 152px),
      linear-gradient(180deg,#e9f9fc 0%,#f5fcfd 42%,#fff8e9 100%);
    background-attachment:fixed;
    color:var(--ink);
  }
  /* 细小的波点底纹，像沙滩上的小贝壳 */
  body::before{
    content:"";position:fixed;inset:0;pointer-events:none;z-index:0;
    background-image:radial-gradient(rgba(15,163,184,.10) 1.5px, transparent 1.7px);
    background-size:26px 26px;opacity:.55;
  }
  .wrap{position:relative;z-index:1}

  /* —— 顶部大标题区：碧海渐变 + 太阳 + 浪花 + 小螃蟹 —— */
  header{
    position:relative;overflow:hidden;
    background:linear-gradient(135deg,#0a8ea6 0%,#17b3c6 48%,#62dcc6 100%);
    border-radius:28px;padding:34px 36px 50px;
    box-shadow:0 14px 36px rgba(10,116,136,.24);
  }
  header::before{
    content:"";position:absolute;right:-70px;top:-70px;width:240px;height:240px;border-radius:50%;
    background:radial-gradient(circle at 35% 35%,#fff6c2 0%,#ffd45e 52%,rgba(255,196,46,0) 72%);
  }
  header::after{
    content:"";position:absolute;right:-60px;bottom:-90px;width:260px;height:260px;
    border-radius:50%;background:rgba(255,255,255,.10);
  }
  header h1,header .sub,header .eyebrow,header .pillrow,header .nav{position:relative;z-index:2}
  header h1{font-weight:800;letter-spacing:.5px;text-shadow:0 2px 10px rgba(6,70,84,.25)}
  header .pill,header .nav a{
    background:rgba(255,255,255,.22);border:1px solid rgba(255,255,255,.45);
    font-weight:700;border-radius:999px;
  }
  header .nav a:hover{background:rgba(255,255,255,.36)}
  .hwave{position:absolute;left:0;bottom:0;width:100%;height:30px;z-index:1;
    color:rgba(255,255,255,.30);display:block}
  .hbub{position:absolute;border-radius:50%;background:rgba(255,255,255,.24);z-index:1}
  .hcrab{position:absolute;right:30px;bottom:24px;width:78px;height:auto;z-index:2;
    filter:drop-shadow(0 4px 6px rgba(6,70,84,.25))}

  /* —— 卡片：更圆、更软，带一条糖果色顶边 —— */
  .c,.day,.box,.check,.panel,.planpanel,.tablewrap,.up,.empty,.switchbar,.quick a{
    border-radius:20px;border-color:var(--line);box-shadow:var(--shadow);
  }
  .c{position:relative;overflow:hidden;padding-top:19px}
  .c::before{
    content:"";position:absolute;left:0;right:0;top:0;height:6px;
    background:linear-gradient(90deg,var(--aqua),var(--sun),var(--coral));
  }
  .day{position:relative;overflow:hidden}
  .day::before{
    content:"";position:absolute;left:0;top:0;bottom:0;width:6px;
    background:linear-gradient(180deg,var(--aqua),var(--palm));
  }
  .day h3{padding-left:6px}

  /* —— 小标题：胶囊底色，像泳圈 —— */
  h2,.panel h2,.up h2{
    border-left:none;padding:8px 18px;border-radius:16px;font-weight:800;
    background:linear-gradient(90deg,#e2f7fa,#fff4dc);display:inline-block;
  }

  /* —— 按钮与方案切换：圆润、弹跳 —— */
  .btn,.tabs label{border-radius:999px;font-weight:700;border-width:2px;
    transition:transform .15s,box-shadow .15s,background .15s}
  .btn:hover,.tabs label:hover{transform:translateY(-2px)}
  .btn.primary{background:linear-gradient(135deg,#0fa3b8,#3fd0d8);border-color:transparent;
    box-shadow:0 6px 16px rgba(15,163,184,.35)}
  #p-main:checked ~ .wrap label[for=p-main],
  #p-a:checked ~ .wrap label[for=p-a],
  #p-b:checked ~ .wrap label[for=p-b],
  #p-c:checked ~ .wrap label[for=p-c]{
    background:linear-gradient(135deg,#0fa3b8,#3fd0d8);border-color:transparent;color:#fff;
    box-shadow:0 6px 16px rgba(15,163,184,.35);
  }
  .switchbar{border-width:2px}

  /* —— 表格 —— */
  thead th{background:linear-gradient(90deg,#e2f7fa,#f0fbfd);color:#0a7488}
  tbody tr:hover{background:#f6fdfe}

  /* —— 标签：糖果色 —— */
  .bd,.tag{border-radius:999px;padding:3px 11px}
  .bd.good{background:#dff7ea;color:#12855a}
  .bd.caution,.bd.est,.tag.est{background:#fff1cf;color:#9a6a10}
  .bd.bad,.tag.key{background:#ffe6e0;color:#c2401f}
  .bd.unknown{background:#eef4f6;color:#5d7078}
  .bd.src,.tag{background:#e2f7fa;color:#0a7488}

  /* —— 提示条 —— */
  .note{background:#fff7e3;border-color:var(--sand-deep);color:#7a5a1c;border-radius:16px}
  .warn,.err{background:#fff0ec;border-color:#ffc4b8;color:#a9371c;border-radius:16px}
  .ok{background:#dff7ea;border-color:#b9e6cd;color:#12855a;border-radius:16px}

  /* —— 主页两个入口：图标放进小圆盘，悬停时轻轻歪一下 —— */
  .quick a{border-width:2px;transition:transform .18s,box-shadow .18s,border-color .18s}
  .quick a:hover{transform:translateY(-3px) rotate(-.4deg);
    box-shadow:0 14px 30px rgba(10,116,136,.18);border-color:var(--aqua)}
  .quick .ico{
    width:48px;height:48px;border-radius:50%;flex:none;font-size:24px;
    display:flex;align-items:center;justify-content:center;
    background:linear-gradient(135deg,#fff4dc,#ffe2a8);
  }
  .quick a:nth-child(2) .ico{background:linear-gradient(135deg,#e2f7fa,#b9ecf2)}

  /* —— 清单前缀换成小贝壳 —— */
  .check div::before{content:"🐚 "}

  /* —— 照片墙：圆角更大，悬停时轻微歪头 —— */
  .ph{border-radius:18px;border-width:2px;transition:transform .18s,box-shadow .18s}
  .ph:hover{transform:translateY(-4px) rotate(.6deg);box-shadow:0 14px 28px rgba(10,116,136,.2)}
  .ph img{height:220px}

  footer{border-top:2px dotted var(--line);color:#6d8f99}

  @media(max-width:760px){
    header{padding:24px 20px 44px;border-radius:22px}
    .hcrab{width:56px;right:14px;bottom:18px}
  }
  @media print{
    body{background:#fff}
    body::before,.hwave,.hbub,.hcrab{display:none}
    header{background:#0a8ea6 !important;-webkit-print-color-adjust:exact;print-color-adjust:exact}
  }
</style>
`;

const DECO = `<div class="hdeco" aria-hidden="true">
  <span class="hbub" style="left:6%;top:22%;width:16px;height:16px"></span>
  <span class="hbub" style="left:11%;top:58%;width:9px;height:9px"></span>
  <span class="hbub" style="left:34%;top:14%;width:11px;height:11px"></span>
  <span class="hbub" style="left:62%;top:70%;width:13px;height:13px"></span>
  <svg class="hwave" viewBox="0 0 1200 60" preserveAspectRatio="none">
    <path fill="currentColor" d="M0,28 C150,58 300,0 450,28 C600,58 750,0 900,28 C1050,58 1150,18 1200,28 L1200,60 L0,60 Z"/>
  </svg>
  <svg class="hcrab" viewBox="0 0 100 84">
    <g fill="none" stroke="#ff6f59" stroke-width="6" stroke-linecap="round">
      <path d="M16 58 q-10 6 -4 14"/><path d="M24 64 q-9 8 -2 16"/><path d="M84 58 q10 6 4 14"/><path d="M76 64 q9 8 2 16"/>
    </g>
    <g fill="#ff6f59">
      <ellipse cx="50" cy="48" rx="30" ry="22"/>
      <circle cx="22" cy="24" r="11"/><circle cx="78" cy="24" r="11"/>
      <path d="M13 18 l9 -10 l9 10 z"/><path d="M69 18 l9 -10 l9 10 z"/>
    </g>
    <circle cx="40" cy="42" r="6" fill="#fff"/><circle cx="60" cy="42" r="6" fill="#fff"/>
    <circle cx="41" cy="43" r="2.8" fill="#12414d"/><circle cx="61" cy="43" r="2.8" fill="#12414d"/>
    <path d="M41 57 q9 7 18 0" stroke="#fff" stroke-width="3.2" fill="none" stroke-linecap="round"/>
    <circle cx="30" cy="53" r="3.5" fill="#ff9cc0"/><circle cx="70" cy="53" r="3.5" fill="#ff9cc0"/>
  </svg>
</div>
`;

const FILES = ['三亚亲子行程_2026-12-26至31.html', '三亚实时天气潮汐.html', '三亚照片直播.html'];

for (const name of FILES) {
  const file = resolve(ROOT, name);
  let html = readFileSync(file, 'utf8');

  // 移除旧版，保证可重复执行
  html = html.replace(/<style id="sanya-theme">[\s\S]*?<\/style>\s*/g, '');
  html = html.replace(/<div class="hdeco"[\s\S]*?<\/svg>\s*<\/div>\s*/g, '');

  if (!html.includes('</head>')) {
    console.error(`✗ ${name} 找不到 </head>`);
    continue;
  }
  html = html.replace('</head>', `${CSS}</head>`);

  const headerClose = html.indexOf('</header>');
  if (headerClose < 0) {
    console.error(`✗ ${name} 找不到 </header>`);
    continue;
  }
  html = html.slice(0, headerClose) + DECO + html.slice(headerClose);

  writeFileSync(file, html, 'utf8');
  console.log(`✓ ${name}`);
}
