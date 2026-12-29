from playwright.sync_api import sync_playwright
import tempfile,subprocess,os,time,shutil
with tempfile.TemporaryDirectory() as folder,sync_playwright() as pw:
 def start():
  proc=subprocess.Popen(['node','server.mjs'],env={**os.environ,'PORT':'4188','NESTORY_DIR':folder,'NODE_ENV':'test','NESTORY_BACKUP_DIR':''})
  time.sleep(.45)
  return proc
 proc=start()
 browser=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM'),args=['--no-sandbox','--disable-gpu'])
 def login(w):
  page=browser.new_page(viewport={'width':w,'height':820})
  page.set_default_timeout(3200)
  page.on('pageerror',lambda error:print(error))
  page.goto('http://127.0.0.1:4188')
  if not getattr(login,'registered',False):
   page.get_by_text('注册账号',exact=True).click()
   page.locator('input[type=tel]').fill('13900000001')
   page.locator('[autocomplete=one-time-code]').fill('999999')
   page.locator('#login-password').fill('browser-qa-password')
   page.get_by_text('确认注册',exact=True).click()
   page.get_by_text('设置成功',exact=False).wait_for()
   login.registered=True
  page.locator('input[type=tel]').fill('13900000001')
  page.locator('#login-password').fill('browser-qa-password')
  page.get_by_text('登录',exact=True).click()
  return page
 p=login(390)
 def click(t):p.get_by_text(t,exact=True).first.click()
 def fill(n,v):p.locator('.sheet input').nth(n).fill(v)
 def submit():
  p.locator('.sheet .primary').click()
  p.locator('.sheet').wait_for(state='hidden')
 try:
  click('创建项目');fill(0,'新居计划');fill(1,'100000');submit()
  click('添加首个预算分类');fill(0,'基础装修');submit()
  click('新增费用');fill(0,'室内门');fill(1,'8000');fill(3,'6000');submit()
  click('记一笔');fill(0,'2000');p.locator('[type=file]').set_input_files('public/home.png')
  p.context.set_offline(True);p.locator('.sheet .primary').click();p.locator('.sheet .warn').wait_for()
  assert p.locator('.sheet input').first.input_value()=='2000'
  p.context.set_offline(False);submit()
  click('退款');fill(0,'500');p.locator('.sheet select').last.select_option(index=1);submit()
  p.get_by_text('¥1,500.00',exact=True).first.wait_for()
  p.screenshot(path='/tmp/ui.png')
  for w in (375,390,430,1350):
   p.set_viewport_size({'width':w,'height':820})
   for t in ('预算','采购','施工','我的','总览'):
    click(t)
    assert p.evaluate('document.documentElement.scrollWidth<=innerWidth'),(w,t)
   click('记一笔');p.locator('.sheet input').first.press_sequentially('100.10')
   assert p.locator('.sheet .primary').is_visible()
   p.get_by_label('取消').click()
  proc.terminate();proc.wait();proc=start()
  p=login(1350)
  p.get_by_text('¥1,500.00',exact=True).first.wait_for()
  assert '94,000.00' in p.inner_text('body') and '4,500.00' in p.inner_text('body')
  click('预算');click('资金流水')
  p.locator('.flow-row .expense').filter(has_text='付款').first.click()
  r=p.request.get('http://127.0.0.1:4188'+p.get_by_role('link',name='查看凭证').get_attribute('href'))
  assert r.body()==open('public/home.png','rb').read()
  p.get_by_label('关闭流水详情').click()
  print('OK restart, proof, totals, offline, layouts')
  click('采购');click('新增采购');fill(0,'窗帘');submit()
  click('窗帘')
  for i in range(3):
   click('添加方案');fill(0,'方案'+str(i));fill(1,str(300+i));fill(2,'2');fill(3,'米')
   p.get_by_label('参数名称 1').fill('质保')
   p.get_by_label('参数内容 1').fill('三年')
   if i==0:
    p.context.set_offline(True);p.locator('.sheet .primary').click();p.locator('.sheet .warn').wait_for()
    assert p.locator('.sheet input').first.input_value()=='方案0'
    p.context.set_offline(False)
   submit()
  p.get_by_text('比最低价').wait_for()
  for w in (375,390,430,768,1350):
   p.set_viewport_size({'width':w,'height':820})
   assert p.evaluate('document.documentElement.scrollWidth<=innerWidth'),w
   click('添加方案');p.get_by_label('取消').click()
  click('选定方案');fill(0,'尺寸合适');submit()
  click('确认预算费用');fill(0,'核对成交价');submit()
  p.get_by_text('更新独立费用').wait_for()
  click('‹ 返回清单');p.locator('[type=search]').fill('不存在')
  p.get_by_text('没有符合条件的采购项').wait_for()
  p.reload();click('采购');click('窗帘')
  p.get_by_text('更新独立费用').wait_for()
  click('总览');p.get_by_text('¥4,800.00',exact=True).wait_for()
  print('OK B05 purchase flow')
 except Exception:
  print(p.inner_text('body'));raise
 finally:
  proc.terminate();proc.wait();browser.close()
