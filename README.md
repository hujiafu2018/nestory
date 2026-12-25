# Nestory · V0.1 C1 本地试用版

## 在 Windows 上启动

1. 安装 Node.js 24。将压缩包完整解压到一个可写、长期保留的文件夹。内含构建产物，直接启动无需 npm install。
2. 双击 Start.cmd，首次按提示设置至少 10 个字符的业主口令。输入不会显示，请自行妥善保存。若系统禁止运行脚本，可在当前目录打开 PowerShell，运行下方命令。
3. 保留终端窗口，浏览器访问 http://127.0.0.1:4173 。按 Ctrl+C 停止。以后从同一目录启动使用原口令。

```powershell
# 仅首次需要设置口令
$secret = Read-Host 'Password' -AsSecureString
$env:NESTORY_PASSWORD = [System.Net.NetworkCredential]::new('', $secret).Password
node server.mjs
```

本机单业主模式。数据、凭证和口令校验信息保存在 data 目录。换版本前停服并复制整个目录留档。没有云同步、找回口令或自动备份。请先用测试数据体验，勿公开暴露服务。

## 首次体验

- 创建空白项目，在总览添加首个预算分类。可以在「我的」添加空间。
- 进入「采购」新增商品，点开卡片，添加两到四份报价。总报价须自行核对是否含运费、安装费及优惠。分项模式中没有发生的费用填 0。数量最多三位小数，金额最多两位小数。
- 参数按每行“名称=内容”输入，同名属性自动对齐。手机左右滑动对比表。差额只校验同数量、同单位和已知总价，材质和服务范围仍需人工核对。
- 选定方案并填写原因。若尚无对应费用，可在详情单独确认预算费用。更换方案须再次确认才会更新原独立明细。已关联普通费用的商品请在预算页核对整项。付款与退款在预算台账登记。
- 进入「施工」新增自定义阶段，按现场实际手动更新状态和进度，记日志或新建验收。验收失败自动产生整改任务，提交整改后须复验通过才能关闭。必验阶段不可提前完工；日志、验收与整改可留存照片。首页可查看施工进度和未结验收、整改。
- 当前尚未实现采购订单及交付、工程报价单核验、验收模板库、独立验收、导入导出和完整备份恢复。原设计资料在 design/Nestory 下。

## 开发与验证

修改源码后在项目根目录运行 npm ci、npm test、npm run build，再运行 npm start。浏览器回归需 Python Playwright 和 Chromium，设置 CHROMIUM 为可执行文件路径后运行 python tests/browser.py。测试占用 4188 端口，使用临时数据库。

施工专用浏览器回归：普通构建后执行 `node tests/construction-browser.cjs`，需要 Edge 或通过 `CHROMIUM` 指定 Chromium 可执行文件；使用隔离临时项目、4191 及 9291 端口。变更与验收范围见 CHANGELOG.md。C1 已在 Windows、Node.js 22.14 和无头 Edge 中验证，但真实手机及 Safari 尚未验证。


## GitHub Pages 前端部署（nestory）

仓库建议命名为 `nestory`，项目站点默认地址为
`https://<GitHub用户名>.github.io/nestory/`。本地构建及启动仍使用根路径和同源 API。

1. 在 GitHub 仓库的 Settings → Pages 中，将 Build and deployment 的 Source 设置为 GitHub Actions。
2. 提交代码到主分支（master 或 main）；`.github/workflows/deploy-pages.yml` 自动执行锁定依赖安装、测试、构建及发布。也可在 Actions 页面手动触发。
3. Pages 构建固定为公开演示模式，无需登录或配置 API；访问即进入合成示例项目。预算、资金流水、付款计划、采购比价、施工日志、验收及整改复验等已实现功能支持在浏览器中体验，修改保存在当前浏览器的独立存储中。换设备或清除站点数据不会同步；可在「我的」中恢复演示数据。凭证和施工照片也仅保存在浏览器内，受浏览器容量限制，请勿填入真实隐私信息。
4. 普通 `yarn build` 仍需使用原有口令登录与 Node.js、SQLite 同源 API。Pages 构建不读取 `VITE_API_BASE_URL`，不发起真实 API 请求。后续如另行部署正式在线服务，应使用普通构建并完成 HTTPS 与正式认证方案，不应将公开演示模式连接正式数据。

在本地预览 Pages 构建：

```powershell
yarn build:pages
yarn vite preview --mode pages
```

默认 Pages 前缀为 `/nestory/`；CI 自动按 configure-pages 返回的站点路径构建（含自定义域名场景）。普通 `yarn build` 不受影响。严禁将 `data/`、数据库、口令或凭证纳入 Git 或 Pages 构建产物。

### Pages 个人清单

选择“导入个人清单”并打开 Nestory 期初清单 v1 JSON 文件。仅在可信设备上使用。个人清单与示例分开存储，返回演示后可再次打开。数据不上传，不会自动同步，浏览器清理网站数据后会丢失。浏览器本地存储没有密码保护，同一浏览器的使用者以及同源脚本可读取。请妥善保留原文件，不要提交至 Git。已导入时禁止覆盖，可在个人清单的“我的”中确认移除，移除会丢失本机编辑。
