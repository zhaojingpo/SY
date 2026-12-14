# 三亚亲子行程 · 2026.12.26 – 12.31

Steven + 太太 + 女儿（2 岁半）· 6 天 5 晚。三个静态页面 + 一个 Cloudflare Worker。

## 线上地址

| 页面 | 域名 |
|---|---|
| 行程主页 | https://sy.19860213.xyz |
| 实时天气 · 潮汐 · 风浪 | https://sy-weather.19860213.xyz |
| 照片直播 | https://sy-album.19860213.xyz |

旧的 `https://sanya-live.zhaojingpo-237.workers.dev` 仍可用。

## 行程版本

网页内含两套完整方案，纯 CSS 切换，互不影响：

- **v4 优化版（默认）**：12/28 三亚湾慢日（天涯小镇看日落），后两晚住西岛渔村民宿，12/30 + 12/31 两次赶海，13:45 离岛返程。
- **v3 原方案**：12/28 海棠湾水族馆 + 免税城，后两晚住亚龙湾，12/30 太阳湾赶海，14:45 出发返程。

页面顶部、右下角悬浮条、行程末尾各有一个版本切换入口。

## 目录结构

```
三亚亲子行程_2026-12-26至31.html / .md   行程主页（源码）
三亚实时天气潮汐.html                    天气潮汐风浪页（源码）
三亚照片直播.html                        照片直播页（源码）
三亚亲子目的地对比清单_待选择.html / .md  选点阶段的对比资料
三亚赶海与海钓方案_待确认.html / .md      赶海与海钓方案资料

sanya-live/
  src/index.js          Worker：聚合 /api/conditions、相册 API、按 Host 分发三个页面
  src/tide.js           解析 eisk 三亚港潮历（官方优先，异常类型标签推断）
  src/tide-fallback.js  谐波拟合兜底表（官方数据缺失时使用，页面标注"推算"）
  src/advice.js         天气、风、浪与赶海/出海适宜度判断
  src/zip.js            相册批量导出的流式 ZIP（store 模式 + CRC32 + ZIP64）
  tools/build.mjs       把根目录三份 HTML 构建到 public/
  tools/                潮汐拟合、快照、ZIP 测试等辅助脚本
  wrangler.toml         Worker / Assets / R2 / 自定义域名配置
```

## 数据来源

- **天气、风**：Open-Meteo
- **浪高**：Open-Meteo Marine API
- **潮汐**：eisk 三亚港潮历。逐日优先官方值，官方缺失才用谐波推算，页面明确标注"官方 / 推算"。
- 浪高或潮汐数据不全时，适宜度返回 `unknown`，不误判为"适宜出海"。

## 本地开发

```bash
cd sanya-live
npm install
cp .dev.vars.example .dev.vars   # 填入相册上传口令
npm run dev
```

## 部署

```bash
cd sanya-live
npm run build      # 根目录 HTML → public/
npm run deploy
```

相册上传口令用 secret 设置，不要写进仓库：

```bash
wrangler secret put ALBUM_PASSCODE
```

## 相册

- 存储：Cloudflare R2，桶名 `photo`，原图在 `photos/` 前缀、缩略图在 `thumbs/` 前缀。
- 上传、删除、批量导出都需口令（`X-Album-Passcode` 请求头，服务端用环境变量校验）。
- 浏览器端把大图压到最长边 1600（优先 WebP）、另生成 480px 缩略图，网格只下缩略图；
  同时计算 CRC32 存入 R2 元数据，适配 Workers Free 的 CPU 限制。
- 照片列表接口有 20 秒边缘缓存，照片本身走 Cache API + 一年 immutable 缓存，
  轮询和重复看图基本不打 R2。
- `/api/export` 从 R2 流式读取生成 ZIP（预取下一张），不把全部照片载入内存；
  单次最多 900 张（Workers 免费版子请求上限）。
- `/api/export?verify=1` 忽略旧校验值、重算 CRC 并回写（同样需口令）。

## 注意事项

- `public/` 是构建产物，不入库，部署前先跑 `npm run build`。
- `wrangler.toml` 里的三个自定义域名是本人域名，换域名需同步改 `src/index.js` 的 Host 映射表。
- `run_worker_first = true` 必须保留：默认静态资源优先于 Worker，按域名分发会失效。
- 赶海遵守《三亚市海洋生态保护条例》，不带走活体珊瑚、海星、海胆。
