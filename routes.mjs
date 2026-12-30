// Shared frontend route catalogue; the Node server uses the same allowlist.
export const pages = [
  { path: "/overview", page: 0 },
  { path: "/budget/details", page: 1, tab: "预算明细" },
  { path: "/budget/flows", page: 1, tab: "资金流水" },
  { path: "/budget/plans", page: 1, tab: "付款计划" },
  { path: "/budget/pending", page: 1, tab: "待付" },
  { path: "/budget/review", page: 1, tab: "待核对" },
  { path: "/budget/analysis", page: 1, tab: "费用分析" },
  { path: "/budget/quotation", page: 1, tab: "报价核验" },
  { path: "/purchase", page: 2 },
  { path: "/purchase/records", page: 2, tab: "供应商与资料" },
  { path: "/construction/stages", page: 3, tab: "阶段" },
  { path: "/construction/inspection", page: 3, tab: "验收" },
  { path: "/construction/rectification", page: 3, tab: "整改" },
  { path: "/profile", page: 4 },
  { path: "/profile/projects", page: 4, tab: "切换项目" },
  { path: "/profile/spaces", page: 4, tab: "空间管理" },
  { path: "/profile/categories", page: 4, tab: "预算分类" },
  { path: "/profile/members", page: 4, tab: "成员与权限" },
  { path: "/profile/budget-transfer", page: 4, tab: "预算表导入导出" },
  { path: "/profile/backup", page: 4, tab: "备份与恢复" },
  { path: "/profile/audit", page: 4, tab: "操作记录" },
  { path: "/profile/appearance", page: 4, tab: "外观与显示" },
];

export const redirects = {
  "/": "/overview",
  "/budget": "/budget/details",
  "/construction": "/construction/stages",
};

// Same constrained segments for Vue Router and the server's SPA allowlist.
const idPattern = "[A-Za-z0-9_-]+";
const detailSpecs = [
  { type: "purchase", prefix: "/purchase", page: 2, section: "", tab: undefined },
  { type: "expense", prefix: "/budget/details", page: 1, section: "", tab: "预算明细" },
  { type: "expense", prefix: "/budget/pending", page: 1, section: "", tab: "待付" },
  { type: "expense", prefix: "/budget/review", page: 1, section: "", tab: "待核对" },
  { type: "flow", prefix: "/budget/flows", page: 1, section: "", tab: "资金流水" },
  { type: "stage", prefix: "/construction/stages", page: 3, section: "logs", tab: "阶段" },
  { type: "stage", prefix: "/construction/inspection", page: 3, section: "inspection", tab: "验收" },
  { type: "stage", prefix: "/construction/rectification", page: 3, section: "rectification", tab: "整改" },
];
const detailPatterns = detailSpecs.map(spec => {
  const base = spec.type === "stage" ? "/construction/detail" : spec.prefix + "/detail";
  const suffix = spec.section ? "/" + spec.section : "";
  return { ...spec, base, suffix,
    path: `${base}/:projectId(${idPattern})/:detailId(${idPattern})${suffix}`,
    match: new RegExp(`^${base}/(${idPattern})/(${idPattern})${suffix}$`) };
});
export const detailRoutes = detailPatterns.map(x => x.path);
export function detailPath(type, projectId, detailId, tab) {
  const spec = detailPatterns.find(x => x.type === type && x.tab === tab) || detailPatterns.find(x => x.type === type);
  if (!spec) return "/overview";
  const path = `${spec.base}/${projectId}/${detailId}${spec.suffix}`;
  return spec.match.test(path) ? path : spec.prefix;
}

const normalize = (path) => path.replace(/\/+$/, "") || "/";
export function isPagePath(path) {
  const key = normalize(path);
  return detailPatterns.some(x => x.match.test(key)) || Object.hasOwn(redirects, key) || pages.some((item) => item.path === key);
}
export function routeView(path) {
  const key = normalize(path);
  for (const spec of detailPatterns) {
    const detail = spec.match.exec(key);
    if (detail) return { path: key, page: spec.page, tab: spec.tab, projectId: detail[1], detailId: detail[2], detailType: spec.type, basePath: spec.prefix };
  }
  return pages.find((item) => item.path === (Object.hasOwn(redirects, key) ? redirects[key] : key)) || pages[0];
}
export function routePath(page, tab) {
  return (pages.find((item) => item.page === page && item.tab === tab) ||
    pages.find((item) => item.page === page) || pages[0]).path;
}
