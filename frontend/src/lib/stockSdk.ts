// 股票行情数据模块
// 使用腾讯财经 JSONP 接口获取实时行情（免费、稳定、无 CORS）

export interface IndexQuote {
  code: string;
  name: string;
  price: number;
  change: number;
  changePercent: number;
}

export interface StockMover {
  code: string;
  name: string;
  price: number;
  changePct: number;
}

const INDEX_CONFIG: { code: string; name: string; market: string }[] = [
  { code: "sh000001", name: "上证指数", market: "1" },
  { code: "sz399001", name: "深证成指", market: "0" },
  { code: "sz399006", name: "创业板指", market: "0" },
  { code: "sh000688", name: "科创50", market: "1" },
  { code: "sh000300", name: "沪深300", market: "1" },
];

// 腾讯实时行情接口（JSONP 方式）
// 返回格式: v_sh000001="1~上证指数~3380.50~15.20~0.45~..."
function buildTencentCodes(): string {
  return INDEX_CONFIG.map((i) => i.code).join(",");
}

function parseTencentResponse(raw: string): IndexQuote[] {
  const results: IndexQuote[] = [];
  for (const cfg of INDEX_CONFIG) {
    // 匹配: v_CODE="字段..."
    const regex = new RegExp(`v_${cfg.code}="([^"]*)"`);
    const m = raw.match(regex);
    if (!m) continue;
    const fields = m[1].split("~");
    // 腾讯格式: 0=未知 1=名称 3=当前价 4=涨跌额 5=涨跌幅% ...
    // 指数格式略有不同: 0=市场 1=名称 2=代码 3=当前价 4=昨收? 5=开盘? ...31=涨跌额 32=涨跌幅
    const name = fields[1] || cfg.name;
    const price = parseFloat(fields[3]) || 0;
    // 指数涨跌幅在不同位置
    const change = parseFloat(fields[31]) || parseFloat(fields[4]) || 0;
    const changePct = parseFloat(fields[32]) || parseFloat(fields[5]) || 0;

    results.push({ code: cfg.code, name, price, change, changePercent: changePct });
  }
  return results;
}

export async function fetchIndices(): Promise<IndexQuote[]> {
  const codes = buildTencentCodes();
  // 使用腾讯 qt 接口，需要 Referer
  const url = `https://qt.gtimg.cn/q=${codes}`;

  const resp = await fetch(url, {
    headers: { Referer: "https://finance.qq.com" },
    cache: "no-store",
  });

  if (!resp.ok) throw new Error(`腾讯行情接口返回 ${resp.status}`);

  // 腾讯返回 GBK 编码的文本
  const buf = await resp.arrayBuffer();
  const decoder = new TextDecoder("gbk");
  const text = decoder.decode(buf);

  return parseTencentResponse(text);
}

// 涨跌幅榜
// 使用东方财富 API（JSONP/GET，支持 CORS）
export async function fetchGainersLosers(): Promise<{ gainers: StockMover[]; losers: StockMover[] }> {
  // 涨幅榜: f3=涨跌幅, 倒序取前10
  const gainerUrl = `https://push2.eastmoney.com/api/qt/clist/get?pn=1&pz=10&po=1&np=1&fltt=2&invt=2&fid=f3&fs=m:0+t:6+m:!0&fields=f2,f3,f4,f12,f14`;
  const loserUrl = `https://push2.eastmoney.com/api/qt/clist/get?pn=1&pz=10&po=0&np=1&fltt=2&invt=2&fid=f3&fs=m:0+t:6+m:!0&fields=f2,f3,f4,f12,f14`;

  const [gResp, lResp] = await Promise.all([fetch(gainerUrl), fetch(loserUrl)]);

  const toMovers = (data: { data?: { diff?: Array<Record<string, unknown>> } }): StockMover[] => {
    const items = data?.data?.diff || [];
    return items.map((item) => ({
      code: String(item.f12 || ""),
      name: String(item.f14 || ""),
      price: Number(item.f2) || 0,
      changePct: Number(item.f3) || 0,
    }));
  };

  const [gData, lData] = await Promise.all([gResp.json(), lResp.json()]);
  return { gainers: toMovers(gData), losers: toMovers(lData) };
}

// 获取更多涨跌幅数据（用于选股场景）
export async function fetchGainersLosersRaw(count = 100): Promise<{
  gainers: StockScreenItem[];
  losers: StockScreenItem[];
}> {
  const gUrl = `https://push2.eastmoney.com/api/qt/clist/get?pn=1&pz=${count}&po=1&np=1&fltt=2&invt=2&fid=f3&fs=m:0+t:6+m:!0&fields=f2,f3,f4,f9,f12,f14,f15,f20`;
  const lUrl = `https://push2.eastmoney.com/api/qt/clist/get?pn=1&pz=${count}&po=0&np=1&fltt=2&invt=2&fid=f3&fs=m:0+t:6+m:!0&fields=f2,f3,f4,f9,f12,f14,f15,f20`;

  const [gResp, lResp] = await Promise.all([fetch(gUrl), fetch(lUrl)]);
  const [gData, lData] = await Promise.all([gResp.json(), lResp.json()]);

  const toList = (data: { data?: { diff?: Array<Record<string, unknown>> } }) => {
    const items = data?.data?.diff || [];
    return items.map((item) => toStockItem(item));
  };

  return { gainers: toList(gData), losers: toList(lData) };
}

// 选股 - 从东方财富获取板块成分股
export interface StockScreenItem {
  code: string;
  name: string;
  price: number;
  changePct: number;
  peRatio: number;
  pbRatio: number;
  marketCap: number;
}

