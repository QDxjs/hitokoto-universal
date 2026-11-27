# 《一言 · 全站通用版》脚本迭代与优化方案

> **当前源码版本**：v2.5.0；更新于 2026-11-27。下列当前迭代状态不代表实装或线上发布认证。

## 当前迭代：v2.5.0 可用性与内容体验

- [x] 多分类配置迁移、规范化与重复 `c` 参数请求；保留旧存储键和单分类兼容字段。
- [x] 作者 / 作品完整出处、纯文本展示及带确认和错误提示的剪贴板复制。
- [x] 原生按钮键盘操作、设置字段标签及模态焦点循环；复制 / 设置 / 临时隐藏收进“⋯”，桌面悬停 / 聚焦显示入口，触屏可点，菜单不撑高正文且按视口避让。
- [x] 单标签最小请求间隔、带抖动的失败退避与 429 冷却，统一调度并覆盖分类切换。
- [x] 跟随系统 / 深色 / 浅色主题，减少动画偏好和打印隐藏。
- [x] 独立外观预览；取消回到最新持久配置；RGB 与背景透明度独立合并。
- [x] CDP 超时与断连处理、Node 单元测试、扩展浏览器回归与版本一致性检查。
- [x] 增加 Windows / Node.js 22、24 的 CI 配置；远程矩阵结果待推送后确认。
- [ ] 按 `RELEASE_CHECKLIST.md` 完成真实脚本管理器升级、授权、双标签、全屏及网站实装验收。
- [ ] 完成远程 CI、版本标签及公开发布；Greasy Fork 需在对应账户中单独操作。

## 当前设计约束

1. 保持单文件、无构建、无第三方运行依赖；不引入界面框架。
2. 配置仍使用 `hitokoto_config`；载入只在内存中迁移，保存时写入 `schemaVersion: 2`。
3. 分类规范化为去重排序数组，以集合键隔离请求，等价选择顺序不触发额外请求。
4. 预览只改变外观有效值；开关、分类、周期刷新和站点规则保存后生效。
5. 保存前重读配置并合并已编辑的字段 / 背景分量，但不承诺 GM 整对象写入具有原子性。
6. 请求最小间隔、失败退避和服务端冷却不能被菜单、按钮、分类切换绕过；隐藏时停止调度。
7. 自动刷新为 0 时不周期重试失败；必需的首屏 / 新分类请求可等待允许时间后执行。
8. 临时隐藏仅为当前页面内存状态，不写入站点规则或全局开关。

## 后续增量

- **离线恢复**：先定义独立存储版本、分类隔离、容量、过期与内容去重，再引入小型缓存池。
- **收藏与导出**：复用规范化句子结构，先确定 UUID / 内容去重及并发记录策略，再提供管理和导出。
- **定位与避让**：根据真实网站验收记录评估拖拽需求，处理安全区、视口缩放及持久位置越界恢复。
- **自定义 API**：单独设计授权域名、响应适配和错误策略，避免一次升级混入过宽权限。

---

## 历史附录：v2.3 → v2.4 初始规划

以下内容保留原规划背景与当时的实施标记，不作为 v2.5 的待办清单。最新实现与发布状态以上文及 `RELEASE_CHECKLIST.md` 为准。

> **基于版本**：`v2.3` (`hitokoto-universal.user.js`)  
> **文档定位**：技术架构重构与产品功能演进规划  
> **评估与执行更新**：2026-11-26；工作区已实现 `v2.4.0`，完成 23 项浏览器回归，尚未发布到 Greasy Fork。详见 `ITERATION_REVIEW.md` 与 `CHANGELOG.md`。

---

## 一、 现状评估

当前 v2.3 版本已经具备完整的基础功能闭环：支持 11 种分类筛选、自动刷新、全站/白名单/黑名单匹配、可视化设置面板以及初步的 SPA 兼容。

但在 `@match *://*/*` 的全站通用场景下，仍存在**宿主样式干扰、后台重复请求、全屏交互以及部分边界逻辑风险**。后台并发可能增加 API 限流风险，但尚无请求日志证明当前已触发 429；全屏遮挡也取决于浏览器和全屏元素，需按场景验收。本方案旨在分阶段提升脚本的稳定性与交互体验。

---

## 二、 优先修复的潜在缺陷（Bug 修复清单）

在迭代新功能前，建议优先修复以下已定位的逻辑缺陷：

