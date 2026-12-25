// Isolated headless Edge/Chromium smoke test. Run after npm run build.
// Set CHROMIUM to the browser executable when Edge is not installed at the Windows default.
const { spawn } = require("node:child_process");
const { mkdtempSync, rmSync, existsSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const assert = require("node:assert/strict");
const root = mkdtempSync(join(tmpdir(), "nestory-c1-browser-"));
const edge =
  process.env.CHROMIUM ||
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const port = 4191,
  dbg = 9291;
const delay = (ms) => new Promise((r) => setTimeout(r, ms));
const child = (file, args, env = process.env) =>
  spawn(file, args, { env, windowsHide: true, stdio: "ignore" });
let server, browser, ws;
async function until(fn) {
  for (let i = 0; i < 100; i++) {
    try {
      const r = await fn();
      if (r) return r;
    } catch {}
    await delay(100);
  }
  throw Error("Timed out");
}
async function main() {
  assert.ok(existsSync(edge), "Chromium executable missing");
  server = child(process.execPath, ["server.mjs"], {
    ...process.env,
    PORT: String(port),
    NESTORY_DIR: join(root, "data"),
    NESTORY_PASSWORD: "isolated-c1-browser-pass",
  });
  await until(async () => (await fetch(`http://127.0.0.1:${port}`)).ok);
  browser = child(edge, [
    "--headless=new",
    "--disable-gpu",
    "--no-first-run",
    "--no-default-browser-check",
    `--user-data-dir=${join(root, "profile")}`,
    `--remote-debugging-port=${dbg}`,
    "about:blank",
  ]);
  const target = await until(async () =>
    (await (await fetch(`http://127.0.0.1:${dbg}/json/list`)).json()).find(
      (x) => x.type === "page",
    ),
  );
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onerror = reject;
  });
  let num = 0;
  const pending = new Map();
  const errors = [];
  const call = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = ++num;
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });
  ws.onmessage = (e) => {
    const x = JSON.parse(e.data);
    if (x.id) {
      const p = pending.get(x.id);
      pending.delete(x.id);
      x.error ? p.reject(x.error) : p.resolve(x.result);
    } else if (x.method === "Page.javascriptDialogOpening")
      void call("Page.handleJavaScriptDialog", { accept: true });
    else if (x.method === "Runtime.exceptionThrown")
      errors.push(x.params.exceptionDetails.text);
  };
  const ev = async (expression) => {
    const r = await call("Runtime.evaluate", {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    if (r.exceptionDetails)
      throw Error(
        r.exceptionDetails.exception?.description || r.exceptionDetails.text,
      );
    return r.result.value;
  };
  const has = (t) =>
    ev(`document.body.innerText.includes(${JSON.stringify(t)})`);
  const click = async (t) => {
    await until(() =>
      ev(
        `Array.from(document.querySelectorAll('button')).some(x=>x.offsetWidth&&x.textContent.trim()===${JSON.stringify(t)})`,
      ),
    );
    await ev(
      `Array.from(document.querySelectorAll('button')).find(x=>x.offsetWidth&&x.textContent.trim()===${JSON.stringify(t)}).click()`,
    );
  };
  const fill = async (label, value) => {
    const sel = JSON.stringify(label);
    await ev(
      `(()=>{const l=[...document.querySelectorAll('.sheet label')].find(x=>x.firstChild.textContent.trim()===${sel});const e=l.querySelector('input,select,textarea');e.value=${JSON.stringify(value)};e.dispatchEvent(new Event(e.tagName==='SELECT'?'change':'input',{bubbles:true}));})()`,
    );
  };
  const saved = () => until(() => ev('!document.querySelector(".mask")'));
  await call("Page.enable");
  await call("Runtime.enable");
  await call("Page.navigate", { url: `http://127.0.0.1:${port}/` });
  await until(() => ev('!!document.querySelector("input[type=password]")'));
  await ev(
    `(()=>{let e=document.querySelector('input[type=password]');e.value='isolated-c1-browser-pass';e.dispatchEvent(new Event('input',{bubbles:true}));})()`,
  );
  await click("登录");
  await click("创建项目");
  await fill("名称", "施工测试");
  await click("确认创建项目");
  await saved();
  await click("施工");
  await until(() => has("暂无施工阶段"));
  await click("新增阶段");
  await fill("阶段名称", "测试阶段");
  await click("保存");
  await saved();
  await ev(`document.querySelector('.construction-stage').click()`);
  await click("更新状态");
  await fill("阶段状态", "completed");
  await click("保存");
  await until(() => has("必验阶段尚未通过验收"));
  assert.equal(
    await ev(
      'document.querySelector(".sheet input[type=date]").value !== null',
    ),
    true,
  );
  await ev(`document.querySelector('.sheet [aria-label=取消]').click()`);
  await click("更新状态");
  await fill("阶段状态", "active");
  await fill("实际进度 (%)", "75");
  await click("保存");
  await saved();
  await click("记日志");
  await fill("施工内容", "现场测试日志");
  await call("Network.enable");
  await call("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
  await click("保存");
  await until(() => ev('!!document.querySelector(".sheet .warn")'));
  assert.equal(await ev('document.querySelector(".sheet textarea").value'), "现场测试日志");
  await call("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  await click("保存");
  await saved();
  await until(() => has("现场测试日志"));
  await click("新建验收");
  await fill("验收名称", "测试验收");
  await fill("检查内容", "测试检查项");
  await fill("检查结果", "fail");
  await fill("结果说明", "需整改");
  await click("提交验收");
  await saved();
  await click("整改");
  await until(() => has("需整改"));
  await click("提交整改");
  await fill("整改处理说明", "已处理");
  await click("保存");
  await saved();
  await click("进行复验");
  await fill("复验说明", "核对合格");
  await click("保存");
  await saved();
  await until(() => has("已关闭"));
  await click("更新状态");
  await fill("阶段状态", "completed");
  await click("保存");
  await saved();
  await until(() => has("已完成"));
  for (const width of [375, 390, 430, 1350]) {
    await call("Emulation.setDeviceMetricsOverride", {
      width,
      height: 820,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await delay(150);
    assert.equal(
      await ev("document.documentElement.scrollWidth<=innerWidth"),
      true,
      `detail width ${width}`,
    );
    await click("‹ 返回阶段");
    assert.equal(
      await ev("document.documentElement.scrollWidth<=innerWidth"),
      true,
      `list width ${width}`,
    );
    await click("新增阶段");
    assert.equal(
      await ev(
        'document.querySelector(".sheet").scrollWidth<=document.querySelector(".sheet").clientWidth',
      ),
      true,
      `form width ${width}`,
    );
    await ev(`document.querySelector('.sheet [aria-label=取消]').click()`);
    await ev(`document.querySelector('.construction-stage').click()`);
  }
  await click("总览");
  await until(() => has("1 / 1 阶段完成"));
  await call("Page.reload");
  await until(() => has("1 / 1 阶段完成"));
  assert.deepEqual(errors, []);
  console.log(
    "C06 OK: empty, mandatory inspection, offline retry, log, remediation, reload, return, 375/390/430/1350 widths",
  );
  await Promise.race([call("Browser.close"), delay(1500)]);
}
main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(async () => {
    ws?.close();
    for (const proc of [browser, server])
      if (proc && proc.exitCode === null && proc.signalCode === null) {
        proc.kill();
        await Promise.race([
          new Promise((r) => proc.once("exit", r)),
          delay(3000),
        ]);
      }
    try {
      rmSync(root, {
        recursive: true,
        force: true,
        maxRetries: 3,
        retryDelay: 100,
      });
    } catch {
      console.warn("Temporary browser profile cleanup pending");
    }
  });
