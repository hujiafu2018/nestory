import test from "node:test";
import assert from "node:assert/strict";
import { pages, redirects, isPagePath, routePath, routeView, detailPath } from "../routes.mjs";

test("every frontend route round-trips through the shared catalogue", () => {
  assert.equal(new Set(pages.map((p) => p.path)).size, pages.length);
  for (const item of pages) {
    assert.ok(isPagePath(item.path));
    assert.ok(isPagePath(item.path + "/"));
    assert.equal(routeView(item.path), item);
    assert.equal(routePath(item.page, item.tab), item.path);
  }
  for (const [from, to] of Object.entries(redirects)) {
    assert.ok(isPagePath(from));
    assert.equal(routeView(from).path, to);
  }
  assert.equal(routePath(1), "/budget/details");
  assert.equal(routePath(3), "/construction/stages");
});

test("SPA fallback never accepts APIs, assets, arbitrary files or unknown paths", () => {
  for (const path of ["/api", "/api/v1/", "/api/v1/projects", "/assets/missing.js", "/data/nestory.db", "/../overview", "/budget/unknown", "/constructor", "/toString"]) {
    assert.equal(isPagePath(path), false, path);
  }
});

test("detail routes identify their project, record and list or stage tab", () => {
  for (const [type, tab, base] of [
    ["purchase", undefined, "/purchase"],
    ["expense", "预算明细", "/budget/details"],
    ["expense", "待付", "/budget/pending"],
    ["expense", "待核对", "/budget/review"],
    ["flow", undefined, "/budget/flows"],
    ["stage", "阶段", "/construction/stages"],
    ["stage", "验收", "/construction/inspection"],
    ["stage", "整改", "/construction/rectification"],
  ]) {
    const path = detailPath(type, "project-1", "record_2", tab);
    assert.ok(isPagePath(path));
    const view = routeView(path);
    assert.equal(view.detailType, type);
    assert.equal(view.projectId, "project-1");
    assert.equal(view.detailId, "record_2");
    assert.equal(view.basePath, base);
    assert.equal(view.page, routeView(base).page);
  }
  for (const path of ["/purchase/detail/../item", "/purchase/detail/p/a.js", "/purchase/detail/p/a/b", "/construction/detail/p/s/unknown", "/budget/details/detail/p/%2f"])
    assert.equal(isPagePath(path), false, path);
});