const EASTMONEY_STOCK_FIELDS = "f2,f3,f4,f9,f12,f14,f15,f20";

function toStockItem(item: Record<string, unknown>): StockScreenItem {
  return {
    code: String(item.f12 || ""),
    name: String(item.f14 || ""),
    price: Number(item.f2) || 0,
    changePct: Number(item.f3) || 0,
    peRatio: Number(item.f9) || 0,
    pbRatio: Number(item.f15) || Number(item.f23) || 0,
    marketCap: Number(item.f20) || 0,
  };
}

export async function fetchBoardStocks(
  boardCode: string,
  limit = 200
): Promise<StockScreenItem[]> {
  const stocks: StockScreenItem[] = [];
  for (let page = 1; page <= 3; page++) {
    if (stocks.length >= limit) break;
    const url = `https://push2.eastmoney.com/api/qt/clist/get?pn=${page}&pz=100&po=1&np=1&fltt=2&invt=2&fid=f20&fs=b:${boardCode}&fields=${EASTMONEY_STOCK_FIELDS}`;
    try {
      const resp = await fetch(url);
      const data = await resp.json();
      const items = data?.data?.diff || [];
      if (!items.length) break;
      for (const item of items) stocks.push(toStockItem(item));
      if (items.length < 100) break;
    } catch {
      break;
    }
  }
  return stocks.slice(0, limit);
}

export async function fetchAllStocks(limit = 500): Promise<StockScreenItem[]> {
  const stocks: StockScreenItem[] = [];
  for (let page = 1; page <= 5; page++) {
    if (stocks.length >= limit) break;
    const url = `https://push2.eastmoney.com/api/qt/clist/get?pn=${page}&pz=100&po=1&np=1&fltt=2&invt=2&fid=f20&fs=m:0+t:6+m:!0&fields=${EASTMONEY_STOCK_FIELDS}`;
    try {
      const resp = await fetch(url);
      const data = await resp.json();
      const items = data?.data?.diff || [];
      if (!items.length) break;
      for (const item of items) stocks.push(toStockItem(item));
      if (items.length < 100) break;
    } catch {
      break;
    }
  }
  return stocks.slice(0, limit);
}

// 常用板块代码映射（东方财富 BK 代码）
const KNOWN_BOARDS: Record<string, string> = {
  "锂电池": "BK0486", "锂电": "BK0486", "固态电池": "BK1176",
  "新能源汽车": "BK0900", "新能源车": "BK0900", "汽车": "BK0481",
  "半导体": "BK1036", "芯片": "BK1036", "集成电路": "BK1036",
  "人工智能": "BK0800", "AI": "BK0800", "ChatGPT": "BK1172",
  "光伏": "BK0478", "太阳能": "BK0478", "储能": "BK1082",
  "医药": "BK0465", "创新药": "BK0465", "医疗器械": "BK0485",
  "白酒": "BK0477", "食品饮料": "BK0438", "消费": "BK0438",
  "银行": "BK0475", "券商": "BK0473", "保险": "BK0474",
  "房地产": "BK0451", "地产": "BK0451",
  "军工": "BK0490", "国防军工": "BK0490", "航天": "BK0490",
  "5G": "BK0710", "通信": "BK0710", "6G": "BK0710",
  "机器人": "BK1164", "人形机器人": "BK1164",
  "算力": "BK1183", "东数西算": "BK1098", "数据中心": "BK1098",
  "元宇宙": "BK1015", "AR": "BK1015", "VR": "BK1015",
  "碳中和": "BK0823", "碳交易": "BK0823",
  "电力": "BK0428", "风电": "BK0602", "核电": "BK0482",
  "煤炭": "BK0437", "石油": "BK0464", "有色": "BK0476",
  "游戏": "BK0440", "传媒": "BK0459",
  "稀土": "BK0518", "稀土永磁": "BK0518",
  "氢能": "BK0863", "氢能源": "BK0863",
  "数字货币": "BK0883", "区块链": "BK0836",
  "预制菜": "BK1025", "旅游": "BK0454",
  "低空经济": "BK1200", "飞行汽车": "BK1200",
};

export async function findBoardCode(keyword: string): Promise<string | null> {
  // 精确匹配
  if (KNOWN_BOARDS[keyword]) return KNOWN_BOARDS[keyword];

  // 模糊匹配
  for (const [name, code] of Object.entries(KNOWN_BOARDS)) {
    if (name.includes(keyword) || keyword.includes(name)) return code;
  }

  // 回退: 动态查找（首次调用时拉取）
  return findBoardCodeDynamic(keyword);
}

// 动态板块查找（首次调用才拉取完整列表）
let _boardCache: Map<string, string> | null = null;

async function findBoardCodeDynamic(keyword: string): Promise<string | null> {
  if (!_boardCache) {
    _boardCache = new Map();
    for (const fs of ["m:90+t:3", "m:90+t:2"]) {
      for (let page = 1; page <= 6; page++) {
        try {
          const url = `https://push2.eastmoney.com/api/qt/clist/get?pn=${page}&pz=200&po=1&np=1&fltt=2&invt=2&fid=f3&fs=${fs}&fields=f12,f14`;
          const resp = await fetch(url);
          const data = await resp.json();
          const items = data?.data?.diff || [];
          if (!items.length) break;
          for (const item of items) {
            const name = String(item.f14 || "");
            const code = String(item.f12 || "");
            if (name && code) _boardCache.set(name, code);
          }
          if (items.length < 200) break;
        } catch { break; }
      }
    }
  }
  if (_boardCache.has(keyword)) return _boardCache.get(keyword)!;
  for (const [name, code] of _boardCache) {
    if (name.includes(keyword) || keyword.includes(name)) return code;
  }
  return null;
}
