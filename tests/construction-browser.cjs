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
  const entryUrl = process.env.NESTORY_TEST_ROUTES === "1" && !pages
    ? testUrl + "budget/flows"
    : testUrl;
  browser = child(edge, [
    "--headless=new",
    "--disable-gpu",
    "--no-first-run",
    "--no-default-browser-check",
    ...(lan || process.env.NESTORY_TEST_HOME === "1" || process.env.NESTORY_TEST_CHARTS === "1" ? ["--no-proxy-server"] : []),
    `--user-data-dir=${join(root, "profile")}`,
    `--remote-debugging-port=${dbg}`,
    entryUrl,
  ]);
  const target = await until(async () =>
    (await (await fetch(`http://127.0.0.1:${dbg}/json/list`)).json()).find(
      (x) => x.type === "page" && x.url.startsWith(testUrl),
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
  let acceptDialogs = true;
  const call = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = ++num;
      const timer = process.env.NESTORY_TEST_CHARTS === "1" ? setTimeout(() => {
        pending.delete(id);
        reject(Error("CDP timeout: " + method));
      }, 15000) : undefined;
      pending.set(id, { resolve: (value) => { clearTimeout(timer); resolve(value); }, reject: (error) => { clearTimeout(timer); reject(error); } });
      ws.send(JSON.stringify({ id, method, params }));
    });
  ws.onmessage = (e) => {
    const x = JSON.parse(e.data);
    if (x.id) {
      const p = pending.get(x.id);
      pending.delete(x.id);
      if (p) x.error ? p.reject(x.error) : p.resolve(x.result);
    } else if (x.method === "Page.javascriptDialogOpening")
      void call("Page.handleJavaScriptDialog", { accept: acceptDialogs });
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
    try {
      await until(() =>
        ev(
          `Array.from(document.querySelectorAll('button')).some(x=>x.offsetWidth&&x.textContent.trim()===${JSON.stringify(t)})`,
        ),
      );
    } catch (error) {
      console.error("Missing button", t, await ev(`({path:location.pathname+location.hash, buttons:[...document.querySelectorAll('button')].filter(x=>x.offsetWidth).map(x=>x.textContent.trim()).slice(0,40), active:document.querySelector('header nav .on')?.textContent.trim()})`));
      throw error;
    }
    await ev(
      `Array.from(document.querySelectorAll('button')).find(x=>x.offsetWidth&&x.textContent.trim()===${JSON.stringify(t)}).click()`,
    );
  };
  const openProfile = async (label) => {
    const selector = JSON.stringify('.profile-row[aria-label="' + label + '"]');
    await until(() => ev("!!document.querySelector(" + selector + ")"));
    await ev("document.querySelector(" + selector + ").click()");
    await until(() => ev('document.querySelector(".profile-drawer[open]")?.ariaLabel === ' + JSON.stringify(label)));
    if (["预算表导入导出","备份与恢复"].includes(label))
      await until(()=>ev('!!document.querySelector(".data-panel fieldset")'));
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
  if (process.env.NESTORY_TEST_PRICE === "1") await call("Page.navigate", {url:entryUrl});
  if (process.env.NESTORY_TEST_CHARTS === "1" || process.env.NESTORY_TEST_HOME === "1") {
    // Edge can briefly expose an about:blank target during first-run startup.
    if (!(await ev("location.href")).startsWith(testUrl))
      await ev(`location.href=${JSON.stringify(entryUrl)}`);
  }

  if (!pages) {
    if (lan) await call("Page.navigate", { url: testUrl });
    try {
      await until(() => ev('!!document.querySelector("input[type=password]")'));
      if (process.env.NESTORY_TEST_ROUTES === "1" && !lan) {
        assert.equal(await ev("location.pathname"), "/budget/flows");
        assert.equal(await ev('!!document.querySelector("header nav")'), false);
      }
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
      if (label.includes("chart") || label.includes("columns")) {
        assert.ok(await ev(`Array.from(document.querySelectorAll('.expense-chart-surface')).every(x=>{const svg=x.querySelector('svg'),v=x.parentElement;return !!svg && svg.getBoundingClientRect().width>=x.clientWidth-2 && svg.getBoundingClientRect().height>=x.clientHeight-2 && v.getBoundingClientRect().right<=innerWidth})`), label + " chart size " + width);
      }
      if (await ev('!!document.querySelector(".profile-drawer[open]")')) {
        assert.ok(await ev('(()=>{const d=document.querySelector(".profile-drawer"),b=d.querySelector(".drawer-body");return b.scrollWidth<=b.clientWidth && (innerWidth<=800?d.clientWidth===innerWidth:d.clientWidth<innerWidth && d.getBoundingClientRect().right===innerWidth)})()'),label + " panel " + width);
      }
      if (label === "overview budget summary" || label === "overview demo") {
        if(process.env.NESTORY_HOME_IMAGES){
          const shot = await call("Page.captureScreenshot",{format:"png"});
          require("node:fs").writeFileSync(join(process.env.NESTORY_HOME_IMAGES,"home-"+width+".png"),Buffer.from(shot.data,"base64"));
        }
        assert.equal(await ev("Array.from(document.querySelectorAll('.home-recent .recent-flow')).filter(x=>x.offsetWidth).length"),label === "overview demo" ? 1 : width<=800?3:5);
        assert.equal(await ev("document.querySelectorAll('.home-numbers button').length"),3);
        assert.equal(await ev("Array.from(document.querySelectorAll('.quick>button')).filter(x=>x.offsetWidth).length"),4);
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
      if (label.startsWith("construction photo picker")) {
        assert.ok(await ev(`(()=>{const form=document.querySelector('.construction-form'),grid=form.querySelector('.log-photo-grid');form.scrollTop=form.scrollHeight;return form.scrollWidth<=form.clientWidth && grid.scrollWidth<=grid.clientWidth && getComputedStyle(grid).gridTemplateColumns.split(' ').length===3})()`), label + " grid " + width);
      }
      if (label === "construction photo preview") {
        assert.ok(await ev("(()=>{const d=document.querySelector('.photo-preview[open]'),r=d.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth&&r.top>=0&&r.bottom<=innerHeight&&d.scrollWidth<=d.clientWidth})()"), label + " " + width);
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
  async function checkMultiPhotoDraft() {
    assert.ok(await ev('document.querySelector(".log-photo-field input").multiple && getComputedStyle(document.querySelector(".log-photo-field input")).display === "none"'));
    assert.ok(await has("添加照片"));
    const add = (count, start = 0) => ev(`(async()=>{
      const input=document.querySelector('.log-photo-field input'), dt=new DataTransfer();
      for(let i=0;i<${count};i++){
        const canvas=document.createElement('canvas');canvas.width=300+${start}+i;canvas.height=150;
        const ctx=canvas.getContext('2d');ctx.fillStyle='hsl('+((i+${start})*36)+' 35% 50%)';ctx.fillRect(0,0,canvas.width,150);
        const blob=await new Promise(resolve=>canvas.toBlob(resolve));
        dt.items.add(new File([blob],'test-'+(${start}+i)+'.png',{type:'image/png'}));
      }
      input.files=dt.files;input.dispatchEvent(new Event('change'));
    })()`);
    const count = () => ev('document.querySelectorAll(".log-photo-field .photo-item").length');
    await add(10);
    await until(()=>has("最多添加 9 张"));
    assert.equal(await count(), 0);
    await add(2);
    await until(async()=>await count()===2);
    await ev(`(()=>{const input=document.querySelector('.log-photo-field input'),dt=new DataTransfer();dt.items.add(new File(['bad'],'bad.txt',{type:'text/plain'}));input.files=dt.files;input.dispatchEvent(new Event('change'))})()`);
    await until(()=>ev('document.querySelector(".photo-error")?.textContent.includes("单张最大 4 MB")'));
    assert.equal(await count(),2);
    await ev(`(()=>{const input=document.querySelector('.log-photo-field input'),dt=new DataTransfer();dt.items.add(new File(['bad'],'bad.png',{type:'image/png'}));input.files=dt.files;input.dispatchEvent(new Event('change'))})()`);
    await until(()=>has("照片无法预览"));
    assert.equal(await count(),2);
    await add(7,2);
    await until(async()=>await count()===9);
    assert.equal(await ev('!!document.querySelector(".log-photo-field .add-photo")'), false);
    await ev(`document.querySelector('[aria-label="预览照片 1"]').click()`);
    await until(()=>ev('document.querySelector(".photo-preview[open] img")?.naturalWidth===300'));
    await click("下一张");
    await until(()=>ev('document.querySelector(".photo-preview[open] img")?.naturalWidth===301'));
    await checkWidths("construction photo preview");
    await ev('document.querySelector("[aria-label=关闭预览]").click()');
    await until(()=>ev('!document.querySelector(".photo-preview[open]") && !!document.querySelector(".construction-form")'));
    await ev(`document.querySelector('[aria-label="删除照片 2"]').click()`);
    assert.equal(await count(),8);
    await add(1,9);
    await until(async()=>await count()===9);
    await checkWidths("construction photo picker");
    await ev("document.querySelector('.shell').classList.add('dark')");
    await checkWidths("construction photo picker dark");
    await ev("document.querySelector('.shell').classList.remove('dark')");
    assert.ok(await ev('document.querySelector(".construction-form").scrollWidth<=document.querySelector(".construction-form").clientWidth'));
  }
  async function checkSavedPhotos() {
    await until(()=>ev('document.querySelectorAll(".saved-photos .thumb").length===9 && document.querySelector(".saved-photos .thumb")?.naturalWidth===300'));
    await ev('document.querySelector(".saved-photos button:nth-child(2)").click()');
    await until(()=>ev('document.querySelector(".photo-preview[open] img")?.naturalWidth===302'));
    await ev('document.querySelector("[aria-label=关闭预览]").click()');
    await until(()=>ev('!document.querySelector(".photo-preview[open]")'));
    await checkWidths("construction log");
  }
  async function checkPhotoScenario() {
    await click("施工");
    if (!pages) {
      await click("新增阶段");
      await fill("阶段名称", "多图测试阶段");
      await click("保存");
      await saved();
      await ev('document.querySelector(".construction-stage").click()');
      await click("更新进度");
      await fill("阶段状态", "active");
      await click("保存");
      await saved();
      await click("返回阶段");
    }
    await click("记日志");
    await fill("施工内容", "多图现场测试");
    await fill("发现问题（选填，自动创建整改）", "墙面开裂测试");
    await checkMultiPhotoDraft();
    if (!pages) {
      // An old service rejects the new route rather than accepting a text-only log.
      await ev(`window.oldFetch=window.fetch;window.fetch=(url,...args)=>String(url).endsWith('/construction/log-photos')?Promise.resolve(new Response(JSON.stringify({message:'路径错误'}),{status:404,headers:{'Content-Type':'application/json'}})):window.oldFetch(url,...args)`);
      await click("保存");
      await until(()=>has("照片未保存"));
      assert.equal(await ev('document.querySelectorAll(".log-photo-field .photo-item").length'),9);
      assert.equal(await ev('document.querySelector(".construction-form textarea").value'),"多图现场测试");
      await ev('window.fetch=window.oldFetch');
    }
    await ev('document.querySelector(".mask .primary").click();document.querySelector(".mask .primary").click()');
    await saved();
    await ev('document.querySelector(".active .construction-stage").click()');
    await until(()=>has("多图现场测试"));
    await checkSavedPhotos();
    assert.equal(await ev('Array.from(document.querySelectorAll(".entry")).filter(e=>["多图现场测试","墙面开裂测试","待整改"].every(t=>e.innerText.includes(t))).length'),1);
    await ev('document.querySelector(".work-tabs button:last-child").click()');
    await until(()=>has("墙面开裂测试"));
    await checkSavedPhotos();
    await click("施工日志");
    await until(()=>has("多图现场测试"));
    // Repair a previous text-only log, without adding another record or altering its content.
    await click("记日志");
    await fill("施工内容", "缺图记录测试");
    await click("保存");
    await saved();
    await until(()=>has("缺图记录测试"));
    const logEntries=await ev('document.querySelectorAll(".construction .entry").length');
    await ev(`Array.from(document.querySelectorAll('.construction .entry')).find(x=>x.querySelector('.construction-content')?.textContent==='缺图记录测试').querySelector('.supplement-photo').click()`);
    await until(()=>ev('!!document.querySelector(".supplement-context") && document.querySelector(".construction-form .primary").disabled'));
    await ev(`(async()=>{const canvas=document.createElement('canvas');canvas.width=180;canvas.height=120;canvas.getContext('2d').fillRect(0,0,180,120);const blob=await new Promise(r=>canvas.toBlob(r));const input=document.querySelector('.log-photo-field input'),dt=new DataTransfer();for(let i=0;i<2;i++)dt.items.add(new File([blob],i+'.png',{type:'image/png'}));input.files=dt.files;input.dispatchEvent(new Event('change'))})()`);
    await until(()=>ev('document.querySelectorAll(".log-photo-field .photo-item").length===2'));
    await checkWidths("construction photo picker supplement");
    await ev('document.querySelector(".mask .primary").click();document.querySelector(".mask .primary").click()');
    await saved();
    await until(()=>ev(`Array.from(document.querySelectorAll('.construction .entry')).find(x=>x.querySelector('.construction-content')?.textContent==='缺图记录测试').querySelectorAll('.saved-photos .thumb').length===2`));
    assert.equal(await ev('document.querySelectorAll(".construction .entry").length'),logEntries);
    await click("返回阶段");
    if (!pages) {
      // Two real PNGs exceed the former 6 MB encoded JSON limit.
      await click("记日志");
      await fill("施工内容", "大图请求测试");
      await ev(`(async()=>{const blob=await (await fetch('/home.png')).blob(),input=document.querySelector('.log-photo-field input'),dt=new DataTransfer();for(let i=0;i<2;i++)dt.items.add(new File([blob],i+'.png',{type:'image/png'}));input.files=dt.files;input.dispatchEvent(new Event('change'))})()`);
      await until(()=>ev('document.querySelectorAll(".log-photo-field .photo-item").length===2'));
      await click("保存");
      await saved();
      await ev('document.querySelector(".active .construction-stage").click()');
      await until(()=>has("大图请求测试"));
      assert.equal(await ev('document.querySelectorAll(".saved-photos .thumb").length'),13);
      await click("返回阶段");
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
  async function checkPageScroll() {
    await click("采购");
    await click("供应商与资料");
    await until(() => has("暂无资料"));
    const attach = (large = false) => ev(`(() => {
      const files = new DataTransfer();
      files.items.add(new File([${large ? 'new Uint8Array(4194305)' : '"%PDF-1.4\\n%%EOF"'}], "test.pdf", {type: "application/pdf"}));
      const input = document.querySelector('.records input[type=file]');
      input.files = files.files;
      input.dispatchEvent(new Event('change', {bubbles:true}));
    })()`);
    for (let i = 0; i < 12; i++) {
      await click("新增资料");
      await fill("类型", "合同");
      await fill("名称", "滚动稳定性测试合同" + i);
      if (i === 0) {
        await attach(true);
        await click("保存");
        await until(() => has("请上传不超过 4 MB"));
      }
      await attach();
      await ev("document.querySelector('.records .primary').click();document.querySelector('.records .primary').click()");
      await saved();
      await until(() => ev(`document.querySelectorAll('.records details').length === ${i + 1}`));
    }
    const layout = () => ev(`(() => {
      return ['header .wrap', 'header nav', 'main', '.records', '.records .scroll'].map(selector => {
        const {left, width} = document.querySelector(selector).getBoundingClientRect();
        return {left, width};
      }).concat(document.body.clientWidth);
    })()`);
    const isLong = () => ev("document.documentElement.scrollHeight > innerHeight");
    for (const width of [375, 390, 430, 1350]) {
      await call("Emulation.setDeviceMetricsOverride", {width, height: 900, deviceScaleFactor: 1, mobile: false});
      await click("合同");
      await until(isLong);
      const before = await layout();
      for (const tab of ["供应商", "发票", "质保凭证"]) {
        await click(tab);
        await until(() => has("没有匹配的资料"));
        assert.equal(await isLong(), false, `short page ${tab} ${width}`);
        assert.deepEqual(await layout(), before, `empty tab ${tab} ${width}`);
        await click("清空筛选");
        await until(isLong);
        assert.deepEqual(await layout(), before, `clear filter ${width}`);
      }
      await ev(`(() => { const input = document.querySelector('.records input[type=search]'); input.value = '无匹配测试'; input.dispatchEvent(new Event('input', {bubbles:true})); })()`);
      await until(() => has("没有匹配的资料"));
      assert.equal(await isLong(), false);
      assert.deepEqual(await layout(), before, `empty search ${width}`);
      await click("新增资料");
      await click("取消");
      await saved();
      assert.deepEqual(await layout(), before, `return from modal ${width}`);
      await click("清空筛选");
      await until(isLong);
      assert.deepEqual(await layout(), before, `restored list ${width}`);
      assert.ok(await ev("document.documentElement.scrollWidth <= innerWidth"));
    }
    assert.deepEqual(errors, []);
    console.log("UI03 OK: records long/empty tabs, search, modal return, invalid file and repeat submit; 375/390/430/1350 widths");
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
  async function checkPriceSelection() {
    await click("采购");
    await click("新增采购");
    await fill("采购名称", "定价状态测试");
    await click("保存"); await saved();
    const open = async () => {
      const selector = '.purchase-list .expense .name[title="定价状态测试"]';
      await until(()=>ev(`!!document.querySelector(${JSON.stringify(selector)})?.offsetWidth`));
      await ev(`document.querySelector(${JSON.stringify(selector)}).closest('button').click()`);
    };
    await open();
    await click("添加方案"); await fill("方案名称","未报价方案");
    await ev("document.querySelector('.sheet .primary').click();document.querySelector('.sheet .primary').click()");
    await saved(); await until(()=>has("未定价，无法选定"));
    assert.ok(await has("定价状态测试 · 待选购"));
    assert.equal(await ev(`Array.from(document.querySelectorAll('.matrix button')).filter(x=>x.textContent.trim()==='选定方案').length`),0);
    await checkWidths("unpriced purchase");
    await click("返回清单");
    const chip = async label => ev(`Array.from(document.querySelectorAll('.purchase-list .chips button')).find(x=>x.textContent.trim().startsWith(${JSON.stringify(label)})).click()`);
    await chip("已选定");
    assert.equal(await ev(`!!document.querySelector('.purchase-list .expense .name[title="定价状态测试"]')`),false);
    await chip("待选购"); await open();
    await click("添加方案"); await fill("方案名称","取消报价");
    await ev("document.querySelector('.sheet [aria-label=取消]').click()"); await saved();
    await click("添加方案"); await fill("方案名称","零元报价"); await fill("含费总价（元）","0");
    await click("保存"); await saved(); await until(()=>has("定价状态测试 · 比价中"));
    await click("选定方案"); await fill("原因","已报价");
    await ev("document.querySelector('.sheet .primary').click();document.querySelector('.sheet .primary').click()");
    await saved(); await until(()=>has("定价状态测试 · 已选定"));
    await checkWidths("priced purchase");
    await click("返回清单"); await chip("已选定"); await open();
    await until(()=>has("定价状态测试 · 已选定"));
    assert.deepEqual(errors,[]);
    console.log("PUR06 OK: unpriced state, filtering, zero price, duplicate submission, cancel/return, 375/390/430/1350 widths");
    await Promise.race([call("Browser.close"), delay(1500)]);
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
    await click("返回清单");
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
  async function checkRouting() {
    const at = (path) => until(() => ev(pages ? `location.hash === ${JSON.stringify("#" + path)}` : `location.pathname === ${JSON.stringify(path)}`));
    await click("总览");
    await at("/overview");
    await click("预算");
    await at("/budget/details");
    await click("资金流水");
    await at("/budget/flows");
    await checkWidths("flow route");
    await call("Page.reload");
    await until(() => ev('document.querySelector(".budget-content .scroll .on")?.textContent.trim()==="资金流水"'));
    await ev("history.back()");
    await at("/budget/details");
    await ev("history.forward()");
    await at("/budget/flows");
    await click("报价核验");
    await at("/budget/quotation");
    await until(() => ev('!!document.querySelector("textarea[aria-label=报价明细]")'));
    await ev(`(()=>{const e=document.querySelector('textarea[aria-label=报价明细]');e.value='路由草稿';e.dispatchEvent(new Event('input',{bubbles:true}))})()`);
    acceptDialogs = false;
    await ev("history.back()");
    await delay(350);
    await at("/budget/quotation");
    assert.equal(await ev('document.querySelector("textarea[aria-label=报价明细]").value'), "路由草稿");
    acceptDialogs = true;
    await click("施工");
    await at("/construction/stages");
    await click("验收记录");
    await at("/construction/inspection");
    await click("问题整改");
    await at("/construction/rectification");
    await checkWidths("construction route");
    await ev("history.back()");
    await at("/construction/inspection");
    await call("Page.reload");
    await until(() => ev('document.querySelector(".work-tabs [aria-pressed=true]")?.textContent.includes("验收记录")'));
    const currentPath = () => ev(pages ? "location.hash.slice(1)" : "location.pathname");
    const openPath = async path => {
      await call("Page.navigate", {url: pages ? testUrl + "#" + path : testUrl.replace(/\/$/, "") + path});
      await at(path);
    };
    await click("采购");
    if (!pages) {
      await click("新增采购");
      await fill("采购名称", "路由测试采购");
      await click("保存");
      await saved();
    }
    await until(() => ev('!!document.querySelector(".purchase-list .expense .name")'));
    await ev(`document.querySelector('.purchase-list .expense .name').closest('button').click()`);
    await until(() => has("方案比价"));
    const detailChrome = async () => {
      assert.ok(await ev("!!document.querySelector('.detail-navigation .detail-back')"));
      assert.equal(await ev("!!document.querySelector('main .row.title')"), false);
      assert.equal(await ev("Array.from(document.querySelectorAll('main .dots, main .shortcuts .square')).some(e=>e.offsetWidth)"), false);
      assert.equal(await ev("Array.from(document.querySelectorAll('main .budget-top, main .workspace-switch')).some(e=>e.offsetWidth)"), false);
    };
    await detailChrome();
    const purchasePath = await currentPath();
    assert.match(purchasePath, /^\/purchase\/detail\/[\w-]+\/[\w-]+$/);
    await checkWidths("purchase detail route");
    await call("Page.reload");
    await until(() => has("方案比价"));
    await at(purchasePath);
    await ev("history.back()");
    await at("/purchase");
    await ev("history.forward()");
    await at(purchasePath);
    await click("返回清单");
    await at("/purchase");
    await ev("document.querySelector('.purchase-list .dots').click()");
    await click("编辑采购");
    await until(() => ev("!!document.querySelector('.buy .mask')"));
    await fill("需求与规格", "详情布局验证");
    await ev("document.querySelector('.buy .mask .primary').click();document.querySelector('.buy .mask .primary').click()");
    await saved();
    await ev("document.querySelector('.purchase-list .expense').click()");
    await until(() => has("详情布局验证"));
    await click("返回清单");
    await at("/purchase");
    const [, , , , purchaseId] = purchasePath.split("/");
    await openPath("/purchase/detail/not-authorized-project/" + purchaseId);
    await until(() => has("该采购项不存在或当前项目无权访问"));
    assert.equal(await has("方案比价"), false);
    await click("返回清单");
    await click("供应商与资料");
    await at("/purchase/records");
    await call("Page.reload");
    await until(() => ev('document.querySelector(".workspace-switch .on")?.textContent.trim()==="供应商与资料"'));
    await click("施工");
    await at("/construction/stages");
    await until(() => has("新增阶段"));
    if (!(await ev('Array.from(document.querySelectorAll(".construction-stage")).some(e=>e.offsetWidth)'))) {
      await click("新增阶段");
      await fill("阶段名称", "路由测试阶段");
      await click("保存");
      await saved();
    }
    await until(() => ev('Array.from(document.querySelectorAll(".construction-stage")).some(e=>e.offsetWidth)'));
    await ev('Array.from(document.querySelectorAll(".construction-stage")).find(e=>e.offsetWidth).click()');
    await until(() => ev('!!document.querySelector(".detail-actions")'));
    const stagePath = await currentPath();
    assert.match(stagePath, /^\/construction\/detail\/[\w-]+\/[\w-]+\/logs$/);
    await ev('document.querySelectorAll(".work-tabs button")[1].click()');
    await at(stagePath.replace(/logs$/, "inspection"));
    await ev('document.querySelectorAll(".work-tabs button")[2].click()');
    const issuePath = stagePath.replace(/logs$/, "rectification");
    await at(issuePath);
    await call("Page.reload");
    await until(() => ev('document.querySelector(".work-tabs [aria-pressed=true]")?.textContent.includes("问题整改")'));
    await detailChrome();
    await checkWidths("construction detail route");
    await click("返回阶段");
    await at("/construction/stages");
    await click("我的");
    await openProfile("空间管理");
    await at("/profile/spaces");
    await call("Page.reload");
    await until(() => ev('document.querySelector(".profile-drawer[open]")?.ariaLabel==="空间管理"'));
    await backProfile();
    await at("/profile");
    const managementRoutes = [
      ["/profile/projects", "切换项目"],
      ["/profile/categories", "预算分类"],
      ["/profile/budget-transfer", "预算表导入导出"],
      ["/profile/backup", "备份与恢复"],
      ["/profile/audit", "操作记录"],
      ["/profile/appearance", "外观与显示"],
      ...(!pages ? [["/profile/members", "成员与权限"]] : []),
    ];
    for (const [path, label] of managementRoutes) {
      await openPath(path);
      await until(() => ev('document.querySelector(".profile-drawer[open]")?.ariaLabel===' + JSON.stringify(label)));
      if (["预算表导入导出", "备份与恢复"].includes(label))
        await until(() => ev('!!document.querySelector(".data-panel fieldset")'));
      await backProfile();
      await at("/profile");
    }
    if (pages) {
      await ev("location.hash = '#/profile/members'");
      await at("/profile");
      assert.equal(await ev('!!document.querySelector(".profile-drawer[open]")'), false);
    }
    if (pages) {
      await click("预算");
      await until(() => ev('!!document.querySelector(".expense-list .expense .name")'));
      await ev('document.querySelector(".expense-list .expense .name").closest("button").click()');
      await until(() => ev('!!document.querySelector(".page-detail")'));
      await detailChrome();
      await checkWidths("budget detail route");
      const budgetPath = await currentPath();
      assert.match(budgetPath, /^\/budget\/details\/detail\/[\w-]+\/[\w-]+$/);
      await call("Page.reload");
      await until(() => ev('!!document.querySelector(".page-detail")'));
      await ev("history.back()");
      await at("/budget/details");
      await until(() => ev('!document.querySelector(".page-detail")'));
      await ev("document.querySelector('.expense-list .dots').click()");
      await click("修改费用");
      await until(() => ev("!!document.querySelector('.mask')"));
      await ev("document.querySelector('.mask [aria-label=取消]').click()");
      await saved();
      await click("资金流水");
      await until(() => ev('!!document.querySelector(".flow-list .expense .name")'));
      await ev('document.querySelector(".flow-list .expense .name").closest("button").click()');
      await until(() => ev('!!document.querySelector(".page-detail")'));
      await detailChrome();
      await checkWidths("flow detail route");
      assert.match(await currentPath(), /^\/budget\/flows\/detail\/[\w-]+\/[\w-]+$/);
      await call("Page.reload");
      await until(() => ev('!!document.querySelector(".page-detail")'));
      await ev('document.querySelector(".detail-back").click()');
      await at("/budget/flows");
    }
    if (!pages) {
      for (const p of ["/overview", "/budget/flows", "/construction/inspection", "/profile", purchasePath, stagePath, "/profile/spaces"]) {
        const response = await fetch(testUrl.replace(/\/$/, "") + p);
        assert.equal(response.status, 200, p);
        assert.match(response.headers.get("content-type"), /text\/html/);
      }
      for (const p of ["/unknown-route", "/assets/missing.js", "/data/nestory.db"]) {
        assert.equal((await fetch(testUrl.replace(/\/$/, "") + p)).status, 404, p);
      }
      assert.notEqual((await fetch(testUrl + "api/v1/projects")).headers.get("content-type"), "text/html;charset=utf-8");
    } else {
      await ev("location.hash = '#/unknown-route'");
      await at("/overview");
      await ev(`(()=>{const k='nestory:pages-demo:v1',data=JSON.parse(localStorage.getItem(k));localStorage.setItem('nestory:personal:v1',JSON.stringify(data))})()`);
      await call("Page.reload");
      await click("打开个人清单");
      await until(() => has("返回演示"));
      await click("我的");
      await at("/profile");
      assert.equal(await ev("location.search"), "?personal");
      await click("预算");
      await at("/budget/details");
      await call("Page.reload");
      await until(() => has("返回演示"));
      assert.equal(await ev("location.search"), "?personal");
      await ev("history.back()");
      await at("/profile");
      assert.equal(await ev("location.search"), "?personal");
      await click("返回演示");
      await until(() => has("公开演示"));
      assert.equal(await ev("location.search"), "");
    }
    assert.deepEqual(errors, []);
    console.log("R01–R06 OK: history/hash, nested and detail navigation, reload, back/forward, canceled draft, 375/390/430/1350 widths, safe fallback or personal mode");
    await Promise.race([call("Browser.close"), delay(1500)]);
  }
  if (pages) {
    if (process.env.NESTORY_TEST_PRICE === "1") { await checkPriceSelection(); return; }
    if (process.env.NESTORY_TEST_ROUTES === "1") { await checkRouting(); return; }
    if (process.env.NESTORY_TEST_CHARTS === "1") {
      const chart = (kind) => until(() => ev(`(()=>{const c=document.querySelector('.expense-chart[data-kind="${kind}"]');return !!c?.querySelector('svg') && !c.querySelector('.warn')})()`));
      const color = (kind, token) => ev(`(()=>{const c=document.querySelector('.expense-chart[data-kind="${kind}"]');const fill=getComputedStyle(c).getPropertyValue('--${token}').trim().toLowerCase();return [...c.querySelectorAll('svg [fill]')].some(e=>e.getAttribute('fill').toLowerCase()===fill)})()`);
      const fixture = async (change) => {
        await ev("(()=>{const key='nestory:pages-demo:v1',data=JSON.parse(localStorage.getItem(key)),p=data.projects[0];"+change+";localStorage.setItem(key,JSON.stringify(data))})()");
        await call("Page.reload");
        await until(()=>ev("!!document.querySelector('.insights')"));
      };
      await click("预算");
      await click("费用分析");
      await chart("share");
      await chart("monthly");
      await checkWidths("share columns");
      assert.ok(await color("share","accent"));
      assert.ok(await ev(`document.querySelector('.expense-chart[data-kind=share] svg').textContent.includes('100.0%')`));
      await ev(`document.querySelector('.expense-chart[data-kind=share]').scrollIntoView({block:'center'})`);
      await delay(100);
      const bar = await ev(`(()=>{const c=document.querySelector('.expense-chart[data-kind=share]'),fill=getComputedStyle(c).getPropertyValue('--accent').trim().toLowerCase();const r=[...c.querySelectorAll('svg [fill]')].filter(e=>e.getAttribute('fill').toLowerCase()===fill).map(e=>e.getBoundingClientRect()).find(r=>r.width>4&&r.height>4);return {x:r.left+r.width/2,y:r.top+r.height/2}})()`);
      await call("Input.dispatchMouseEvent", {type:"mouseMoved",...bar});
      await until(()=>has("付款 ¥18,000.00 · 退款 ¥0.00"));
      await call("Input.dispatchMouseEvent", {type:"mouseMoved",x:2,y:2});
      await ev(`document.querySelector('.expense-chart[data-kind=share] summary').click()`);
      assert.ok(await has("净支出 ¥18,000.00 · 100.0%"));
      assert.ok(await has("付款 ¥18,000.00 · 退款 ¥0.00"));
      await ev(`document.querySelector('.expense-chart[data-kind=share] summary').click()`);
      // Theme mutation while charts are mounted must repaint the SVG.
      await ev(`document.querySelector('.shell').classList.add('dark');document.querySelector('.shell').dataset.theme='blue'`);
      await until(()=>color("share","accent"));
      await checkWidths("dark share columns");
      await ev(`document.querySelector('.shell').classList.remove('dark');document.querySelector('.shell').dataset.theme='forest'`);
      await fixture("p.expenses[0].confirmed=5000000;p.expenses[2].plan=null");
      await chart("share");
      await click("预算偏差");
      await chart("deviation");
      assert.ok(await color("deviation","danger"));
      assert.ok(await color("deviation","success"));
      assert.ok(await ev(`document.querySelector('.expense-chart[data-kind=deviation] svg').textContent.includes('待补计划')`));
      await checkWidths("signed columns");
      if (process.env.NESTORY_CHART_IMAGE) {
        await ev(`document.querySelector('.insights').scrollIntoView({block:'start'})`);
        await delay(150);
        const shot = await call("Page.captureScreenshot",{format:"png"});
        require("node:fs").writeFileSync(process.env.NESTORY_CHART_IMAGE,Buffer.from(shot.data,"base64"));
      }
      await click("净支出占比");
      await chart("share");
      await click("预算偏差");
      await chart("deviation");
      await ev(`document.querySelector('[aria-label=隐藏金额]').click()`);
      await until(()=>has("请先显示金额，再查看分析或核验报价"));
      assert.equal(await ev(`document.querySelectorAll('.expense-chart').length`),0);
      await ev(`document.querySelector('[aria-label=显示金额]').click()`);
      await chart("deviation");
      await click("预算明细");
      await until(()=>ev(`!document.querySelector('.expense-chart')`));
      await ev("history.back()");
      await chart("share");
      await fixture("p.entries=[];p.expenses.forEach(x=>x.plan=null)");
      await chart("amount");
      assert.ok(await has("净支出合计为零"));
      assert.ok(await has("暂无已入账且有交易日期的流水"));
      await click("预算偏差");
      await until(()=>has("暂无已填写计划的分类"));
      assert.equal(await ev(`document.querySelectorAll('.expense-chart').length`),0);
      await fixture("p.expenses=[]");
      await until(()=>has("添加费用后可查看分类占比和预算偏差"));
      await checkWidths("empty chart");
      assert.deepEqual(errors,[]);
      console.log("UI04 Pages charts OK: share, signed deviation, missing plan, zero total, monthly, theme, hide, back, all widths and empty state");
      await Promise.race([call("Browser.close"),delay(1500)]);
      return;
    }
    if(process.env.NESTORY_TEST_TOOLS==="1"){
      await click("预算");
      await click("费用分析");
      await until(()=>ev("!!document.querySelector('.expense-chart[data-kind=share] svg') && !!document.querySelector('.expense-chart[data-kind=monthly] svg')"));
      await checkWidths("analysis");
      await click("预算偏差");
      await until(()=>ev("!!document.querySelector('.expense-chart[data-kind=deviation] svg')"));
      await checkWidths("deviation");
      await ev("document.querySelectorAll('.budget-content>.scroll button')[2].click()");
      await until(()=>has("关闭计划"));
      await checkWidths("plans");
      await click("报价核验");
      await click("核验报价");
      await until(()=>has("请先输入报价"));
      await ev(`(()=>{const t=document.querySelector('.insights textarea');t.value=['主材|客厅|地砖|10500','家具软装|客厅|沙发|10','家具软装|客厅|沙发|20'].join(String.fromCharCode(10));t.dispatchEvent(new Event('input',{bubbles:true}))})()`);
      await click("核验报价");
      await until(()=>has("疑似重复"));
      assert.ok(await has("高于预算"));
      assert.ok(await has("可能漏项"));
      await checkWidths("quote");
      await click("采购");
      await click("供应商与资料");
      await until(()=>has("暂无资料"));
      await click("新增资料");
      await fill("名称","测试店");
      await fill("联系人","测试员");
      await ev("window.originalConfirm=window.confirm;window.confirm=()=>{window.discardAsked=true;return false}");
      await click("取消");
      assert.ok(await ev("window.discardAsked && !!document.querySelector('.records form')"));
      await ev("window.confirm=window.originalConfirm");
      await fill("关联采购","demo-buy");
      await checkWidths("record form");
      await ev("document.querySelector('.records .primary').click();document.querySelector('.records .primary').click()");
      await saved();
      await until(()=>has("测试店"));
      assert.equal(await ev("document.querySelectorAll('.records details').length"),1);
      await ev("document.querySelector('.records summary').click()");
      await checkWidths("records");
      await click("新增资料");
      await fill("类型","合同");
      await fill("名称","测试合同");
      await ev(`(()=>{const t=new DataTransfer();t.items.add(new File(["%PDF-1.4","%%EOF"],"sample.pdf",{type:"application/pdf"}));const input=document.querySelector('.records input[type=file]');input.files=t.files;input.dispatchEvent(new Event("change",{bubbles:true}))})()`);
      await click("保存");
      await saved();
      await until(()=>has("测试合同"));
      await ev("document.querySelector('.records summary').click()");
      await ev("window.recordDownloads=[];URL.createObjectURL=b=>{recordDownloads.push(b);return 'about:blank'};HTMLAnchorElement.prototype.click=()=>{};document.querySelector('.records details .actions button').click()");
      await until(()=>ev("window.recordDownloads.length===1"));
      assert.equal(await ev("recordDownloads[0].text()"),"%PDF-1.4%%EOF");
      await click("客厅窗帘 ›");
      await until(()=>has("方案比价"));
      await click("返回清单");
      await until(()=>has("新增采购"));
      await ev(`(()=>{document.querySelector('main').style.minHeight="3000px";window.scrollTo(0,400)})()`);
      await delay(150);
      const originY=await ev("window.scrollY");
      assert.ok(originY>0);
      await ev("document.querySelector('.purchase-list .expense .name').closest('button').click()");
      await click("返回清单");
      await until(()=>ev("window.scrollY==="+originY));
      assert.deepEqual(errors,[]);
      console.log("OPT01–03,05 OK");
      await Promise.race([call("Browser.close"),delay(1500)]);
      return;
    }
    if (process.env.NESTORY_TEST_HOME === "1") {
      await until(() => has("采购概况"));
      await checkWidths("overview demo");
      await ev("document.querySelector('.home-money [aria-label=隐藏金额]').click()");
      assert.ok(await ev("!document.querySelector('.home-money').innerText.includes('¥') && !document.querySelector('.allocation')"));
      await ev("document.querySelector('.home-money [aria-label=显示金额]').click()");

      const fixture = async (change) => {
        await ev("(()=>{const k='nestory:pages-demo:v1',data=JSON.parse(localStorage.getItem(k)),p=data.projects[0];"+change+";localStorage.setItem(k,JSON.stringify(data))})()");
        await call("Page.reload");
        await until(() => has("采购概况"));
      };
      await fixture("p.plans=Array.from({length:5},(_,i)=>({...p.plans[0],id:'plan'+i,day:'2020-01-0'+(5-i)}));p.purchases[0].deadline='2020-01-01'");
      await fixture("p.expenses.forEach(e=>e.confirmed=e.plan);p.construction.stages=['拆改','水电','泥瓦','木工','油漆','安装'].map((name,i)=>({id:'stage'+i,name,order:i,status:i<2?'completed':i===2?'active':'planned',progress:i<2?100:i===2?45:0}))");
      assert.ok(await ev("!!document.querySelector('.allocation') && document.querySelectorAll('.stage-track i').length===6"));
      await checkWidths("overview demo");
      await ev("localStorage.dark='true'");
      await fixture("for(let i=1;i<=5;i++)p.entries.push({...p.entries[0],id:'extra'+i,batch:'extra'+i,amount:100*i})");
      assert.ok(await ev("!!document.querySelector('.shell.dark .allocation')"));
      await checkWidths("overview budget summary");
      await ev("document.querySelector('.home-money [aria-label=隐藏金额]').click()");
      assert.ok(await ev("!document.querySelector('.allocation') && !document.querySelector('.overview').innerText.includes('¥')"));
      await ev("document.querySelector('.home-money [aria-label=显示金额]').click()");
      const countTasks = () => ev("document.querySelectorAll('.home-tasks .line').length");
      const checkHomeLayout = async () => {
        for (const width of [375, 390, 430, 801, 1350]) {
          await call("Emulation.setDeviceMetricsOverride", {
            width, height: 820, deviceScaleFactor: 1, mobile: false,
          });
          await delay(80);
          const layout = await ev(`(() => {
            const sections = [".hero", ".home-dashboard", ".home-purchases", ".home-recent"]
              .map(selector => document.querySelector(".overview " + selector))
              .filter(Boolean).map(section => section.getBoundingClientRect());
            const card = document.querySelector('.home-tasks');
            const list = card.querySelector('.home-task-list');
            const title = card.querySelector('h2');
            const top = title.getBoundingClientRect().top;
            list.scrollTop = list.scrollHeight;
            return {
              height: card.offsetHeight,
              leftHeight: document.querySelector('.home-left').offsetHeight,
              scrolled: list.scrollTop > 0,
              titleFixed: title.getBoundingClientRect().top === top,
              split: document.querySelector('.home-tasks').getBoundingClientRect().left > document.querySelector('.home-money').getBoundingClientRect().right,
              stacked: sections.every((rect, i) => Math.abs(rect.left-sections[0].left)<1 && Math.abs(rect.width-sections[0].width)<1 && (!i || rect.top>sections[i-1].bottom)),
              columns: getComputedStyle(document.querySelector(".purchase-counts")).gridTemplateColumns.split(" ").length,
              overflow: document.documentElement.scrollWidth>innerWidth
            };
          })()`);
          assert.equal(layout.overflow, false, "overview overflow " + width);
          assert.equal(layout.split, width > 800);
          assert.equal(layout.height, width > 800 ? layout.leftHeight : 300);
          assert.ok(layout.titleFixed);
          if (await countTasks() >= 6) assert.ok(layout.scrolled);
          if (await countTasks() <= 1) assert.ok(!layout.scrolled);
          assert.ok(layout.stacked, "overview section order and width " + width);
          assert.equal(layout.columns, width > 800 ? 8 : 4, "purchase columns " + width);
        }
      };
      assert.ok(await countTasks() >= 6);
      assert.ok(await ev("document.querySelector('.home-tasks .line').innerText.includes('已逾期 2020-01-01')"));
      await checkHomeLayout();
      await ev("[...document.querySelectorAll('.home-tasks .line')].find(b=>b.innerText.includes('最晚下单')).click()");
      await until(()=>has("返回清单"));
      await click("总览");
      assert.ok(await countTasks() >= 6);
      for (const count of [3, 2, 1]) {
        await fixture("p.plans=p.plans.slice(0,"+count+");p.purchases[0].deadline=''");
        assert.equal(await countTasks(), count);
        await checkHomeLayout();
      }
      await fixture("p.plans=[];p.purchases=[];p.offers=[];p.entries=[];p.construction.inspections=[];p.construction.issues=[]");
      await until(() => ev("document.querySelector('.home-task-list')?.innerText.trim() === ''"));
      await checkHomeLayout();
      await checkWidths("overview empty");
      await ev("document.querySelector('.overview .quick button').click()");
      await until(() => ev("!!document.querySelector('.sheet select')"));
      await fill("金额（元）", "-1");
      await click("确认付款");
      await until(() => ev("!!document.querySelector('.sheet .warn')"));
      const homeEntryCount = () => ev("JSON.parse(localStorage.getItem('nestory:pages-demo:v1')).projects[0].entries.length");
      assert.equal(await homeEntryCount(), 0);
      await fill("金额（元）", "10");
      await ev("(()=>{const f=document.querySelector('.sheet');f.requestSubmit();f.requestSubmit()})()");
      await saved();
      assert.equal(await homeEntryCount(), 1);
      await fixture("const e=p.expenses[0];e.plan=10000;e.confirmed=12345;p.expenses=[e,{...e,id:'other',name:'其他',confirmed:10000}];p.construction.stages.forEach((s,i)=>{s.required=i<3;s.end=i<3?'2020-01-01':'2099-01-01'})");
      const taskText = () => ev("document.querySelector('.home-task-list').innerText");
      assert.equal(await countTasks(), 4);
      for (const label of ["预计超支","分类超支","泥瓦 · 施工延期","泥瓦 · 待验收","¥23.45"])
        assert.ok((await taskText()).includes(label), label);
      await checkHomeLayout();
      await ev("document.querySelector('.home-money [aria-label=隐藏金额]').click()");
      assert.ok(!(await taskText()).includes("¥"));
      await ev("document.querySelector('.home-money [aria-label=显示金额]').click()");
      for (const [label,path] of [["待验收","/inspection"],["施工延期","/logs"],["预计超支","/budget/details/detail"],["分类超支","/budget/analysis"]]) {
        await ev("[...document.querySelectorAll('.home-tasks .line')].find(b=>b.innerText.includes('"+label+"')).click()");
        await until(()=>ev("location.hash.includes('"+path+"')"));
        await ev("history.back()");
        await until(()=>has("采购概况"));
      }
      await fixture("p.expenses[0].plan=null;p.construction.stages[2].end=null;p.construction.inspections=[{id:'check',stage:'stage2',items:[],status:'draft'}]");
      assert.equal(await countTasks(),1);
      assert.ok((await taskText()).includes("未完成验收"));
      await fixture("p.permission={role:'viewer',finance:true}");
      assert.equal(await ev("!!document.querySelector('.overview .quick')"),false);
      assert.deepEqual(errors,[]);
      console.log("H02, H05, H06 OK");
      await Promise.race([call("Browser.close"),delay(1500)]);
      return;
    }
    if (process.env.NESTORY_TEST_MODAL_SCROLL === "1") {
      await checkModalScroll();
      await checkPageScroll();
      await Promise.race([call("Browser.close"), delay(1500)]);
      return;
    }
    await checkTimeline();
    if (process.env.NESTORY_TEST_LOG_PHOTOS === "1") {
      await checkPhotoScenario();
      assert.deepEqual(errors, []);
      console.log("C10 Pages OK");
      await Promise.race([call("Browser.close"), delay(1500)]);
      return;
    }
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
    await click("总览");
    await until(() => ev('!!document.querySelector(".home-recent")'));
    const metricValues = () =>
      ev(
        "[...document.querySelectorAll('.budget-metrics .stats button b, .home-numbers button b')].map(e=>e.textContent.trim())",
      );
    const metricLabels = () =>
      ev(
        "[...document.querySelectorAll('.budget-metrics .stats button, .home-numbers button')].map(e=>e.textContent.replace(e.querySelector('b').textContent,'').trim())",
      );
    const checkSummary = async () => {
      if (await ev("!!document.querySelector('.home-money')")) {
        assert.deepEqual(await metricLabels(), ["净已付", "待支付", "未分配"]);
        assert.deepEqual((await metricValues()).slice(0,2), ["¥18,000.00", "¥110,500.00"]);
        assert.ok(await has("预计结余"));
      } else {
        assert.deepEqual(await metricLabels(), ["预计支出", "已支出", "待付款"]);
        assert.deepEqual(await metricValues(), ["¥134,300.00", "¥18,000.00", "¥110,500.00"]);
        assert.ok(await has("剩余预算"));
      }
    };
    await checkSummary();
    await checkWidths("overview budget summary");
    assert.equal(await ev("document.querySelector('.balance small').innerText"),"预计超支");
    await ev("document.querySelector('.purchase-counts button:nth-child(2)').click()");
    await until(()=>ev("document.querySelector('[aria-label=状态筛选] [aria-pressed=true]')?.textContent.includes('待选购')"));
    await click("总览");
    await click("施工记录");
    await until(()=>ev("!!document.querySelector('.construction-form,dialog[aria-label=选择施工阶段][open]')"));
    await ev("document.querySelector('.construction-form [aria-label=取消],dialog[aria-label=选择施工阶段][open] [aria-label=关闭]')?.click()");
    await until(()=>ev("!document.querySelector('.construction-form,dialog[aria-label=选择施工阶段][open]')"));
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
          "document.querySelectorAll('.budget-metrics .stats button, .home-numbers button')[" +
            (source === "总览" ? [2,0,1][i] : i) +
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
    await ev("document.querySelector('.detail-back').click()");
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
      "document.querySelector('.page-detail footer .void-action').click()",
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
      "[...document.querySelectorAll('.popup[open] button')].find(e=>e.textContent.trim()==='退款').click()",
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
    assert.ok(await ev("!document.querySelector('.page-detail footer')"));
    assert.ok(
      await ev("!document.querySelector('.flow-list').innerText.includes('¥')"),
    );
    await ev("document.querySelector('.detail-back').click()");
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
      const expectedBg = await ev("getComputedStyle(document.querySelector('.budget-content')).backgroundColor");
      await ev("document.querySelector('.expense').click()");
      await until(() => ev("!!document.querySelector('.page-detail')"));
      const drawerBg = await ev(
        "getComputedStyle(document.querySelector('.page-detail')).backgroundColor",
      );
      assert.equal(drawerBg, expectedBg);
      await ev("document.querySelector('.detail-back').click()");
      await themeShot(themeIds[n] + "-budget");
      if (n === 1) {
        await click("资金流水");
        await checkWidths("dark flow");
        await ev("document.querySelector('.flow-list .expense').click()");
        assert.equal(
          await ev(
            "getComputedStyle(document.querySelector('.page-detail')).backgroundColor",
          ),
          expectedBg,
        );
        await ev("document.querySelector('.detail-back').click()");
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
  if (process.env.NESTORY_TEST_ROUTES === "1") { await checkRouting(); return; }
  if (process.env.NESTORY_TEST_LOG_PHOTOS === "1") {
    await checkPhotoScenario();
    assert.deepEqual(errors, []);
    console.log("C10 API OK");
    await Promise.race([call("Browser.close"), delay(1500)]);
    return;
  }
  if (process.env.NESTORY_TEST_MODAL_SCROLL === "1") {
    await checkModalScroll();
    await checkPageScroll();
    await Promise.race([call("Browser.close"), delay(1500)]);
    return;
  }
  if (process.env.NESTORY_TEST_PRICE === "1") { await checkPriceSelection(); return; }
  if (process.env.NESTORY_TEST_CHARTS === "1") {
    await click("预算");
    await click("费用分析");
    await until(()=>has("添加费用后可查看分类占比和预算偏差"));
    await checkWidths("empty analysis");
    await click("预算明细");
    await click("添加首个预算分类");
    await fill("名称", "测试分析分类");
    await click("确认分类");
    await saved();
    await click("新增费用");
    await fill("名称", "测试分析费用");
    await ev("(()=>{const e=document.querySelectorAll('.sheet input[inputmode=decimal]')[2];e.value='100';e.dispatchEvent(new Event('input',{bubbles:true}))})()");
    await click("确认新增费用");
    await saved();
    await click("费用分析");
    await until(()=>ev("!!document.querySelector('.expense-chart[data-kind=amount] svg')"));
    await checkWidths("zero net chart");
    await click("预算偏差");
    await until(()=>has("暂无已填写计划的分类"));
    await click("预算明细");
    await ev("history.back()");
    await until(()=>ev("!!document.querySelector('.expense-chart[data-kind=amount] svg')"));
    assert.deepEqual(errors,[]);
    console.log("UI04 local charts OK: empty, zero amount, missing plan, all widths and history return");
    await Promise.race([call("Browser.close"),delay(1500)]);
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
  await until(() => ev("!!document.querySelector('.page-detail')"));
  await ev("document.querySelector('.detail-back').click()");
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
  const flowDetail = () => ev("document.querySelector('.page-detail').innerText");
  assert.match(await flowDetail(), /付款金额[\s\S]*历史补录[\s\S]*统计截止日[\s\S]*2026\.01\.01/);
  await checkWidths("opening detail");
  await ev("[...document.querySelectorAll('.page-detail button')].find(b => b.textContent.trim() === '退款').click()");
  assert.ok(await ev("document.querySelectorAll('.sheet select')[1].value"));
  await fill("金额（元）", "1");
  await click("确认退款");
  await saved();
  await selectFlow("流水类型筛选", "退款");
  await until(() => ev("document.querySelector('.flow-row b')?.innerText === '+¥1.00'"));
  assert.equal(await ev("document.querySelectorAll('.flow-row').length"), 1);
  await click("预算明细");
  await ev("document.querySelector('.expense').click()");
  assert.equal(await ev("document.querySelector('.page-detail').innerText.includes('历史补录')"), false);
  assert.ok(await ev("[...document.querySelectorAll('.page-detail .record')].some(x=>x.innerText.includes('付款') && x.innerText.includes('−¥5.00'))"));
  assert.ok(await has("−¥5.00"));
  await ev("document.querySelector('.detail-back')?.click()");
  await until(() => ev("!document.querySelector('.page-detail')"));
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
      "(async()=>{const r=await fetch(document.querySelector('.page-detail a').href);return btoa(String.fromCharCode(...new Uint8Array(await r.arrayBuffer())))})()",
    ),
    proofBytes,
  );
  await ev("document.querySelector('.detail-back').click()");
  await ev("document.querySelector('.flow-row .dots').click()");
  assert.ok(await ev("!!document.querySelector('.popup[open] a[rel]')"));
  await ev("document.querySelector('.popup[open] .void-action').click()");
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
  await until(() => has("实际进度：0% → 75%"));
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
  await checkMultiPhotoDraft();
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
  assert.equal(await ev('document.querySelector(".activity button").innerText.trim()'),"日志 3");
  await ev('document.querySelector(".construction-stage").click()');
  await until(() => has("现场测试日志"));
  await until(() => has("实际进度：75% → 80%"));
  await checkSavedPhotos();
  await click("返回阶段");
  await ev('document.querySelector(".shortcuts .square").click()');
  await click("新建验收");
  await fill("验收模板","材料进场");
  await until(()=>ev("document.querySelectorAll('.construction-form article').length===3"));
  await fill("检查内容","自定义");
  await fill("验收模板","安装与交付");
  assert.equal(await ev("document.querySelectorAll('.construction-form article').length"),6);
  await checkWidths("inspection template");
  await ev("document.querySelector('.construction-form [aria-label=取消]').click()");
  await saved();
  await ev('document.querySelector(".shortcuts .square").click()');
  await click("新建验收");
  await fill("验收名称", "测试验收");
  await fill("检查内容", "测试检查项");
  await fill("检查结果", "fail");
  await fill("结果说明", "需整改");
  await click("提交验收");
  await saved();
  await ev('document.querySelector(".construction-stage").click()');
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
  await until(() => ev("document.querySelector('header nav .on').textContent.trim()==='施工'"));
  await call("Page.navigate", { url: testUrl + "budget/flows" });
  await until(() => ev('location.pathname==="/construction/stages" && document.querySelector("header nav .on")?.textContent.trim()==="施工"'));
  assert.equal(await ev('!!document.querySelector(".budget-content")'), false);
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
