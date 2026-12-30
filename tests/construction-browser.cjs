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
  const lan = !pages && process.env.NESTORY_TEST_LAN === "1";
  const host = lan
    ? (await import("../lan.mjs")).lanConfig(port, {}).address
    : "127.0.0.1";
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
    : child(process.execPath, ["server.mjs", ...(lan ? ["--lan"] : [])], {
        ...process.env,
        PORT: String(port),
        NESTORY_DIR: join(root, "data"),
        NESTORY_BACKUP_DIR: "",
        NODE_ENV: "test",
        NESTORY_SMS_URL: "",
        NESTORY_ORIGIN: lan ? "" : "http://127.0.0.1:" + port,
        NESTORY_LAN_HOST: lan ? host : "",
      });
  await until(async () => (await fetch(`http://${host}:${port}`)).ok);
  const testUrl = `http://${host}:${port}` + (pages ? "/nestory/" : "/");
  browser = child(edge, [
    "--headless=new",
    "--disable-gpu",
    "--no-first-run",
    "--no-default-browser-check",
    ...(lan ? ["--no-proxy-server"] : []),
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
  const openProfile = async (label) => {
    const selector = JSON.stringify('.profile-row[aria-label="' + label + '"]');
    await until(() => ev("!!document.querySelector(" + selector + ")"));
    await ev("document.querySelector(" + selector + ").click()");
    await until(() => ev('document.querySelector(".profile-drawer[open]")?.ariaLabel === ' + JSON.stringify(label)));
  };
  const backProfile = async () => {
    await ev('document.querySelector(".profile-drawer [aria-label=返回]").click()');
    await until(() => ev('!document.querySelector(".profile-drawer[open]")'));
  };
  const fill = async (label, value) => {
    const sel = JSON.stringify(label);
    await ev(
      `(()=>{const l=[...document.querySelectorAll('.sheet:not(dialog) label')].find(x=>x.firstChild.textContent.trim()===${sel});const e=l.querySelector('input,select,textarea');e.value=${JSON.stringify(value)};e.dispatchEvent(new Event(e.tagName==='SELECT'?'change':'input',{bubbles:true}));})()`,
    );
  };
  const saved = () => until(() => ev('!document.querySelector(".mask")'));
  await call("Page.enable");
  await call("Runtime.enable");

  if (!pages) {
    if (lan) await call("Page.navigate", { url: testUrl });
    try {
      await until(() => ev('!!document.querySelector("input[type=password]")'));
    } catch (error) {
      if (lan)
        console.error(
          "LAN browser startup diagnostic:",
          await ev(
            "({url: location.href, text: document.body?.innerText?.slice(0, 300), secure: isSecureContext})",
          ),
          errors,
        );
      throw error;
    }
  }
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
      if (await ev('!!document.querySelector(".profile-drawer[open]")')) {
        assert.ok(await ev('(()=>{const d=document.querySelector(".profile-drawer"),b=d.querySelector(".drawer-body");return b.scrollWidth<=b.clientWidth && (innerWidth<=800?d.clientWidth===innerWidth:d.clientWidth<innerWidth && d.getBoundingClientRect().right===innerWidth)})()'),label + " panel " + width);
      }
      if (label === "overview budget summary") {
        if(process.env.NESTORY_HOME_IMAGES){
          const shot = await call("Page.captureScreenshot",{format:"png"});
          require("node:fs").writeFileSync(join(process.env.NESTORY_HOME_IMAGES,"home-"+width+".png"),Buffer.from(shot.data,"base64"));
        }
        assert.equal(await ev("Array.from(document.querySelectorAll('.home-recent .recent-flow')).filter(x=>x.offsetWidth).length"),width<=800?3:5);
        assert.equal(await ev("getComputedStyle(document.querySelector('.home-numbers')).gridTemplateColumns.split(' ').length"),width<=800?2:4);
        assert.equal(await ev("Array.from(document.querySelectorAll('.quick>button')).filter(x=>x.offsetWidth).length"),width<=800?4:6);
      }
      if (label === "space form") {
        assert.ok(await ev(`[...document.querySelectorAll(".sheet input, .sheet button")].every(el=>{
          const r=el.getBoundingClientRect();
          return el.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2))
        })`), "space form hit targets " + width);
      }
      if (label==="construction log" && width<=800) {
        assert.ok(await ev(`document.querySelector(".detail-actions").getBoundingClientRect().bottom<=document.querySelector("header nav").getBoundingClientRect().top+1`),"detail action clearance");
      }
      if (process.env.NESTORY_WORK_IMAGES && label.startsWith("construction")) {
        const shot = await call("Page.captureScreenshot", {format:"png"});
        require("node:fs").writeFileSync(join(process.env.NESTORY_WORK_IMAGES,label.replaceAll(" ","-") + width + ".png"), Buffer.from(shot.data,"base64"));
      }
      if (process.env.NESTORY_PROFILE_IMAGES && ["profile","space form","space list","invite","dark profile 森林绿"].includes(label)) {
        const shot = await call("Page.captureScreenshot", {format:"png"});
        require("node:fs").writeFileSync(join(process.env.NESTORY_PROFILE_IMAGES,label + width + ".png"),Buffer.from(shot.data,"base64"));
      }
    }
  }
  async function checkModalScroll() {
    await click("我的");
    const layout = () => ev(`(() => {
      const rect = document.querySelector('header .wrap').getBoundingClientRect();
      const nav = document.querySelector('header nav').getBoundingClientRect();
      return {left: rect.left, width: rect.width, bodyWidth: document.body.clientWidth, navLeft: nav.left, navWidth: nav.width, y: scrollY};
    })()`);
    const locked = () => ev("getComputedStyle(document.documentElement).overflowY === 'hidden'");
    for (const width of [375, 390, 430, 1350]) {
      for (const tall of [false, true]) {
        await call("Emulation.setDeviceMetricsOverride", {
          width, height: tall ? 820 : 1500, deviceScaleFactor: 1, mobile: false,
        });
        await ev(`document.querySelector('main').style.minHeight = '${tall ? "1800px" : ""}'; window.scrollTo(0, ${tall ? 120 : 0})`);
        await delay(80);
        assert.equal(await ev("document.documentElement.scrollHeight > innerHeight"), tall);
        if (tall) assert.equal(await ev("scrollY"), 120);
        const before = await layout();
        assert.equal(await locked(), false);
        await openProfile("空间管理");
        assert.equal(await locked(), true);
        assert.deepEqual(await layout(), before, `drawer open ${width}, tall=${tall}`);
        const drawerBounds = await ev(`(() => {
          const d = document.querySelector('.profile-drawer[open]'), b = d.querySelector('.drawer-body');
          return {right:d.getBoundingClientRect().right, inner:innerWidth, panel:d.clientWidth, scroll:b.scrollWidth, content:b.clientWidth};
        })()`);
        assert.ok(drawerBounds.scroll <= drawerBounds.content && drawerBounds.right === drawerBounds.inner && (width<=800 ? drawerBounds.panel===width : drawerBounds.panel<width), `drawer fits ${width}: ${JSON.stringify(drawerBounds)}`);
        if (width === 1350 && tall) {
          await call("Input.dispatchMouseEvent", {type: "mouseWheel", x: 20, y: 200, deltaX: 0, deltaY: 150});
          await delay(120);
          assert.deepEqual(await layout(), before, "backdrop wheel must not scroll page");
        }
        await click("新增空间");
        assert.equal(await locked(), true);
        assert.deepEqual(await layout(), before, `nested form open ${width}`);
        await ev('document.querySelector(".sheet [aria-label=取消]").click()');
        await saved();
        assert.equal(await locked(), true, "outer drawer must keep the lock");
        await backProfile();
        assert.equal(await locked(), false);
        assert.deepEqual(await layout(), before, `drawer closed ${width}`);
        await openProfile("空间管理");
        await backProfile();
        assert.deepEqual(await layout(), before, `reopened drawer ${width}`);
        if (width === 1350 && tall) {
          console.log("Reserved desktop scrollbar gutter:", width - before.bodyWidth, "px");
          await call("Input.dispatchMouseEvent", {type: "mouseWheel", x: 20, y: 200, deltaX: 0, deltaY: 150});
          await until(async () => (await ev("scrollY")) > before.y);
        }
      }
    }
    await ev("document.querySelector('main').style.minHeight = ''; window.scrollTo(0, 0)");
    await click("采购");
    const before = await layout();
    await click("新增采购");
    assert.equal(await locked(), true);
    assert.deepEqual(await layout(), before, "standalone form open");
    await ev('document.querySelector(".sheet [aria-label=取消]").click()');
    await saved();
    assert.equal(await locked(), false);
    assert.deepEqual(await layout(), before, "standalone form closed");
    console.log("UI01 OK: short/long pages, repeated drawer and nested form, 375/390/430/1350 widths");
  }
  async function checkTimeline() {
    await click("施工");
    await ev(`(() => {
      const key = "nestory:pages-demo:v1", data = JSON.parse(localStorage.getItem(key));
      const p = data.projects[0];
      p.construction.stages = ["拆改","水电","泥瓦","木工","油漆施工","主材及设备安装","定制柜安装","家具家电进场","收尾及竣工验收"].map((name,n)=>({
        id:"s"+n, name, order:n, status:n<4?"completed":n===4?"active":"planned",
        start:null,end:null,actualStart:null,actualEnd:n<4?"2026-12-25":null,
        progress:n<4?100:n===4?null:0,owner:n===4?"测试负责人":"",space:null,note:"",required:false
      }));
      localStorage.setItem(key,JSON.stringify(data));
    })()`);
    await call("Page.reload");
    await until(()=>has("公开演示"));
    await click("施工");
    await until(()=>has("填写进度"));
    assert.ok(await has("待补全"));
    assert.equal(await ev('document.querySelectorAll(".construction-stage").length'),5);
    await checkWidths("construction overview");
    for(const theme of ["forest","coffee","blue","charcoal"]){
      await ev(`document.querySelector('.shell').classList.add('dark');document.querySelector('.shell').dataset.theme=${JSON.stringify(theme)}`);
      await checkWidths("construction dark "+theme);
    }
    await ev("document.querySelector('.shell').classList.remove('dark');document.querySelector('.shell').dataset.theme='forest'");
    await click("填写进度");
    await fill("实际进度 (%)","63");
    await click("保存");
    await saved();
    assert.ok(await ev('document.querySelector(".active .percent").textContent.trim()==="63%"'));
    await ev('document.querySelector(".group-toggle").click()');
    assert.equal(await ev('document.querySelectorAll(".construction-stage").length'),9);
    await ev('window.scrollTo(0,250)');
    const y=await ev("window.scrollY");
    await ev('document.querySelector(".active .construction-stage").click()');
    await click("返回阶段");
    assert.equal(await ev("window.scrollY"),y);
    assert.equal(await ev('document.querySelectorAll(".construction-stage").length'),9);
    await click("筛选");
    await ev('const owner=document.querySelector("dialog[open] label:last-of-type select");owner.selectedIndex=1;owner.dispatchEvent(new Event("change"))');
    await click("查看结果");
    assert.equal(await ev('document.querySelectorAll(".construction-stage").length'),1);
    await click("重置");
  }
  async function checkCategoryPicker() {
    const field = "document.querySelector('.purchase-list .selectors select')";
    if (!(await ev("CSS.supports('appearance', 'base-select')"))) return;
    const press = async (key, windowsVirtualKeyCode) => {
      for (const type of ["keyDown", "keyUp"])
        await call("Input.dispatchKeyEvent", { type, key, windowsVirtualKeyCode });
    };
    for (const width of [375, 1350]) {
      await call("Emulation.setDeviceMetricsOverride", {
        width, height: 820, deviceScaleFactor: 1, mobile: false,
      });
      await delay(100);
      const touch = width === 375;
      await call("Emulation.setTouchEmulationEnabled", { enabled: touch });
      if (touch) await click("筛选");
      const point = await ev(`(() => {
        const r = ${field}.getBoundingClientRect();
        return {x: r.x + 16, y: r.y + 16};
      })()`);
      if (touch) {
        await call("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [point] });
        await call("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      } else {
        for (const type of ["mousePressed", "mouseReleased"])
          await call("Input.dispatchMouseEvent", { type, ...point, button: "left", clickCount: 1 });
      }
      await until(() => ev(field + ".matches(':open')"));
      assert.equal(await ev(`getComputedStyle(${field}).appearance`), "base-select");
      if (touch) await press("Escape", 27);
      else {
        await press("ArrowDown", 40);
        await press("Enter", 13);
      }
      await until(() => ev("!" + field + ".matches(':open')"));
      assert.equal(await ev(field + ".selectedIndex"), touch ? 0 : 1);
      if (!touch) await click("重置");
    }
  }
  async function checkPurchaseParameters() {
    const set = (label, value) =>
      ev(`(()=>{const e=document.querySelector('[aria-label="${label}"]');e.value=${JSON.stringify(value)};e.dispatchEvent(new Event('input',{bubbles:true}));})()`);
    const remove = (i) =>
      ev(`document.querySelector('[aria-label="删除参数 ${i}"]').click()`);
    await click("采购");
    const name = pages ? "客厅窗帘" : "参数测试采购";
    const openPurchase = async () => {
      const selector = `'.purchase-list .expense .name[title="${name}"]'`;
      await until(() => ev(`!!document.querySelector(${selector})?.offsetWidth`));
      await ev(`document.querySelector(${selector}).closest('button').click()`);
    };
    if (!pages) {
      await click("新增采购");
      await fill("采购名称", name);
      await click("保存");
      await saved();
    }
    if (pages) await checkCategoryPicker();
    await checkWidths("purchase list");
    if (pages) {
      assert.ok(await ev(String.raw`/\d{4}\.\d{2}\.\d{2}/.test(document.querySelector('.purchase-list .expense').innerText)`));
      assert.ok(await ev(`(() => {
        const head = getComputedStyle(document.querySelector('.purchase-list .columns'));
        return parseFloat(head.fontSize) >= 15 && Number(head.fontWeight) >= 700;
      })()`));
    }
    await openPurchase();
    if (pages) await until(() => has("棉麻"));
    await click("添加方案");
    await fill("方案名称", "参数测试方案");
    await fill("含费总价（元）", "500");
    await set("参数名称 1", "面料");
    await click("保存");
    await until(() => has("第 1 个参数请填写完整"));
    await set("参数内容 1", "实木");
    await click("添加参数");
    await set("参数名称 2", " 面料 ");
    await set("参数内容 2", "重复");
    await click("保存");
    await until(() => has("参数名称重复"));
    await set("参数名称 2", "规格");
    await set("参数内容 2", "A=B");
    await click("添加参数");
    await set("参数名称 3", "删除项");
    await remove(3);
    await click("添加参数");
    await fill("优缺点与考量", "按米收费，可选款式多");
    await checkWidths("purchase parameters");
    for (const width of [375, 390, 430, 1350]) {
      await call("Emulation.setDeviceMetricsOverride", {
        width, height: 820, deviceScaleFactor: 1, mobile: false,
      });
      await delay(80);
      assert.ok(await ev(`[...document.querySelectorAll('.parameter-row')].every(r=>r.scrollWidth<=r.clientWidth)`));
    }
    if (!pages) {
      // One conflict, then a successful write followed by an unavailable read.
      await ev(`(() => {
        const request = window.fetch;
        let conflict = true, failRead = false;
        window.offerWrites = 0;
        window.fetch = async (url, init) => {
          if (String(url).endsWith('/offers') && init?.method === 'POST') {
            if (conflict) {
              conflict = false;
              const other = await request(String(url).split('/purchases/')[0] + '/spaces', {
                ...init, headers:{...init.headers, 'Idempotency-Key': crypto.randomUUID()},
                body: JSON.stringify({name:'并发新增空间'})
              });
              if (!other.ok) throw Error('fixture write failed');
              const stale = await request(url, init);
              window.conflictStatus = stale.status;
              return stale;
            }
            window.offerWrites++;
            const response = await request(url, init);
            failRead = response.ok && window.offerWrites === 1;
            return response;
          }
          if (failRead && init?.method === 'GET') {
            failRead = false;
            throw new TypeError('offline');
          }
          return request(url, init);
        };
      })()`);
      await click("保存");
      await until(() => has("刷新并保留输入"));
      assert.equal(await ev("window.conflictStatus"), 412);
      await click("刷新并保留输入");
      await until(() => has("原输入已保留"));
      assert.equal(await ev(`document.querySelector('[aria-label="参数内容 2"]').value`), "A=B");
      assert.ok(await ev("[...document.querySelectorAll('.sheet input')].some(e=>e.value==='500')"));
    }
    await ev("document.querySelector('.sheet .primary').click();document.querySelector('.sheet .primary').click()");
    if (!pages) {
      await until(() => has("无需再次提交"));
      await click("重新加载");
      await until(() => has("按米收费，可选款式多"));
      assert.equal(await ev("window.offerWrites"), 1);
    }
    await saved();
    await until(() => has("按米收费，可选款式多"));
    assert.ok(await has("A=B"));
    assert.ok(!(await has("删除项")));
    assert.equal(await ev("[...document.querySelectorAll('.matrix thead th')].filter(x=>x.textContent.includes('参数测试方案')).length"), 1);
    if (pages) assert.ok(await has("棉麻"));
    await click("添加方案");
    await set("参数名称 1", "取消项");
    await ev("document.querySelector('[aria-label=取消]').click()");
    await click("添加方案");
    assert.equal(await ev("document.querySelector('[aria-label=\"参数名称 1\"]').value"), "");
    await fill("方案名称", "无参数方案");
    await remove(1);
    await click("保存");
    await saved();
    await click("‹ 返回清单");
    await openPurchase();
    await until(() => has("无参数方案"));
    await call("Page.reload");
    await click("采购");
    await openPurchase();
    await until(() => has("A=B"));
    await click("选定方案");
    await fill("原因", "测试采购进度");
    await click("保存");
    await saved();
    await click("确认下单");
    await click("确认更新");
    await saved();
    await until(() => has("确认到货"));
    await call("Page.reload");
    await click("采购");
    await openPurchase();
    await until(() => has("确认到货"));
    await checkWidths("purchase progress");
    assert.deepEqual(errors, []);
    console.log("CMP01–03 OK: add/remove, optional, validation, duplicate submit, old parameters (Pages), reload, 375/390/430/1350 widths");
    await Promise.race([call("Browser.close"), delay(1500)]);
  }
  if (pages) {
    if (process.env.NESTORY_TEST_HOME === "1") {
      await until(() => has("采购概况"));
      const fixture = async (change) => {
        await ev("(()=>{const k='nestory:pages-demo:v1',data=JSON.parse(localStorage.getItem(k)),p=data.projects[0];"+change+";localStorage.setItem(k,JSON.stringify(data))})()");
        await call("Page.reload");
        await until(() => has("采购概况"));
      };
      await fixture("p.plans=Array.from({length:5},(_,i)=>({...p.plans[0],id:'plan'+i,day:'2020-01-0'+(5-i)}));p.purchases[0].deadline='2020-01-01'");
      const countTasks = () => ev("document.querySelectorAll('.home-tasks .line').length");
      const checkHomeLayout = async () => {
        for (const width of [375, 390, 430, 801, 1350]) {
          await call("Emulation.setDeviceMetricsOverride", {
            width, height: 820, deviceScaleFactor: 1, mobile: false,
          });
          await delay(80);
          const layout = await ev(`(() => {
            const sections = [".hero", ".home-tasks", ".home-money", ".quick", ".home-purchases", ".home-recent"]
              .map(selector => document.querySelector(".overview " + selector))
              .filter(Boolean).map(section => section.getBoundingClientRect());
            return {
              stacked: sections.every((rect, i) => Math.abs(rect.left-sections[0].left)<1 && Math.abs(rect.width-sections[0].width)<1 && (!i || rect.top>sections[i-1].bottom)),
              columns: getComputedStyle(document.querySelector(".purchase-counts")).gridTemplateColumns.split(" ").length,
              overflow: document.documentElement.scrollWidth>innerWidth
            };
          })()`);
          assert.equal(layout.overflow, false, "overview overflow " + width);
          assert.ok(layout.stacked, "overview section order and width " + width);
          assert.equal(layout.columns, width > 800 ? 8 : 4, "purchase columns " + width);
        }
      };
      assert.equal(await countTasks(),3);
      await checkHomeLayout();
      assert.ok(await ev("document.querySelector('.home-tasks .line').innerText.includes('已逾期 2020-01-01')"));
      await ev("document.querySelector('.home-tasks [aria-expanded]').click()");
      assert.ok(await countTasks()>=6);
      await checkHomeLayout();
      await ev("document.querySelector('.home-tasks [aria-expanded]').click()");
      assert.equal(await countTasks(),3);
      await ev("document.querySelector('.home-tasks [aria-expanded]').click()");
      await ev("[...document.querySelectorAll('.home-tasks .line')].find(b=>b.innerText.includes('最晚下单')).click()");
      await until(()=>has("返回清单"));
      await click("总览");
      assert.equal(await countTasks(),3);
      for (const count of [3, 2, 1]) {
        await fixture("p.plans=p.plans.slice(0,"+count+");p.purchases[0].deadline=''");
        assert.equal(await countTasks(), count);
        await checkHomeLayout();
      }
      await fixture("p.plans=[];p.purchases=[];p.offers=[];p.entries=[];p.construction.inspections=[];p.construction.issues=[]");
      await until(()=>has("暂无待处理事项"));
      await checkHomeLayout();
      await checkWidths("overview empty");
      await fixture("p.permission={role:'viewer',finance:true}");
      assert.equal(await ev("!!document.querySelector('.overview .quick')"),false);
      assert.deepEqual(errors,[]);
      console.log("H02, H04 OK");
      await Promise.race([call("Browser.close"),delay(1500)]);
      return;
    }
    if (process.env.NESTORY_TEST_MODAL_SCROLL === "1") {
      await checkModalScroll();
      await Promise.race([call("Browser.close"), delay(1500)]);
      return;
    }
    await checkTimeline();
    if (process.env.NESTORY_TEST_PARAMETERS === "1") {
      await checkPurchaseParameters();
      return;
    }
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
        "[...document.querySelectorAll('.budget-metrics .stats button b, .home-numbers button:not(:first-child) b')].map(e=>e.textContent.trim())",
      );
    const metricLabels = () =>
      ev(
        "[...document.querySelectorAll('.budget-metrics .stats button, .home-numbers button:not(:first-child)')].map(e=>e.textContent.replace(e.querySelector('b').textContent,'').trim())",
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
          "document.querySelector('.budget-metrics .row strong, .home-numbers button:first-child span').firstChild.textContent.trim()",
        ),
        "剩余预算",
      );
    };
    await checkSummary();
    await checkWidths("overview budget summary");
    assert.equal(await ev("document.querySelector('.home-numbers em').innerText"),"预计超支");
    await ev("document.querySelector('.purchase-counts button:nth-child(2)').click()");
    await until(()=>ev("document.querySelector('[aria-label=状态筛选] [aria-pressed=true]')?.textContent.includes('待选购')"));
    await click("总览");
    await click("施工记录");
    await until(()=>ev("!!document.querySelector('.construction-form,dialog[aria-label=选择施工阶段][open]')"));
    await ev("document.querySelector('.construction-form [aria-label=取消],dialog[aria-label=选择施工阶段] [aria-label=关闭]')?.click()");
    await click("总览");
    await click("新增采购");
    await until(()=>ev("!!document.querySelector('.mask')"));
    await ev("document.querySelector('.mask [aria-label=取消]').click()");
    await saved();
    await click("总览");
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
          "document.querySelectorAll('.budget-metrics .stats button, .home-numbers button:not(:first-child)')[" +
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
    assert.ok(await has("+¥1.00"));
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
    const systemColor = (value) => call("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-color-scheme", value }],
    });
    const isDark = () => ev("document.querySelector('.shell').classList.contains('dark')");
    const themeNames = ["森林绿", "暖奶咖", "雾霾蓝", "石墨黑"];
    const themeIds = ["forest", "coffee", "blue", "charcoal"];
    const lightColors = ["#31634e", "#946849", "#486d91", "#353538"];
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
    await openProfile("外观与显示");
    assert.equal(await ev("document.querySelector('.mode-options [aria-pressed=true]').textContent.trim()"), "跟随系统");
    assert.equal(await ev("document.querySelector('.shell').dataset.theme"), "forest");
    await systemColor("dark");
    await until(isDark);
    await systemColor("light");
    await until(async () => !(await isDark()));
    await ev("window.originalSetItem = Storage.prototype.setItem; Storage.prototype.setItem = () => {throw new Error('storage unavailable')}");
    await click("深色");
    assert.ok(await has("浏览器未能保存偏好"));
    await ev("Storage.prototype.setItem = window.originalSetItem");
    await click("深色");
    await click("深色");
    const lightBg = ["#f6f7f3", "#faf7f3", "#f3f6fa", "#f5f5f7"];
    const semantic = new Set();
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
      await backProfile();
      await click("总览");
      await checkWidths("dark overview " + themeNames[n]);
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
      await openProfile("外观与显示");
      await click("浅色");
      const light = await palette();
      assert.equal(light.bg, lightBg[n]);
      for (const [fg, bg] of [["ink","paper"], ["muted","soft"], ["accent","soft"], ["on-primary","primary"]])
        assert.ok(contrast(light[fg], light[bg]) >= 4.5, themeNames[n] + " light " + fg);
      semantic.add([p.success, p.warning, p["danger-badge"], light.success, light.warning, light["danger-badge"]].join());
      await checkWidths("light profile " + themeNames[n]);
      assert.equal(light.primary, lightColors[n]);
      await click("深色");
    }
    assert.equal(semantic.size, 1);
    assert.deepEqual([darkBg.size, darkPaper.size, darkAccent.size], [4, 4, 4]);
    await call("Page.reload");
    await click("我的");
    await openProfile("外观与显示");
    assert.equal(
      await ev("document.querySelector('.shell.dark').dataset.theme"),
      "charcoal",
    );
    assert.equal(
      await ev(
        "document.querySelector('.theme-options [aria-pressed=true]').textContent.trim()",
      ),
      "石墨黑",
    );
    await click("浅色");
    await systemColor("dark");
    await call("Page.reload");
    await click("我的");
    await openProfile("外观与显示");
    assert.equal(await isDark(), false);
    await click("跟随系统");
    await until(isDark);
    assert.equal(await ev("localStorage.getItem('dark')"), null);
    await systemColor("light");
    await until(async () => !(await isDark()));
    await click("森林绿");
    await backProfile();
    await openProfile("预算表导入导出");
    await ev(
      `window.saved=[];URL.createObjectURL=b=>{saved.push(b);return 'about:blank'};HTMLAnchorElement.prototype.click=()=>{};document.querySelector('.data-panel button').click()`,
    );
    await ev(
      `(()=>{const e=document.querySelector('[accept=".xlsx,.xml"]');const d=new DataTransfer();d.items.add(new File([saved[0]],'新项目.xlsx'));e.files=d.files;e.dispatchEvent(new Event('change'))})()`,
    );
    await click("确认新建项目");
    await until(() => has("新项目"));
    await click("我的");
    await click("切换项目");
    await ev('document.querySelector(".profile-drawer .line:not(:disabled)").click()');
    await until(() => ev('!document.querySelector(".profile-drawer") && !document.querySelector(".profile-project h2").textContent.includes("新项目")'));
    await ev(
      `(()=>{const data=JSON.parse(localStorage.getItem("nestory:pages-demo:v1"));data.projects=data.projects.slice(0,1); localStorage.setItem('nestory:personal:v1',JSON.stringify(data));})()`,
    );
    await call("Page.reload");
    await click("打开个人清单");
    await until(() => has("返回演示"));
    await click("我的");
    await checkWidths("personal");
    await openProfile("备份与恢复");
    await ev(
      `window.saved=[];URL.createObjectURL=b=>{saved.push(b);return 'about:blank'};HTMLAnchorElement.prototype.click=()=>{};document.querySelector('.data-panel button').click()`,
    );
    await until(() => has("已发起下载"));
    await ev(
      `(()=>{const e=document.querySelector('[accept=".json"]');const d=new DataTransfer();d.items.add(new File([saved[0]],'backup.json'));e.files=d.files;e.dispatchEvent(new Event('change'))})()`,
    );
    await until(() => has("个人备份预览"));
    await click("取消");
    await backProfile();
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
  if (lan) assert.equal(await ev("window.isSecureContext"), false);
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
  if (process.env.NESTORY_TEST_MODAL_SCROLL === "1") {
    await checkModalScroll();
    await Promise.race([call("Browser.close"), delay(1500)]);
    return;
  }
  if (process.env.NESTORY_TEST_PARAMETERS === "1") {
    await checkPurchaseParameters();
    return;
  }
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
  const openHistory = async () => {
    await ev("document.querySelector('.budget-more summary').click()");
    await click("补录付款");
  };
  await openHistory();
  await checkWidths("history form");
  await fill("金额（元）", "5");
  await fill("统计截止日", "");
  assert.equal(await ev("document.querySelector('.sheet input[type=date]').checkValidity()"), false);
  await ev("document.querySelector('.sheet [aria-label=取消]').click()");
  await saved();
  await openHistory();
  await fill("金额（元）", "5");
  await fill("统计截止日", "2026-01-01");
  await ev("(()=>{const f=document.querySelector('.sheet');f.requestSubmit();f.requestSubmit()})()");
  await saved();
  await click("总览");
  await until(() => ev("document.querySelector('.recent-flow-info')?.innerText.includes('· 付款')"));
  assert.equal(await ev("document.querySelector('.recent-flow-amount').innerText"), "−¥5.00");
  assert.equal(await ev("document.querySelector('.recent-flow-info').innerText.includes('已入账')"), false);
  await checkWidths("history overview");
  await ev("document.querySelector('.recent-flow').click()");
  await until(() => ev("document.querySelectorAll('.flow-row').length===1"));
  assert.ok(await ev("document.querySelector('.flow-row .flow-kind').innerText === '付款'"));
  assert.equal(await ev("document.querySelector('.flow-row .badge')"), null);
  await until(() => ev("!!document.querySelector('.flow-list dialog[open]')"));
  await ev("document.querySelector('[aria-label=关闭流水详情]').click()");
  const selectFlow = async (label, value) =>
    ev(`(()=>{const s=document.querySelector('[aria-label="'+${JSON.stringify(label)}+'"]');s.value=${JSON.stringify(value)};s.dispatchEvent(new Event('change',{bubbles:true}))})()`);
  assert.deepEqual(
    await ev("Array.from(document.querySelector('[aria-label=流水类型筛选]').options, o => o.text)"),
    ["全部类型", "付款", "退款"],
  );
  await selectFlow("流水类型筛选", "付款");
  assert.equal(await ev("document.querySelectorAll('.flow-row').length"), 1);
  await checkWidths("history flow");
  await ev("document.querySelector('.flow-row .expense').click()");
  const flowDetail = () => ev("document.querySelector('.flow-list dialog').innerText");
  assert.match(await flowDetail(), /付款金额[\s\S]*历史补录[\s\S]*统计截止日[\s\S]*2026\.01\.01/);
  await checkWidths("opening detail");
  await ev("[...document.querySelectorAll('.flow-list dialog button')].find(b => b.textContent.trim() === '退款').click()");
  assert.ok(await ev("document.querySelectorAll('.sheet select')[1].value"));
  await fill("金额（元）", "1");
  await click("确认退款");
  await saved();
  await selectFlow("流水类型筛选", "退款");
  await until(() => ev("document.querySelector('.flow-row b')?.innerText === '+¥1.00'"));
  assert.equal(await ev("document.querySelectorAll('.flow-row').length"), 1);
  await click("预算明细");
  await ev("document.querySelector('.expense').click()");
  assert.equal(await ev("document.querySelector('.expense-list dialog').innerText.includes('历史补录')"), false);
  assert.ok(await ev("[...document.querySelectorAll('.expense-list dialog .record')].some(x=>x.innerText.includes('付款') && x.innerText.includes('−¥5.00'))"));
  assert.ok(await has("−¥5.00"));
  await ev("document.querySelector('.expense-list dialog button[aria-label]')?.click()");
  await until(() => ev("!document.querySelector('.expense-list dialog[open]')"));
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
  await selectFlow("流水分组方式", "按流水类型");
  await selectFlow("流水类型筛选", "付款");
  await until(() => ev("document.querySelectorAll('.flow-row').length === 2"));
  assert.deepEqual(await ev("Array.from(document.querySelectorAll('.flow-list .group-heading b'), b=>b.innerText)"), ["付款"]);
  await checkWidths("merged payments");
  await ev("document.querySelector('.flow-row .expense').click()");
  assert.match(await flowDetail(), /手动登记[\s\S]*流水日期/);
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
  await openProfile("成员与权限");
  for (let i = 0; i < 2; i++) {
    await until(() => has("成员数据格式异常"));
    assert.equal(await has("待接受"), false);
    assert.equal(await has("调整权限"), false);
    assert.equal(await has("邀请成员"), false);
    await click("重试加载成员");
  }
  await until(() => has("暂无其他成员"));
  assert.equal(await has("撤销邀请"), false);
  await backProfile();
  await until(() => has("数据管理"));
  assert.equal(await ev('!!document.querySelector(".title select, .profile form")'), false);
  await checkWidths("profile");
  await click("隐藏金额");
  await openProfile("预算表导入导出");
  assert.ok(await ev('document.querySelector(".data-panel fieldset").disabled'));
  await backProfile();
  await click("隐藏金额");
  await openProfile("空间管理");
  await until(() => has("当前项目暂无空间"));
  await checkWidths("empty spaces");
  await click("新增空间");
  await checkWidths("space form");
  await ev('document.querySelector(".sheet [aria-label=取消]").click()');
  await saved();
  await click("新增空间");
  await fill("名称", "   ");
  await click("确认新增");
  await until(() => ev('!!document.querySelector(".sheet .warn")'));
  await fill("名称", "测试空间");
  await ev('const form=document.querySelector(".sheet");form.requestSubmit();form.requestSubmit()');
  await saved();
  await until(() => has("测试空间"));
  await backProfile();
  await openProfile("空间管理");
  assert.equal(await ev('document.querySelectorAll(".config-list li").length'), 1);
  await checkWidths("space list");
  await backProfile();
  await openProfile("预算分类");
  await click("新增预算分类");
  await fill("名称", "新增测试分类");
  await click("确认新增");
  await saved();
  await until(() => has("新增测试分类"));
  await checkWidths("categories");
  await backProfile();
  await click("切换项目");
  assert.ok(await has("创建项目"));
  await backProfile();
  await openProfile("操作记录");
  await checkWidths("audit");
  await backProfile();
  await openProfile("备份与恢复");
  await ev(
    `window.backups=[];URL.createObjectURL=b=>{backups.push(b);return "about:blank"};HTMLAnchorElement.prototype.click=()=>{};document.querySelector(".data-panel button").click()`,
  );
  await until(() => has("已发起下载"));
  assert.equal(await ev("backups[0].slice(0,15).text()"), "SQLite format 3");
  await backProfile();
  await ev("document.querySelector('[aria-label=编辑昵称]').click()");
  await click("取消");
  await ev("document.querySelector('[aria-label=编辑昵称]').click()");
  const longName = "测试昵称".repeat(6);
  await inputValue("input[placeholder=留空恢复默认称呼]", longName);
  await click("保存昵称");
  assert.equal(await ev("document.querySelector('.header-account span').textContent"), longName);
  await checkWidths("header with long nickname");
  await click("Nestory");
  assert.equal(await ev("document.querySelector('header nav .on').textContent.trim()"), "总览");
  await click("我的");
  await click("查看总览");
  await click("施工");
  await until(() => has("暂无施工阶段"));
  await click("新增阶段");
  await fill("阶段名称", "测试阶段");
  await click("保存");
  await saved();
  await ev(`document.querySelector('.construction-stage').click()`);
  await click("更新进度");
  await fill("阶段状态", "completed");
  await until(() => has("必验阶段尚未通过验收"));
  assert.ok(await ev('document.querySelector(".mask .primary").disabled'));
  assert.equal(
    await ev(
      'document.querySelector(".mask .sheet input[type=date]").value !== null',
    ),
    true,
  );
  await ev(`document.querySelector('.mask .sheet [aria-label=取消]').click()`);
  await click("更新进度");
  await fill("阶段状态", "active");
  await fill("实际进度 (%)", "75");
  await click("保存");
  await saved();
  await click("返回阶段");
  await click("进行中");
  await checkWidths("construction timeline");
  await click("筛选");
  await checkWidths("construction filters");
  await click("查看结果");
  await click("更新进度");
  await fill("实际进度 (%)","80");
  await click("保存");
  await saved();
  assert.ok(await ev('document.querySelector(".construction-stage").innerText.includes("80%")'));
  await click("记日志");
  await fill("施工内容", "现场测试日志");
  await ev(`(async()=>{
    const input=document.querySelector(".mask input[type=file]");
    const canvas=document.createElement("canvas");
    const ctx=canvas.getContext("2d");
    ctx.fillStyle="#31634e";
    ctx.fillRect(0,0,300,150);
    const blob=await new Promise(resolve=>canvas.toBlob(resolve));
    const dt=new DataTransfer();
    dt.items.add(new File([blob],"test.png",{type:"image/png"}));
    input.files=dt.files;
    input.dispatchEvent(new Event("change"));
  })()`);
  await until(()=>has("已选择照片"));
  await call("Network.enable");
  await call("Network.emulateNetworkConditions", {
    offline: true,
    latency: 0,
    downloadThroughput: 0,
    uploadThroughput: 0,
  });
  await click("保存");
  await until(() => ev('!!document.querySelector(".mask .sheet .warn")'));
  assert.equal(
    await ev('document.querySelector(".mask .sheet textarea").value'),
    "现场测试日志",
  );
  await call("Network.emulateNetworkConditions", {
    offline: false,
    latency: 0,
    downloadThroughput: -1,
    uploadThroughput: -1,
  });
  await ev('document.querySelector(".mask .primary").click(); document.querySelector(".mask .primary").click()');
  await saved();
  assert.equal(await ev('document.querySelector(".activity button").innerText.trim()'),"日志 1");
  await ev('document.querySelector(".construction-stage").click()');
  await until(() => has("现场测试日志"));
  await until(()=>ev('document.querySelector(".thumb")?.naturalWidth === 300'));
  await checkWidths("construction log");
  await ev('document.querySelector("[aria-label=更多操作]").click()');
  await click("新建验收");
  await fill("验收名称", "测试验收");
  await fill("检查内容", "测试检查项");
  await fill("检查结果", "fail");
  await fill("结果说明", "需整改");
  await click("提交验收");
  await saved();
  await ev('document.querySelector(".work-tabs button:nth-child(2)").click()');
  await until(() => has("不通过 1"));
  await checkWidths("inspection summary");
  await click("查看整改");
  await until(() => has("需整改"));
  await checkWidths("issue summary");
  await click("返回阶段");
  assert.ok(await ev('document.querySelector(".work-filters .on").textContent.trim()==="进行中"'));
  await click("重置");
  await ev('document.querySelector(".tasks button:nth-child(2)").click()');
  await click("提交整改");
  await fill("整改处理说明", "已处理");
  await click("保存");
  await saved();
  await ev('document.querySelector(".tasks button:nth-child(3)").click()');
  await click("进行复验");
  await fill("复验说明", "核对合格");
  await click("保存");
  await saved();
  await click("已关闭");
  await until(() => ev('!!document.querySelector(".entry .closed")'));
  await click("施工阶段");
  await ev('document.querySelector(".construction-stage").click()');
  await click("更新进度");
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
    await click("返回阶段");
    assert.equal(
      await ev("document.documentElement.scrollWidth<=innerWidth"),
      true,
      `list width ${width}`,
    );
    await click("新增阶段");
    assert.equal(
      await ev(
        'document.querySelector(".mask .sheet").scrollWidth<=document.querySelector(".mask .sheet").clientWidth',
      ),
      true,
      `form width ${width}`,
    );
    await ev(`document.querySelector('.mask .sheet [aria-label=取消]').click()`);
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
  assert.equal(await has("发送验证码"), !!lan);
  assert.equal(
    await ev("document.querySelector('[autocomplete=one-time-code]').value"),
    "",
  );
  await inputValue("[autocomplete=one-time-code]", "999999");
  await inputValue("#login-password", "test-account-password");
  await click("确认注册");
  if (lan) {
    await until(() => has("验证码无效或已过期"));
    await click("返回登录");
    // Seed a verified test account only after the single-owner backup check.
    const { ledger } = await import("../ledger.mjs");
    const { scryptSync } = require("node:crypto");
    const db = ledger(join(root, "data", "nestory.db"));
    const salt = "ab".repeat(32);
    try {
      db.saveAccount(
        "lan-viewer",
        "13900000002",
        salt,
        scryptSync("test-account-password", salt, 64).toString("hex"),
      );
    } finally {
      db.close();
    }
  } else await until(() => has("设置成功"));
  await inputValue("input[type=tel]", "13900000001");
  await inputValue("#login-password", "123456");
  await click("登录");
  await click("我的");
  await until(() => has("成员与权限"));
  await openProfile("成员与权限");
  await click("邀请成员");
  await ev('document.querySelector(".profile-drawer [aria-label=返回]").click()');
  await click("邀请成员");
  await checkWidths("invite");
  await inputValue("input[type=tel]", "13900000002");
  await click("发送邀请");
  await until(() => has("待接受"));
  assert.equal(await ev(`document.body.innerText.split("待接受").length-1`), 1);
  assert.ok(await has("13900000002"));
  await ev('document.querySelector(".profile-drawer .more").click()');
  await click("调整权限");
  await click("取消");
  await backProfile();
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
  assert.equal(await has(longName), false);
  await click("Nestory");
  assert.equal(await ev("document.querySelector('header nav .on').textContent.trim()"), "施工");
  await click("我的");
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
