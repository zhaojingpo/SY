// 由 tools/fit-tide.mjs 生成：谐波拟合外推的潮汐兜底表。
// 源站（eisk 潮历，国家海洋信息中心数据）仅提供未来 14 天，窗口外的日期用此表并标注「推算」。
// 拟合区间 2026-12-14 ~ 2026-12-28，导数权重 lambda=100，潮高 RMS 0.073 m，极值时刻均差 6.2 分钟。
export const TIDE_FALLBACK = {
  "2026-12-26": [
    {
      "time": "08:01",
      "kind": "low",
      "height": 0.1
    },
    {
      "time": "23:37",
      "kind": "high",
      "height": 1.9
    }
  ],
  "2026-12-27": [
    {
      "time": "08:45",
      "kind": "low",
      "height": 0.2
    }
  ],
  "2026-12-28": [
    {
      "time": "00:23",
      "kind": "high",
      "height": 1.8
    },
    {
      "time": "09:27",
      "kind": "low",
      "height": 0.3
    }
  ],
  "2026-12-29": [
    {
      "time": "01:11",
      "kind": "high",
      "height": 1.7
    },
    {
      "time": "10:06",
      "kind": "low",
      "height": 0.4
    }
  ],
  "2026-12-30": [
    {
      "time": "02:01",
      "kind": "high",
      "height": 1.5
    },
    {
      "time": "10:40",
      "kind": "low",
      "height": 0.5
    }
  ],
  "2026-12-31": [
    {
      "time": "03:00",
      "kind": "high",
      "height": 1.3
    },
    {
      "time": "11:05",
      "kind": "low",
      "height": 0.7
    },
    {
      "time": "18:31",
      "kind": "high",
      "height": 1.2
    },
    {
      "time": "23:28",
      "kind": "low",
      "height": 1
    }
  ]
};