| 优先级 | 问题模块 | 缺陷现象与成因 | 修复方案 |
| :---: | :--- | :--- | :--- |
| **P1** | 油猴菜单站点快捷开关 | 在白名单模式下点击“在当前站点禁用”会强行将 `siteMode` 改为 `blacklist`，导致原白名单失效；且菜单文案注册后不会随状态更新。 | 保留 `siteMode` 和 `siteList`，以精确域名的 `siteOverrides` 覆盖当前站点，兼容通配符命中；再次切换回默认行为时移除冗余例外。动态刷新菜单，缺少注销 API 时使用静态“切换”文案。 |
| **P1** | 设置面板事件泄漏 | `openSettings()` 注册了全局 `keydown` (`Escape`) 监听，但通过点击关闭按钮、遮罩层或保存按钮关闭面板时未移除监听，反复开关会造成内存与事件堆积。 | 封装统一的 `closeSettings()` 方法，在销毁 DOM 节点的同时调用 `document.removeEventListener` 清理监听。 |
| **P1** | SPA 监控热启动失效 | 脚本入口若检测到当前站点初始被禁用会直接 `return`，导致用户后续通过油猴菜单启用后，`setupSPAWatcher()` 从未被初始化。 | 将 `setupSPAWatcher()` 移入 `applyConfigChange()` 或在开启启用状态时按需挂载。 |
| **P2** | 数值回退与边界校验 | 当前 `parseInt(...) || 0` 不会把合法的 0 改成非零值，原描述偏向未来风险；实际问题是表单保存后未统一校验、`zindex` 未检查有限值、部分 UI 与存储范围不一致。 | 载入与保存统一使用 `Number.isFinite()`、范围钳制和字段校验；合法 0 原样保留，空输入使用明确默认值，正刷新间隔最低 1 秒。 |

---

## 三、 架构与性能深度优化（核心升级）

全站通用脚本的核心目标为**“尽量隔离样式、低资源开销、高兼容性”**。Shadow DOM 不是安全边界，也不能保证宿主元素及根节点不受页面影响，建议进行以下底层重构：

### 1. Shadow DOM 样式隔离
* **痛点**：目前通过 `GM_addStyle` 直接向宿主页面注入样式，极易受目标网站激进的全局 CSS（如表单控件重置、全局字号/字体覆盖）影响，导致设置面板错位或一言条变形。
* **方案**：
  * 创建宿主容器 `<div id="hito-universal-host"></div>` 并挂载 `attachShadow({ mode: 'open' })`。
  * 将样式、浮动条及设置面板全部移入 ShadowRoot 内部，避免普通页面选择器直接命中内部控件；同时重置宿主元素样式及继承值，明确宿主和内部控件的点击穿透规则。
  * 将宿主节点挂载在 `document.documentElement`（`<html>` 根节点）而非 `document.body` 下，天然避开绝大多数 React/Vue/Next.js 框架对 `<body>` 或 `#app` 的替换冲刷，大幅降低 `MutationObserver` 的监控开销。

### 2. 智能感知与资源节流
* **全屏自动避让**：监听 `fullscreenchange` 事件，在视频播放或网页全屏演示（`document.fullscreenElement` 存在）时自动隐藏一言浮动条，避免遮挡字幕与画面。
* **后台标签页休眠（Page Visibility API）**：在 `document` 上监听 `visibilitychange`。不可见时暂停定时器并取消在途请求，前台恢复计时；已有句子时不立即补刷，避免切换标签集中请求。该措施降低后台流量，不等于跨窗口全局限流。
* **跨标签页实时同步**：声明 `@grant GM_addValueChangeListener`，监听 `hitokoto_config` 变更。在任意标签页修改外观或开关状态，其余已打开页面可实时热更新，无需刷新。

### 3. 请求与渲染体验优化
* **原生多分类支持**：一言 API 原生支持 `?c=a&c=d&c=i` 多分类组合查询。取消现有 `split(',')[0]` 的单选截断，升级为多分类勾选。
* **无闪烁切换过渡**：取消请求期间将内容替换为 `加载中...` 的做法（该做法会导致容器宽度剧烈收缩抖动）。改为请求期间保持原句显示并微降透明度，待新数据返回后再直接替换文本并触发淡入动画。

---

## 四、 交互与功能体验迭代（产品拓展）

| 功能模块 | 迭代特性 | 具体实现与交互价值 |
| :--- | :--- | :--- |
| **避让与定位** | 悬停工具栏 / 临时隐藏 / 自由拖拽 | 悬停一言条时在右侧浮现轻量操作按钮：`[复制]` `[收藏]` `[× 本次访问隐藏]`；支持按住快捷键或拖拽把手自由调整位置并记忆坐标，避免遮挡网页顶部导航栏。 |
| **内容增强** | 完整出处拼合 & 一键复制 | 充分利用 API 返回的 `from_who`（作者/角色）与 `from`（作品），支持格式化显示为 `—— 作者《作品》`；点击复制图标写入剪贴板并弹出轻提示 Toast。 |
| **设置面板** | 滑块实时预览 + 夜间模式适配 | 拖动字号、透明度、模糊度滑块时实时渲染到一言条（取消则回滚原配置）；设置面板引入 `@media (prefers-color-scheme: dark)` 适配系统深色模式。 |
| **离线容灾** | 本地缓存池 + 自定义 API 源 | 每次成功请求后缓存最近 20~50 条句子到本地，断网或接口超时时降级从缓存池随机展示；在高级设置中开放自定义 API URL（兼容自建一言服务或古诗词接口）。 |
| **个人词库** | 句子收藏夹 & 配置导入导出 | 支持一键收藏心动句子，在设置面板中新增“收藏夹”标签页进行浏览、删除，并支持将收藏列表及脚本配置导出为 JSON / Markdown。 |

