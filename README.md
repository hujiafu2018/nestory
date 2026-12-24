# Nestory · V0.1 B1 本地试用版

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
- 当前支持采购决策，尚未实现订单、交付、工程报价单核验、施工验收、导入导出和自动备份。原设计资料在 design/Nestory 下。

## 开发与验证

修改源码后在项目根目录运行 npm ci、npm test、npm run build，再运行 npm start。浏览器回归需 Python Playwright 和 Chromium，设置 CHROMIUM 为可执行文件路径后运行 python tests/browser.py。测试占用 4188 端口，使用临时数据库。

变更与验收范围见 CHANGELOG.md。测试环境为 Linux、Node.js 24 与无头 Chromium。未在 Windows、真实手机和 Safari 上执行。


## GitHub Pages 前端部署（nestory）

仓库建议命名为 `nestory`，项目站点默认地址为
`https://<GitHub用户名>.github.io/nestory/`。本地构建及启动仍使用根路径和同源 API。

1. 在 GitHub 仓库的 Settings → Pages 中，将 Build and deployment 的 Source 设置为 GitHub Actions。
2. 提交代码到主分支（master 或 main）；`.github/workflows/deploy-pages.yml` 自动执行锁定依赖安装、测试、构建及发布。也可在 Actions 页面手动触发。
3. 如已有可供浏览器安全访问的 HTTPS API，可在 Settings → Secrets and variables → Actions → Variables 中配置 `VITE_API_BASE_URL`，值为服务的 HTTPS 来源（例如 `https://api.example.com`），不带 `/api/v1` 或其他路径，再重新执行部署。该值会进入公开前端产物，不得填入口令或密钥。
4. 未配置 API 时只发布前端入口并明确提示不能登录。GitHub Pages 不运行 Node.js、SQLite 或凭证存储。当前后端继续使用同源 Cookie、Origin 和 CSRF 校验，尚未实现跨源部署。后续正式接入独立 API 时需配置 HTTPS、严格来源白名单、CORS 与同站 Cookie（建议同一注册域名下的自定义子域），并验证 Safari 登录及凭证下载。不要仅通过关闭安全校验或放宽 Cookie 来实现跨站登录。

在本地预览 Pages 构建：

```powershell
yarn build:pages
yarn vite preview --mode pages
```

默认 Pages 前缀为 `/nestory/`；CI 自动按 configure-pages 返回的站点路径构建（含自定义域名场景）。普通 `yarn build` 不受影响。严禁将 `data/`、数据库、口令或凭证纳入 Git 或 Pages 构建产物。