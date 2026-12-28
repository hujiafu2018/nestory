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
const port =
    Number(process.env.NESTORY_TEST_PORT) ||
    (process.env.NESTORY_TEST_PAGES ? 4205 : 4206),
  dbg = port + 5100;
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

  const pages = process.env.NESTORY_TEST_PAGES;
  if (!pages) {
    const { ledger } = await import("../ledger.mjs");
    const { mkdirSync } = require("node:fs");
    const { scryptSync } = require("node:crypto");
    mkdirSync(join(root, "data"));
    const db = ledger(join(root, "data", "nestory.db"));
    const salt = "ab".repeat(32);
    db.bindOwner(
      "13900000001",
      salt,
      scryptSync("isolated-c1-browser-pass", salt, 64).toString("hex"),
    );
    db.close();
  }
  server = pages
    ? child(process.execPath, [
        "node_modules/vite/bin/vite.js",
        "preview",
        "--mode",
        "pages",
        "--port",
        String(port),
        "--host",
        "127.0.0.1",
        "--strictPort",
        "--outDir",
        pages,
      ])
    : child(process.execPath, ["server.mjs"], {
        ...process.env,
        PORT: String(port),
        NESTORY_DIR: join(root, "data"),
        NESTORY_BACKUP_DIR: "",
        NODE_ENV: "test",
        NESTORY_SMS_URL: "",
        NESTORY_ORIGIN: "http://127.0.0.1:" + port,
      });
  await until(async () => (await fetch(`http://127.0.0.1:${port}`)).ok);
  const testUrl = "http://127.0.0.1:" + port + (pages ? "/nestory/" : "/");
  browser = child(edge, [
    "--headless=new",
    "--disable-gpu",
    "--no-first-run",
    "--no-default-browser-check",
    `--user-data-dir=${join(root, "profile")}`,
    `--remote-debugging-port=${dbg}`,
    testUrl,
  ]);
  const target = await until(async () =>
    (await (await fetch(`http://127.0.0.1:${dbg}/json/list`)).json()).find(
      (x) => x.type === "page" && x.url === testUrl,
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

  if (!pages)
    await until(() => ev('!!document.querySelector("input[type=password]")'));
  async function checkWidths(label) {
    for (const width of [375, 390, 430, 1350]) {
      await call("Emulation.setDeviceMetricsOverride", {
        width,
        height: 820,
        deviceScaleFactor: 1,
        mobile: false,
      });
      await delay(80);
      assert.ok(
        await ev("document.documentElement.scrollWidth<=innerWidth"),
        label + " " + width,
      );
    }
  }
  if (pages) {
    await click("预算");
    await ev(`(()=>{
      const k='nestory:pages-demo:v1',data=JSON.parse(localStorage.getItem(k)),p=data.projects[0];
      p.categories.push({id:'parent',name:'工程',parent:null});p.categories[0].parent='parent';
      for(let n=1;n<=39;n++)p.expenses.push({...p.expenses[n%3],id:'copy-'+n,name:'测试费用'+n,confirmed:10000*n,plan:120000});
      for(let n=1;n<=30;n++)p.entries.push({...p.entries[0],id:'test-flow-'+n,batch:'test-batch-'+n,expense:'demo-tile',amount:100*n,day:n<=15?'2026-11-15':'2026-10-15',state:n%2?'pending':'void',detail_json:JSON.stringify({note:'测试流水'+n})});
      localStorage.setItem(k,JSON.stringify(data));
    })()`);
    await call("Page.reload");
    await until(() => has("42 项费用"));
    const metricValues = () =>
      ev(
        "[...document.querySelectorAll('.budget-metrics .stats button b')].map(e=>e.textContent.trim())",
      );
    const metricLabels = () =>
      ev(
        "[...document.querySelectorAll('.budget-metrics .stats button')].map(e=>e.textContent.replace(e.querySelector('b').textContent,'').trim())",
      );
    const overviewMetrics = await metricValues();
    assert.deepEqual(overviewMetrics, [
      "¥134,300.00",
      "¥18,000.00",
      "¥110,500.00",
    ]);
    const checkSummary = async () => {
      assert.deepEqual(await metricLabels(), ["预计支出", "已支出", "待付款"]);
      assert.deepEqual(await metricValues(), overviewMetrics);
      assert.equal(
        await ev(
          "document.querySelector('.budget-metrics .row strong').textContent.trim()",
        ),
        "剩余预算",
      );
    };
    await checkSummary();
    await checkWidths("overview budget summary");
    await ev("document.querySelector('[aria-label=隐藏金额]').click()");
    assert.deepEqual(await metricValues(), ["••••", "••••", "••••"]);
    await ev("document.querySelector('[aria-label=显示金额]').click()");
    for (const source of ["总览", "预算"]) {
      for (const [i, tab] of [
        [1, "资金流水"],
        [2, "待付"],
        [0, "预算明细"],
      ]) {
        await click(source);
        await checkSummary();
        await ev(
          "document.querySelectorAll('.budget-metrics .stats button')[" +
            i +
            "].click()",
        );
        assert.equal(
          await ev(
            "document.querySelector('.budget-content > .scroll .on').textContent.trim()",
          ),
          tab,
        );
      }
    }
    const count = () => ev("document.querySelectorAll('.expense-row').length");
    const change = async (selector, value) =>
      ev(
        `(()=>{const el=document.querySelector(${JSON.stringify(selector)});el.value=${JSON.stringify(value)};el.dispatchEvent(new Event(el.tagName==='SELECT'?'change':'input',{bubbles:true}))})()`,
      );
    assert.equal(await count(), 14);
    await checkWidths("budget");
    await change("[aria-label=分类筛选]", "parent");
    assert.equal(await count(), 14);
    await change("[aria-label=分类筛选]", "");
    await ev("document.querySelector('[aria-label=隐藏金额]').click()");
    assert.deepEqual(await metricValues(), ["••••", "••••", "••••"]);
    assert.ok(
      await ev(
        "!document.querySelector('.expense-list').innerText.includes('¥')",
      ),
    );
    await ev("document.querySelector('[aria-label=显示金额]').click()");
    await click("全部展开");
    assert.equal(await count(), 42);
    for (const width of [375, 390, 430, 1350]) {
      await call("Emulation.setDeviceMetricsOverride", {
        width,
        height: 820,
        deviceScaleFactor: 1,
        mobile: false,
      });
      await delay(100);
      for (const index of [0, 1]) {
        await ev(
          "document.querySelectorAll('.expense-list .group')[" +
            index +
            "].querySelectorAll('.expense')[6].scrollIntoView({block:'center'})",
        );
        const pinned = () =>
          ev(
            `(()=>{const t=document.querySelector('.tools').getBoundingClientRect(), h=document.querySelectorAll('.group-heading')[${index}];return t.top<1 && Math.abs(t.bottom-h.getBoundingClientRect().top)<1 && h.contains(document.elementFromPoint(innerWidth/2,t.bottom+12))})()`,
          );
        assert.ok(await pinned(), "sticky group " + index + " at " + width);
        if (width === 390 && index === 1) {
          for (let n = 0; n < 2; n++) {
            await click("筛选");
            await delay(100);
            assert.ok(await pinned(), "resized toolbar");
          }
        }
      }
    }
    await ev("scrollTo(0,0)");
    if (process.env.NESTORY_QA_IMAGES) {
      for (const width of [1350, 390]) {
        await call("Emulation.setDeviceMetricsOverride", {
          width,
          height: 990,
          deviceScaleFactor: 1,
          mobile: false,
        });
        await delay(180);
        const shot = await call("Page.captureScreenshot", { format: "png" });
        require("node:fs").writeFileSync(
          join(process.env.NESTORY_QA_IMAGES, "budget-qa-" + width + ".png"),
          Buffer.from(shot.data, "base64"),
        );
      }
      await checkWidths("expanded");
    }
    await click("全部折叠");
    assert.equal(await count(), 0);
    await change(".search input", "沙发");
    assert.equal(await count(), 1);
    await change(".search input", "no match");
    assert.ok(await has("没有匹配的费用"));
    await change(".search input", "");
    assert.equal(await count(), 0);
    await click("全部展开");
    await change(".group-tools select", "按空间");
    if ((await count()) < 42) await click("全部展开");
    await click("全部折叠");
    await click("总览");
    await click("预算");
    assert.equal(
      await ev("document.querySelector('.group-tools select').value"),
      "按空间",
    );
    assert.equal(await count(), 0);
    await change(".group-tools select", "不分组");
    await change(".sort select", "确认金额从高到低");
    await ev(
      "document.querySelectorAll('.expense')[16].scrollIntoView({block:'center'})",
    );
    const y = await ev("scrollY");
    assert.ok(y > 0);
    assert.ok(
      await ev(
        "document.querySelector('.tools').getBoundingClientRect().top<2",
      ),
    );
    await ev("document.querySelectorAll('.expense')[16].click()");
    await checkWidths("drawer");
    await ev("document.querySelector('[aria-label=关闭详情]').click()");
    assert.ok(Math.abs((await ev("scrollY")) - y) < 3);
    await ev("document.querySelector('.dots').click()");
    await click("登记付款");
    assert.equal(
      await ev("document.querySelector('.sheet select').value"),
      "demo-work",
    );
    const entryCount = () =>
      ev(
        "JSON.parse(localStorage.getItem('nestory:pages-demo:v1')).projects[0].entries.length",
      );
    const before = await entryCount();
    await fill("金额（元）", "-1");
    await click("确认付款");
    await until(() => ev("!!document.querySelector('.sheet .warn')"));
    assert.equal(await entryCount(), before);
    await fill("金额（元）", "10");
    await ev(
      "(()=>{const f=document.querySelector('.sheet');f.requestSubmit();f.requestSubmit()})()",
    );
    await saved();
    assert.equal(await entryCount(), before + 1);
    await until(() => has("18,010.00"));
    await ev("document.querySelector('.expense').click()");
    await click("登记退款");
    assert.equal(
      await ev("document.querySelector('.sheet select').value"),
      "demo-work",
    );
    await ev("document.querySelector('.sheet [aria-label=取消]').click()");
    await ev("document.querySelectorAll('.chips button')[3].click()");
    assert.equal(await count(), 1);
    await click("资金流水");
    const flowCount = () => ev("document.querySelectorAll('.flow-row').length");
    assert.ok(await has("32 笔流水"));
    await checkWidths("flow list");
    await click("全部展开");
    assert.equal(await flowCount(), 32);
    for (const width of [375, 390, 430, 1350]) {
      await call("Emulation.setDeviceMetricsOverride", {
        width,
        height: 820,
        deviceScaleFactor: 1,
        mobile: false,
      });
      await delay(100);
      await ev(
        "[...document.querySelectorAll('.flow-list .group')].find(e=>e.querySelector('.group-heading b').textContent==='2026-11').querySelectorAll('.expense')[8].scrollIntoView({block:'center'})",
      );
      assert.ok(
        await ev(
          "(()=>{const t=document.querySelector('.flow-list .tools').getBoundingClientRect(),h=[...document.querySelectorAll('.flow-list .group-heading')].find(e=>e.querySelector('b').textContent==='2026-11');return Math.abs(h.getBoundingClientRect().top-t.bottom)<1})()",
        ),
        "flow sticky " + width,
      );
    }
    await ev("scrollTo(0,0)");
    const setFlow = (label, value) =>
      change("[aria-label=" + label + "]", value);
    await setFlow("搜索资金流水", "基础施工");
    assert.equal(await flowCount(), 2);
    await setFlow("搜索资金流水", "missing-flow");
    assert.ok(await has("没有匹配的流水"));
    await setFlow("搜索资金流水", "");
    await setFlow("流水月份筛选", "2026-11");
    assert.equal(await flowCount(), 15);
    await setFlow("流水月份筛选", "");
    await ev(
      "document.querySelectorAll('.flow-list .chips button')[2].click()",
    );
    assert.equal(await flowCount(), 15);
    await setFlow("搜索资金流水", "test-flow-1");
    await ev("document.querySelector('.flow-list .expense').click()");
    await checkWidths("flow detail");
    assert.ok(await has("测试流水1"));
    await click("确认入账");
    await click("确认入账");
    await saved();
    assert.equal(
      await ev(
        "JSON.parse(localStorage.getItem('nestory:pages-demo:v1')).projects[0].entries.find(e=>e.id==='test-flow-1').state",
      ),
      "posted",
    );
    await click("重置");
    await setFlow("搜索资金流水", "test-flow-1");
    await ev("document.querySelector('.flow-list .expense').click()");
    await ev(
      "document.querySelector('.flow-list dialog footer .void-action').click()",
    );
    await fill("原因", "隔离测试作废");
    await click("确认作废");
    await saved();
    assert.equal(
      await ev(
        "JSON.parse(localStorage.getItem('nestory:pages-demo:v1')).projects[0].entries.find(e=>e.id==='test-flow-1').state",
      ),
      "void",
    );
    await click("重置");
    await setFlow("搜索资金流水", "demo-payment");
    await ev("document.querySelector('.flow-list .dots').click()");
    await ev(
      "[...document.querySelectorAll('.flow-list dialog button')].find(e=>e.textContent.trim()==='退款').click()",
    );
    assert.equal(
      await ev("document.querySelectorAll('.sheet select')[1].value"),
      "demo-payment",
    );
    await fill("金额（元）", "1");
    await click("确认退款");
    await saved();
    await click("重置");
    await setFlow("流水类型筛选", "退款");
    assert.equal(await flowCount(), 1);
    assert.ok(await has("¥-1.00"));
    await ev("document.querySelector('[aria-label=隐藏金额]').click()");
    await ev("document.querySelector('.flow-list .expense').click()");
    assert.ok(await ev("!document.querySelector('.flow-list dialog footer')"));
    assert.ok(
      await ev("!document.querySelector('.flow-list').innerText.includes('¥')"),
    );
    await ev("document.querySelector('[aria-label=关闭流水详情]').click()");
    await ev("document.querySelector('[aria-label=显示金额]').click()");
    await click("重置");
    await setFlow("流水分组方式", "按分类");
    if ((await flowCount()) < 33) await click("全部展开");
    await click("全部折叠");
    await click("预算明细");
    await click("资金流水");
    assert.equal(
      await ev("document.querySelector('[aria-label=流水分组方式]').value"),
      "按分类",
    );
    assert.equal(await flowCount(), 0);
    await setFlow("流水分组方式", "按月份");
    if (process.env.NESTORY_QA_IMAGES) {
      for (const width of [1350, 390]) {
        await call("Emulation.setDeviceMetricsOverride", {
          width,
          height: 990,
          deviceScaleFactor: 1,
          mobile: false,
        });
        await delay(100);
        const shot = await call("Page.captureScreenshot", { format: "png" });
        require("node:fs").writeFileSync(
          join(process.env.NESTORY_QA_IMAGES, "nestory-flow-" + width + ".png"),
          Buffer.from(shot.data, "base64"),
        );
      }
    }
    await click("我的");
    await checkWidths("pages");
    const palette = () =>
      ev(`(()=>{
      const shell=document.querySelector('.shell'), style=getComputedStyle(shell);
      const tokens=['bg','paper','soft','ink','muted','accent','primary','on-primary','control-border','warning-bg','warning','danger-bg','danger-badge','success-bg','success'];
      return Object.fromEntries(tokens.map(k=>[k,style.getPropertyValue('--'+k).trim()]));
    })()`);
    const luminance = (hex) => {
      assert.match(hex, /^#[\da-f]{6}$/i);
      const [r, g, b] = hex
        .slice(1)
        .match(/../g)
        .map((v) => parseInt(v, 16) / 255)
        .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const contrast = (a, b) =>
      (Math.max(luminance(a), luminance(b)) + 0.05) /
      (Math.min(luminance(a), luminance(b)) + 0.05);
    const toggleDark = () =>
      ev(
        "[...document.querySelectorAll('button.line')].find(e=>e.textContent.includes('深色模式')).click()",
      );
    const themeNames = ["森林绿", "暖奶咖", "雾霾蓝", "炭黑"];
    const themeIds = ["forest", "coffee", "blue", "charcoal"];
    const lightColors = ["#31634e", "#845837", "#40668c", "#353538"];
    const darkBg = new Set(),
      darkPaper = new Set(),
      darkAccent = new Set();
    const themeShot = async (name) => {
      if (!process.env.NESTORY_QA_IMAGES) return;
      const shot = await call("Page.captureScreenshot", { format: "png" });
      require("node:fs").writeFileSync(
        join(process.env.NESTORY_QA_IMAGES, "nestory-theme-" + name + ".png"),
        Buffer.from(shot.data, "base64"),
      );
    };
    await toggleDark();
    for (let n = 0; n < themeNames.length; n++) {
      await click(themeNames[n]);
      assert.equal(
        await ev("document.querySelector('.shell').dataset.theme"),
        themeIds[n],
      );
      assert.equal(
        await ev("getComputedStyle(document.documentElement).colorScheme"),
        "dark",
      );
      const p = await palette();
      darkBg.add(p.bg);
      darkPaper.add(p.paper);
      darkAccent.add(p.accent);
      for (const [fg, bg] of [
        ["ink", "paper"],
        ["muted", "paper"],
        ["muted", "soft"],
        ["accent", "soft"],
        ["on-primary", "primary"],
        ["warning", "warning-bg"],
        ["danger-badge", "danger-bg"],
        ["success", "success-bg"],
      ]) {
        assert.ok(
          contrast(p[fg], p[bg]) >= 4.5,
          themeNames[n] + " " + fg + " / " + bg,
        );
      }
      assert.ok(contrast(p["control-border"], p.paper) >= 3);
      await checkWidths("dark profile " + themeNames[n]);
      await ev(
        "document.querySelector('.theme-options').scrollIntoView({block:'center'})",
      );
      await themeShot(themeIds[n] + "-profile");
      await click("总览");
      await themeShot(themeIds[n] + "-overview");
      await click("预算");
      await checkWidths("dark budget " + themeNames[n]);
      await ev("document.querySelector('.expense').click()");
      assert.ok(await ev("document.querySelector('dialog[open]')!==null"));
      const drawerBg = await ev(
        "getComputedStyle(document.querySelector('dialog[open]')).backgroundColor",
      );
      const expectedBg = await ev(
        "getComputedStyle(document.querySelector('.budget-content')).backgroundColor",
      );
      assert.equal(drawerBg, expectedBg);
      await ev("document.querySelector('[aria-label=关闭详情]').click()");
      await themeShot(themeIds[n] + "-budget");
      if (n === 1) {
        await click("资金流水");
        await checkWidths("dark flow");
        await ev("document.querySelector('.flow-list .expense').click()");
        assert.equal(
          await ev(
            "getComputedStyle(document.querySelector('.flow-list dialog[open]')).backgroundColor",
          ),
          expectedBg,
        );
        await ev("document.querySelector('[aria-label=关闭流水详情]').click()");
        await click("记一笔");
        await fill("金额（元）", "-1");
        await click("确认付款");
        await until(() => ev("!!document.querySelector('.sheet .warn')"));
        await ev("document.querySelector('.sheet [aria-label=取消]').click()");
      }
      await click("我的");
      await toggleDark();
      const light = await palette();
      assert.equal(light.bg, "#f6f7f3");
      assert.equal(light.paper, "#fff");
      assert.equal(light.primary, lightColors[n]);
      await toggleDark();
    }
    assert.deepEqual([darkBg.size, darkPaper.size, darkAccent.size], [4, 4, 4]);
    await call("Page.reload");
    await click("我的");
    assert.equal(
      await ev("document.querySelector('.shell.dark').dataset.theme"),
      "charcoal",
    );
    assert.equal(
      await ev(
        "document.querySelector('.theme-options [aria-pressed=true]').textContent.trim()",
      ),
      "炭黑",
    );
    await toggleDark();
    await click("森林绿");
    await ev(
      `window.saved=[];URL.createObjectURL=b=>{saved.push(b);return 'about:blank'};HTMLAnchorElement.prototype.click=()=>{};document.querySelectorAll('.data-panel button')[1].click()`,
    );
    await ev(
      `(()=>{const e=document.querySelector('[accept=".xlsx,.xml"]');const d=new DataTransfer();d.items.add(new File([saved[0]],'新项目.xlsx'));e.files=d.files;e.dispatchEvent(new Event('change'))})()`,
    );
    await click("确认新建项目");
    await until(() => has("新项目"));
    await click("我的");
    await ev(
      `(()=>{const data=JSON.parse(localStorage.getItem("nestory:pages-demo:v1"));data.projects=data.projects.slice(0,1); localStorage.setItem('nestory:personal:v1',JSON.stringify(data));})()`,
    );
    await call("Page.reload");
    await click("打开个人清单");
    await until(() => has("返回演示"));
    await click("我的");
    await checkWidths("personal");
    await ev(
      `window.saved=[];URL.createObjectURL=b=>{saved.push(b);return 'about:blank'};HTMLAnchorElement.prototype.click=()=>{};document.querySelector('.data-panel button').click()`,
    );
    await until(() => has("已发起下载"));
    await ev(
      `(()=>{const e=document.querySelector('[accept=".json"]');const d=new DataTransfer();d.items.add(new File([saved[0]],'backup.json'));e.files=d.files;e.dispatchEvent(new Event('change'))})()`,
    );
    await until(() => has("个人备份预览"));
    await click("取消");
    await click("返回演示");
    await until(() => has("公开演示"));
    assert.deepEqual(errors, []);
    console.log("Pages OK");
    await Promise.race([call("Browser.close"), delay(1500)]);
    return;
  }
  const inputValue = async (selector, value) =>
    ev(
      `(()=>{let e=document.querySelector(${JSON.stringify(selector)});e.value=${JSON.stringify(value)};e.dispatchEvent(new Event('input',{bubbles:true}))})()`,
    );
  await inputValue("input[type=tel]", "13900000001");
  await checkWidths("login");
  await ev(
    `(()=>{const e=document.querySelector('#login-password');e.value='incorrect';e.dispatchEvent(new Event('input',{bubbles:true}));const f=e.form;f.requestSubmit();f.requestSubmit()})()`,
  );
  await until(() => has("手机号或密码不正确"));
  assert.equal(
    await ev(
      "performance.getEntriesByType('resource').filter(x=>x.name.endsWith('/login')).length",
    ),
    1,
  );
  await ev(
    `(()=>{let e=document.querySelector('input[type=password]');e.value='isolated-c1-browser-pass';e.dispatchEvent(new Event('input',{bubbles:true}));})()`,
  );
  await click("登录");
  await until(() => has("保存并登录"));
  await inputValue("[autocomplete=new-password]", "123456");
  await click("保存并登录");
  await click("创建项目");
  await fill("名称", "施工测试");
  await click("确认创建项目");
  await saved();
  await click("预算");
  await until(() => has("暂无费用明细"));
  await checkWidths("empty budget");
  await click("资金流水");
  await until(() => has("暂无流水"));
  await checkWidths("empty flow");
  await click("预算明细");
  await click("添加首个预算分类");
  await fill("名称", "测试账务分类");
  await click("确认分类");
  await saved();
  await click("新增费用");
  await fill("名称", "测试凭证费用");
  await ev(
    "(()=>{const e=document.querySelectorAll('.sheet input[inputmode=decimal]')[2];e.value='100';e.dispatchEvent(new Event('input',{bubbles:true}))})()",
  );
  await click("确认新增费用");
  await saved();
  await click("记一笔");
  await fill("金额（元）", "10");
  const proofBytes =
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a+qsAAAAASUVORK5CYII=";
  await ev(
    `(()=>{const input=document.querySelector('.sheet input[type=file]'), d=new DataTransfer();d.items.add(new File([Uint8Array.from(atob(${JSON.stringify(proofBytes)}),v=>v.charCodeAt(0))],'proof.png',{type:'image/png'}));input.files=d.files;input.dispatchEvent(new Event('change',{bubbles:true}));})()`,
  );
  await until(() => ev("!document.querySelector('.sheet .primary').disabled"));
  await click("确认付款");
  await saved();
  await click("资金流水");
  await ev("document.querySelector('.flow-row .expense').click()");
  assert.equal(
    await ev(
      "(async()=>{const r=await fetch(document.querySelector('.flow-list dialog a').href);return btoa(String.fromCharCode(...new Uint8Array(await r.arrayBuffer())))})()",
    ),
    proofBytes,
  );
  await ev("document.querySelector('[aria-label=关闭流水详情]').click()");
  await ev("document.querySelector('.flow-row .dots').click()");
  assert.ok(await ev("!!document.querySelector('.flow-list dialog a[rel]')"));
  await ev("document.querySelector('.flow-list dialog .void-action').click()");
  await fill("原因", "隔离测试作废");
  await click("确认作废");
  await saved();
  await until(() => has("已作废"));
  await click("总览");
  // Old service still running after the phone migration: don't call its email-based SQL.
  await ev(`(() => {
    const original=window.fetch;
    window.memberRequests=0;
    window.restoreService=()=>{window.fetch=original;window.dispatchEvent(new Event("focus"))};
    window.fetch=async (url,options)=>{
      if(String(url).endsWith("/members"))window.memberRequests++;
      const r=await original(url,options);
      if(!String(url).endsWith("/session"))return r;
      const session=await r.json();
      delete session.phone;
      return Response.json(session);
    };
    window.dispatchEvent(new Event("focus"));
  })()`);
  await delay(350);
  await click("我的");
  await until(() => has("服务端需要更新"));
  assert.equal(await ev("window.memberRequests"), 0);
  assert.equal(await has("邀请成员"), false);
  await checkWidths("legacy session");
  await click("总览");
  await ev("window.restoreService()");
  await delay(350);
  // Reproduce a legacy server returning a project object in place of members.
  await ev(`(() => {
    const original=window.fetch;
    let count=0;
    window.fetch=(url,options)=>{
      if(String(url).endsWith('/members')){
        if(count++===0)return Promise.resolve(Response.json({name:'旧版',revision:1,expenses:[]}));
        if(count===2)return Promise.resolve(Response.json([{}]));
        window.fetch=original;
      }
      return original(url,options);
    };
  })()`);
  await click("我的");
  for (let i = 0; i < 2; i++) {
    await until(() => has("成员数据格式异常"));
    assert.equal(await has("待接受"), false);
    assert.equal(await has("调整权限"), false);
    assert.equal(await has("邀请成员"), false);
    await click("重试加载成员");
  }
  await until(() => has("暂无其他成员"));
  assert.equal(await has("撤销邀请"), false);
  await until(() => has("数据管理"));
  await checkWidths("profile");
  await ev(
    `window.backups=[];URL.createObjectURL=b=>{backups.push(b);return "about:blank"};HTMLAnchorElement.prototype.click=()=>{};document.querySelector(".data-panel button").click()`,
  );
  await until(() => has("已发起下载"));
  assert.equal(await ev("backups[0].slice(0,15).text()"), "SQLite format 3");
  await ev("document.querySelector('[aria-label=编辑昵称]').click()");
  await click("取消");
  await click("查看总览");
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
  await call("Network.emulateNetworkConditions", {
    offline: true,
    latency: 0,
    downloadThroughput: 0,
    uploadThroughput: 0,
  });
  await click("保存");
  await until(() => ev('!!document.querySelector(".sheet .warn")'));
  assert.equal(
    await ev('document.querySelector(".sheet textarea").value'),
    "现场测试日志",
  );
  await call("Network.emulateNetworkConditions", {
    offline: false,
    latency: 0,
    downloadThroughput: -1,
    uploadThroughput: -1,
  });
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
  await click("我的");
  await click("退出登录");
  await until(() => has("欢迎回家"));
  await click("注册账号");
  await checkWidths("registration");
  await inputValue("input[type=tel]", "13900000002");
  assert.equal(await has("999999"), false);
  assert.equal(await has("发送验证码"), false);
  assert.equal(
    await ev("document.querySelector('[autocomplete=one-time-code]').value"),
    "",
  );
  await inputValue("[autocomplete=one-time-code]", "999999");
  await inputValue("#login-password", "test-account-password");
  await click("确认注册");
  await until(() => has("设置成功"));
  await inputValue("input[type=tel]", "13900000001");
  await inputValue("#login-password", "123456");
  await click("登录");
  await click("我的");
  await until(() => has("成员与权限"));
  await inputValue("input[type=tel]", "13900000002");
  await click("邀请成员");
  await until(() => has("待接受"));
  assert.equal(await ev(`document.body.innerText.split("待接受").length-1`), 1);
  assert.ok(await has("13900000002"));
  await click("退出登录");
  await click("忘记密码");
  await until(() => has("发送验证码"));
  await click("返回登录");
  await inputValue("input[type=tel]", "13900000002");
  await inputValue("#login-password", "test-account-password");
  await click("登录");
  await click("接受邀请");
  await until(() => has("测试阶段"));
  assert.equal(await has("新增阶段"), false);
  await click("我的");
  await checkWidths("viewer");
  assert.equal(await has("数据管理"), false);
  await click("退出登录");
  await until(() => has("欢迎回家"));
  assert.deepEqual(errors, []);
  console.log(
    "C06 OK: empty, mandatory inspection, offline retry, log, remediation, reload, return, 375/390/430/1350 widths",
  );
  await Promise.race([call("Browser.close"), delay(1500)]);
}
Promise.race([
  main(),
  new Promise((_, reject) =>
    setTimeout(() => reject(Error("Browser timeout")), 100000).unref(),
  ),
])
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
