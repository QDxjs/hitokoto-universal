# 一言 · 全站通用版

在网页顶部或底部显示一言随机句子的用户脚本，支持分类筛选、自动刷新、站点规则和外观设置。当前版本：**v2.4.0**，采用 [MIT 许可证](LICENSE) 开源。

- [源码仓库](https://github.com/QDxjs/hitokoto-universal)
- [安装脚本](https://raw.githubusercontent.com/QDxjs/hitokoto-universal/main/hitokoto-universal.user.js)
- [问题反馈](https://github.com/QDxjs/hitokoto-universal/issues)

## 使用与升级

先安装支持 GM 接口的用户脚本管理器（例如 Tampermonkey），再点击上方“安装脚本”，按管理器提示确认安装。脚本入口是 `hitokoto-universal.user.js`，无需构建。

已有旧版时，将它作为原脚本的升级版本导入用户脚本管理器。保持替换原脚本，以便沿用同一脚本的 GM 存储；如果另建为独立脚本，其存储未必与原脚本共用。

点击一言换句，右键打开设置，也可使用脚本管理器菜单。总开关与站点规则分开控制：站点允许不代表总开关已启用。

v2.4.0 保留原 `hitokoto_config` 存储键。站点快捷菜单仅切换当前精确域名的例外，不再重写全站/白名单/黑名单模式及已有名单；通配符命中的域名也可单独启停。设置中的“恢复当前站点规则”会在保存后清除当前域名例外。

新增的菜单注销与配置监听授权，可能需要脚本管理器在升级时确认。尚需在真实脚本管理器中验收跨标签同步、视频全屏和代表性网站后再发布到 Greasy Fork。

## Greasy Fork 源代码同步

在 Greasy Fork 创建或编辑脚本时，将下面的安装链接填入“源代码同步”，按页面提示导入并设置同步：

```text
https://raw.githubusercontent.com/QDxjs/hitokoto-universal/main/hitokoto-universal.user.js
```

这个地址对应 `main` 分支上的完整用户脚本。后续修改脚本时，更新脚本头的 `@version`，同步更新 `package.json` 与 `CHANGELOG.md`，验证后推送到 `main`，供 Greasy Fork 拉取新版本。

GitHub 源码公开与 Greasy Fork 上架是两个步骤；本仓库提供同步源，Greasy Fork 的导入及发布需在对应账户内完成。当前尚未发布到 Greasy Fork。

## 功能与权限

- 点击浮动条换句，右键或通过脚本管理器菜单打开设置。
- 支持 11 种分类、顶部/底部位置、字号、透明度、背景和自动刷新。
- 支持全站、白名单、黑名单及精确域名例外。
- 使用 Shadow DOM 隔离界面样式，兼容常见 SPA 场景；后台及全屏时暂停刷新。
- 设置保存在脚本管理器的 GM 存储中；可用时通过配置监听同步到其他标签页。

脚本匹配 HTTP/HTTPS 网页，使用 `GM_xmlhttpRequest` 请求 `https://v1.hitokoto.cn/` 获取句子，使用 GM 存储和菜单 API 提供配置功能。当前代码没有引入第三方 JavaScript 依赖。

## 开发与验证

需要 Node.js 22+ 以及已安装的 Edge 或 Chrome；不需要 `npm install`。

```sh
npm run check
npm test
```

测试运行器自动寻找浏览器，也可通过 `BROWSER_PATH` 指定 Chromium 浏览器程序。测试启动独立的隐藏无头浏览器，只使用本机夹具页面、模拟 GM 存储和请求，不发送真实一言 API 请求，不接触个人浏览器配置。临时配置目录仅建立在 `.test-output/` 内，退出后清理该临时目录。

回归结果保存在 `.test-output/results.json`；桌面/手机截图保存在同目录。当前 23 项回归覆盖规则切换、监听清理、SPA、Shadow DOM、可见性/全屏、跨标签事件处理、请求生命周期及配置边界。

## 文档

- `code_artifact.md`：更新后的迭代规划与各阶段实现状态。
- `ITERATION_REVIEW.md`：对规划的逐项评估、设计取舍、验证结果和兼容边界。
- `CHANGELOG.md`：可用于发布说明的变更记录。

## 许可证与内容来源

仓库代码采用 [MIT License](LICENSE)。一言内容由 [一言 API](https://hitokoto.cn/) 提供；API 返回内容的权利不因本仓库的代码许可证而改变。
