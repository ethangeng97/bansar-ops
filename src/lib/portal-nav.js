// 门户左侧模块列表。壳层和门户首页共用，避免两处名单漂移。
export const MODULES = [
  { key: "sea_export",  zh: "海运出口", icon: "ship",     active: true,  href: "#/sea_export" },
  { key: "sea_import",  zh: "海运进口", icon: "ship",     active: false },
  { key: "air_export",  zh: "空运出口", icon: "plane",    active: false },
  { key: "air_import",  zh: "空运进口", icon: "plane",    active: false },
  { key: "finance",     zh: "财务管理", icon: "dollar",   active: true  },
  { key: "partners",    zh: "客商管理", icon: "users",    active: true,  href: "#/partners" },
  { key: "master",      zh: "基础数据", icon: "database", active: false },
  { key: "system",      zh: "系统设置", icon: "gear",     active: false },
];

const NAV_KEY = "ops-portal-nav";

// 官网询盘是独立 hash 页。从那里点壳层 tab / 模块时，先记下要打开的门户位置，
// 再回到空 hash。门户挂载时读一次并清掉，刷新仍从看板开始。
export function rememberPortalNav(tab, mod) {
  try {
    sessionStorage.setItem(NAV_KEY, JSON.stringify({ tab, mod: mod || "" }));
  } catch { /* 隐私模式等写不进去时，回到默认看板 */ }
}

export function consumePortalNav() {
  try {
    const raw = sessionStorage.getItem(NAV_KEY);
    if (!raw) return null;
    const n = JSON.parse(raw);
    // 开发模式会把初始化函数跑两遍。先读完再删，两遍看到的是同一条。
    queueMicrotask(() => {
      try {
        if (sessionStorage.getItem(NAV_KEY) === raw) sessionStorage.removeItem(NAV_KEY);
      } catch { /* ignore */ }
    });
    const tab = n.tab === "模块" || n.tab === "待办" ? n.tab : "看板";
    const mod = MODULES.some(m => m.key === n.mod) ? n.mod : "sea_export";
    return { tab, mod };
  } catch {
    return null;
  }
}