---

## 五、 关键技术改造参考（核心骨架）

以下为原规划中的概念参考，不能作为可直接替换的成品：尚未包含宿主重置、全部 DOM 查询迁移、宿主移除恢复、在途请求取消、旧回调丢弃和跨标签草稿冲突处理。生产实现以工作区 `hitokoto-universal.user.js` 为准。

```javascript
// 1. Shadow DOM 容器初始化（挂载至 documentElement 防 SPA 冲刷）
let shadowRoot = null;
function getShadowRoot() {
    let host = document.getElementById('hito-universal-host');
    if (!host) {
        host = document.createElement('div');
        host.id = 'hito-universal-host';
        host.style.cssText = 'position:fixed;z-index:' + CONFIG.zindex + ';pointer-events:none;inset:0;';
        document.documentElement.appendChild(host);
        shadowRoot = host.attachShadow({ mode: 'open' });
        const style = document.createElement('style');
        style.textContent = CSS_CONTENT; // 内部可交互元素需显式声明 pointer-events: auto
        shadowRoot.appendChild(style);
    }
    return shadowRoot || host.shadowRoot;
}

// 2. 页面可见性节流：切入后台暂停刷新，切回前台恢复
document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
        if (refreshTimer) { clearInterval(refreshTimer); refreshTimer = null; }
    } else {
        setupTimer();
    }
});

// 3. 全屏状态感知：全屏看视频/演示时自动隐藏
document.addEventListener('fullscreenchange', () => {
    const root = getShadowRoot();
    const bar = root && root.getElementById('hito-bar');
    if (bar) {
        bar.style.display = document.fullscreenElement ? 'none' : 'flex';
    }
});

// 4. 跨标签页配置热同步（需在元数据头部添加 @grant GM_addValueChangeListener）
if (typeof GM_addValueChangeListener === 'function') {
    GM_addValueChangeListener('hitokoto_config', (name, oldVal, newVal, remote) => {
        if (remote) {
            CONFIG = validateConfig(newVal);
            applyConfigChange();
        }
    });
}
```

---

## 六、 版本演进路线图（Roadmap）

- [x] **v2.4.0 · 稳定性与架构升级版（本地实现及自动回归完成，实装验收和发布待完成）**
  - 修复油猴站点快捷开关逻辑、Esc 监听泄漏及 SPA 监控热启动问题
  - 迁移至 `documentElement` + Shadow DOM 样式隔离架构
  - 接入后台标签页暂停刷新、全屏自动隐藏与跨标签页配置同步
- [ ] **v2.5 · 交互与视觉体验版**
  - 分类筛选升级为多选胶囊标签，支持 API 多分类拼接请求
  - 补全 `from_who` 作者字段展示，优化无抖动加载过渡效果
  - 设置面板支持滑块实时预览与深色模式自动适配
- [ ] **v3.0 · 完整功能生态版**
  - 上线悬停快捷工具栏（一键复制、单次隐藏、收藏句子）与自由拖拽定位
  - 新增本地离线句子缓存池与自定义 API 源配置
  - 新增句子收藏夹管理面板及配置/词库导入导出功能

---

## 七、 本轮边界与后续验收

- 2026-11-26：工作区以已核对的 v2.3 源文件为基线完成 v2.4.0；原始文件未覆盖，线上版本未操作。
- 已增加规划外但与稳定性直接相关的修复：过期请求隔离、HTTP/JSON 错误处理、429 冷却、保留上一句、设置草稿与已接收远程配置的按字段合并、移动端字号范围一致性。
- 回归测试使用真实 Chromium DOM、CSS 和 MutationObserver；GM 接口、可见性与全屏状态在测试中模拟，不等同于 Tampermonkey/Violentmonkey 的实装兼容认证。
- 发布前仍需实装验收新增授权、两标签页真实配置同步、真实视频全屏以及代表性网站。暂不承诺绝对样式隔离和全局请求配额协调。
- v2.5 保持聚焦多分类、完整来源、可回滚实时预览与深色模式。v3.0 的自定义 API 需先明确授权域名和响应适配协议；收藏及导入导出需补充数据结构版本、去重、容量及导入校验。
