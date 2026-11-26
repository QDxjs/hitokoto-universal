// ==UserScript==
// @name         一言 · 全站通用版
// @name:zh-CN   一言 · 全站通用版
// @name:en      Hitokoto · Universal
// @namespace    https://v1.hitokoto.cn
// @version      2.4.0
// @description  在任意网页顶部/底部显示一言（Hitokoto）随机句子。支持可视化设置面板、11种分类筛选、自动刷新、站点匹配（全站/白名单/黑名单）、外观自定义、SPA兼容。点击换句，右键打开设置。
// @description:zh-CN  在任意网页顶部/底部显示一言（Hitokoto）随机句子。支持可视化设置面板、11种分类筛选、自动刷新、站点匹配（全站/白名单/黑名单）、外观自定义、SPA兼容。点击换句，右键打开设置。
// @description:en  Display Hitokoto random quotes on any website. Features a visual settings panel, 11 categories, auto-refresh, site matching (all/whitelist/blacklist), appearance customization, and SPA compatibility. Click to refresh, right-click for settings.
// @author       Hitokoto Universal
// @license      MIT; https://opensource.org/licenses/MIT
// @match        *://*/*
// @grant        GM_xmlhttpRequest
// @grant        GM_setValue
// @grant        GM_getValue
// @grant        GM_registerMenuCommand
// @grant        GM_unregisterMenuCommand
// @grant        GM_addValueChangeListener
// @connect      v1.hitokoto.cn
// @run-at       document-idle
// @noframes
// @homepageURL  https://github.com/QDxjs/hitokoto-universal
// @supportURL   https://github.com/QDxjs/hitokoto-universal/issues
// ==/UserScript==

(function () {
    'use strict';

    /* ============================================================
     *  默认配置（首次使用生效，后续读取 GM 存储）
     * ============================================================ */
    const DEFAULT_CONFIG = {
        enabled:        true,       // 总开关
        category:       '',         // 分类筛选，留空=全部
        refreshInterval: 30,        // 自动刷新间隔（秒），0=不刷新
        position:       'top',     // top | bottom
        fontSize:       15,        // 正文字号 px
        opacity:        0.9,       // 0~1
        background:     'rgba(0,0,0,0.55)', // 背景色
        blur:           8,         // 毛玻璃模糊 px
        marginX:        16,        // 距上/下边距 px
        maxWidth:       90,        // 最大宽度 %
        showFrom:       true,      // 显示来源
        animation:      true,      // 开启切换动画
        zindex:         99999,     // 层级
        siteMode:       'all',     // all=全站 | whitelist=仅指定 | blacklist=排除指定
        siteList:       '',        // 域名列表，每行一个，支持通配符 *.example.com
        siteOverrides:  {},        // 精确域名例外；不改变原有匹配模式及通配符规则
    };

    // 一言分类表（网易云 j 已被官方停用，不再列出）
    const CATEGORIES = {
        '':  '全部分类',
        'a': '动画',
        'b': '漫画',
        'c': '游戏',
        'd': '文学',
        'e': '原创',
        'f': '来自网络',
        'g': '其他',
        'h': '影视',
        'i': '诗词',
        'k': '哲学',
        'l': '抖机灵',
    };

    /* ============================================================
     *  配置读写（含校验）
     * ============================================================ */
    function clampNumber(value, min, max, fallback, integer) {
        if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
        const number = Math.min(max, Math.max(min, value));
        return integer ? Math.round(number) : number;
    }

    function validateConfig(raw) {
        const cfg = Object.assign({}, DEFAULT_CONFIG, { siteOverrides: {} });
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return cfg;
        ['enabled', 'showFrom', 'animation'].forEach(function (key) {
            if (typeof raw[key] === 'boolean') cfg[key] = raw[key];
        });
        if (typeof raw.category === 'string' && Object.hasOwn(CATEGORIES, raw.category)) cfg.category = raw.category;
        if (raw.position === 'top' || raw.position === 'bottom') cfg.position = raw.position;
        const limits = {
            refreshInterval: [0, 3600, true], fontSize: [8, 48, true], opacity: [0, 1, false],
            blur: [0, 40, false], marginX: [0, 500, true], maxWidth: [20, 100, false],
            zindex: [1, 2147483647, true],
        };
        Object.keys(limits).forEach(function (key) {
            const range = limits[key];
            cfg[key] = clampNumber(raw[key], range[0], range[1], cfg[key], range[2]);
        });
        // 禁止小于一秒的非零间隔，避免损坏的旧配置产生高频请求。
        if (raw.refreshInterval > 0 && cfg.refreshInterval === 0) cfg.refreshInterval = 1;
        if (typeof raw.background === 'string') {
            const rgba = raw.background.match(/^rgba\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(0(?:\.\d+)?|1(?:\.0+)?|\.\d+)\s*\)$/);
            if (rgba && rgba.slice(1, 4).every(function (v) { return Number(v) <= 255; })) cfg.background = raw.background;
        }
        if (['all', 'whitelist', 'blacklist'].indexOf(raw.siteMode) !== -1) cfg.siteMode = raw.siteMode;
        if (typeof raw.siteList === 'string') cfg.siteList = raw.siteList;
        if (raw.siteOverrides && typeof raw.siteOverrides === 'object' && !Array.isArray(raw.siteOverrides)) {
            Object.keys(raw.siteOverrides).forEach(function (host) {
                if (/^[a-z0-9.[\]:-]+$/i.test(host) && host !== '__proto__' && typeof raw.siteOverrides[host] === 'boolean') {
                    cfg.siteOverrides[host.toLowerCase()] = raw.siteOverrides[host];
                }
            });
        }
        return cfg;
    }

    function loadConfig() {
        const saved = GM_getValue('hitokoto_config', null);
        return validateConfig(saved);
    }
    function saveConfig(cfg) {
        GM_setValue('hitokoto_config', cfg);
    }
    let CONFIG = loadConfig();

    /* ============================================================
     *  样式注入
     * ============================================================ */
    const CSS_CONTENT = `
        :host {
            all: initial;
            font: 14px/1.6 -apple-system, "Segoe UI", "Microsoft YaHei", sans-serif;
            color: #333;
            color-scheme: light;
            direction: ltr;
        }
        *, *::before, *::after { box-sizing: border-box; }
        #hito-bar {
            position: fixed;
            left: 50%;
            transform: translateX(-50%);
            z-index: 1;
            max-width: var(--hito-mw, 90%);
            padding: 10px 24px;
            background: var(--hito-bg, rgba(0,0,0,0.55));
            backdrop-filter: blur(var(--hito-blur, 8px));
            -webkit-backdrop-filter: blur(var(--hito-blur, 8px));
            border-radius: 20px;
            color: #fff;
            font-size: var(--hito-fs, 15px);
            line-height: 1.6;
            text-align: center;
            box-shadow: 0 2px 12px rgba(0,0,0,0.3);
            cursor: pointer;
            user-select: none;
            display: flex;
            align-items: center;
            gap: 6px;
            flex-direction: column;
            transition: opacity .3s, transform .3s;
            pointer-events: auto;
            overflow-wrap: anywhere;
        }
        #hito-bar.hito-top    { top: var(--hito-mx, 16px); }
        #hito-bar.hito-bottom { bottom: var(--hito-mx, 16px); }
        #hito-bar .hito-text  { font-weight: 400; }
        #hito-bar .hito-from  { font-size: .8em; opacity: .6; }
        #hito-bar .hito-loading { opacity: .5; font-size: .9em; }
        #hito-bar:hover       { opacity: 1 !important; }
        #hito-bar.hito-fade   { animation: hitoFade .4s ease; }
        @keyframes hitoFade {
            from { opacity: 0; transform: translateX(-50%) translateY(-6px); }
            to   { opacity: var(--hito-op, .9); transform: translateX(-50%) translateY(0); }
        }
        @media (max-width: 768px) {
            #hito-bar { padding: 8px 16px; }
        }

        /* ---- 设置面板 ---- */
        #hito-settings-overlay {
            position: fixed; inset: 0; z-index: 2;
            background: rgba(0,0,0,.4);
            display: flex; align-items: center; justify-content: center;
            opacity: 0; pointer-events: none;
            transition: opacity .2s;
        }
        #hito-settings-overlay.hito-show { opacity: 1; pointer-events: auto; }
        #hito-settings-panel {
            width: 440px; max-width: 92vw; max-height: 85vh; overflow-y: auto;
            background: #fff; border-radius: 16px;
            box-shadow: 0 8px 40px rgba(0,0,0,.25);
            font-family: -apple-system, "Segoe UI", "Microsoft YaHei", sans-serif;
            color: #333; transform: scale(.92); transition: transform .2s;
        }
        #hito-settings-overlay.hito-show #hito-settings-panel { transform: scale(1); }
        #hito-settings-panel .hito-sp-header {
            padding: 18px 24px; font-size: 18px; font-weight: 600;
            border-bottom: 1px solid #eee; display: flex; justify-content: space-between; align-items: center;
        }
        #hito-settings-panel .hito-sp-close { cursor: pointer; font-size: 22px; color: #999; line-height: 1; border: 0; background: none; }
        #hito-settings-panel .hito-sp-close:hover { color: #333; }
        #hito-settings-panel .hito-sp-body { padding: 16px 24px; }
        #hito-settings-panel .hito-sp-row {
            display: flex; align-items: center; justify-content: space-between;
            padding: 10px 0; border-bottom: 1px solid #f5f5f5; gap: 12px;
        }
        #hito-settings-panel .hito-sp-row:last-child { border-bottom: none; }
        #hito-settings-panel .hito-sp-label { font-size: 14px; flex-shrink: 0; }
        #hito-settings-panel .hito-sp-hint  { font-size: 12px; color: #999; margin-top: 2px; }
        #hito-settings-panel .hito-sp-control { flex: 1; display: flex; align-items: center; justify-content: flex-end; gap: 8px; }
        #hito-settings-panel select,
        #hito-settings-panel input[type="number"],
        #hito-settings-panel input[type="text"] {
            padding: 5px 10px; border: 1px solid #ddd; border-radius: 6px;
            font-size: 13px; width: 140px; text-align: right;
        }
        #hito-settings-panel input[type="range"] { width: 140px; }
        #hito-settings-panel input[type="color"] { width: 44px; height: 28px; border: 1px solid #ddd; border-radius: 6px; cursor: pointer; }
        #hito-settings-panel input[type="checkbox"] { width: 18px; height: 18px; cursor: pointer; }
        #hito-settings-panel textarea {
            width: 100%; min-height: 80px; padding: 8px 10px;
            border: 1px solid #ddd; border-radius: 6px; font-size: 13px;
            font-family: "Consolas", "Monaco", monospace; resize: vertical;
            line-height: 1.5; box-sizing: border-box;
        }
        #hito-settings-panel textarea:focus { outline: none; border-color: #4f8cf0; }
        #hito-settings-panel .hito-sp-section {
            margin-top: 16px; padding-top: 12px;
            border-top: 2px solid #f0f0f0;
        }
        #hito-settings-panel .hito-sp-section-title {
            font-size: 14px; font-weight: 600; color: #4f8cf0;
            margin-bottom: 4px; display: flex; align-items: center; gap: 6px;
        }
        #hito-settings-panel .hito-sp-row-block {
            display: block; padding: 10px 0; border-bottom: 1px solid #f5f5f5;
        }
        #hito-settings-panel .hito-sp-row-block .hito-sp-label { margin-bottom: 6px; }
        #hito-settings-panel .hito-sp-row-block .hito-sp-control { justify-content: flex-start; margin-top: 8px; }
        #hito-settings-panel .hito-sp-status {
            display: inline-block; padding: 2px 10px; border-radius: 10px;
            font-size: 12px; font-weight: 500;
        }
        #hito-settings-panel .hito-sp-status-on  { background: #e8f5e9; color: #2e7d32; }
        #hito-settings-panel .hito-sp-status-off { background: #fbe9e7; color: #c62828; }
        #hito-settings-panel .hito-sp-footer {
            padding: 14px 24px; border-top: 1px solid #eee;
            display: flex; justify-content: flex-end; gap: 10px;
        }
        #hito-settings-panel .hito-btn {
            padding: 8px 20px; border-radius: 8px; font-size: 14px;
            cursor: pointer; border: none; transition: opacity .2s;
        }
        #hito-settings-panel .hito-btn:hover { opacity: .85; }
        #hito-settings-panel .hito-btn-primary { background: #4f8cf0; color: #fff; }
        #hito-settings-panel .hito-btn-reset   { background: #f0f0f0; color: #666; }
        #hito-settings-panel .hito-value-tag {
            font-size: 12px; color: #888; min-width: 38px; text-align: right;
        }
    `;

    let hostElement = null;
    let shadowRoot = null;
    function getShadowRoot() {
        if (!document.documentElement) return null;
        if (!hostElement) {
            hostElement = document.createElement('div');
            hostElement.id = 'hito-universal-host';
            // 宿主也需要重置；站点全局 div 规则不能改变其定位或截获网页点击。
            const hostStyles = {
                all: 'initial', position: 'fixed', inset: '0', display: 'block',
                width: 'auto', height: 'auto', margin: '0', padding: '0', border: '0',
                transform: 'none', opacity: '1', visibility: 'visible',
                'pointer-events': 'none', isolation: 'isolate',
                font: '14px/1.6 -apple-system, "Segoe UI", "Microsoft YaHei", sans-serif',
                color: '#333', 'color-scheme': 'light', direction: 'ltr',
            };
            Object.keys(hostStyles).forEach(function (key) { hostElement.style.setProperty(key, hostStyles[key], 'important'); });
            shadowRoot = hostElement.attachShadow({ mode: 'open' });
            const style = document.createElement('style');
            style.textContent = CSS_CONTENT;
            shadowRoot.appendChild(style);
        }
        hostElement.style.setProperty('z-index', String(CONFIG.zindex), 'important');
        if (hostElement.parentNode !== document.documentElement) document.documentElement.appendChild(hostElement);
        return shadowRoot;
    }

    function getUIElement(id) {
        return shadowRoot ? shadowRoot.getElementById(id) : null;
    }

    /* ============================================================
     *  工具函数
     * ============================================================ */
    function escapeHtml(str) {
        const d = document.createElement('div');
        d.textContent = str == null ? '' : String(str);
        return d.innerHTML;
    }

    /* ============================================================
     *  站点匹配
     *  siteMode: 'all' | 'whitelist' | 'blacklist'
     *  siteList: 每行一个域名，支持通配符 *.example.com
     * ============================================================ */
    function getCurrentHost() {
        try { return (location.hostname || '').toLowerCase(); } catch (e) { return ''; }
    }

    function patternToRegex(pattern) {
        pattern = pattern.trim();
        if (!pattern) return null;
        let re = pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
        return new RegExp('^' + re + '$', 'i');
    }

    function parseSiteList(text) {
        if (!text) return [];
        return text.split(/[\n,;]+/)
            .map(function (s) { return s.trim(); })
            .filter(function (s) { return s.length > 0; });
    }

    function isSiteAllowed(config, ignoreOverride) {
        config = config || CONFIG;
        const host = getCurrentHost();
        if (!host) return true;
        if (!ignoreOverride && Object.hasOwn(config.siteOverrides, host)) return config.siteOverrides[host];
        const rules = parseSiteList(config.siteList);
        if (rules.length === 0) {
            return config.siteMode !== 'whitelist';
        }
        const matched = rules.some(function (rule) {
            const re = patternToRegex(rule);
            return re && re.test(host);
        });
        if (config.siteMode === 'whitelist')  return matched;
        if (config.siteMode === 'blacklist') return !matched;
        return true;
    }

    function applyVars() {
        if (hostElement) hostElement.style.setProperty('z-index', String(CONFIG.zindex), 'important');
        const bar = getUIElement('hito-bar');
        if (!bar) return;
        bar.style.setProperty('--hito-bg', CONFIG.background);
        bar.style.setProperty('--hito-blur', CONFIG.blur + 'px');
        bar.style.setProperty('--hito-fs', CONFIG.fontSize + 'px');
        bar.style.setProperty('--hito-mw', CONFIG.maxWidth + '%');
        bar.style.setProperty('--hito-mx', CONFIG.marginX + 'px');
        bar.style.setProperty('--hito-op', CONFIG.opacity);
        bar.style.opacity = CONFIG.opacity;
        bar.className = 'hito-' + CONFIG.position;
        if (CONFIG.animation) bar.classList.add('hito-fade');
        bar.style.display = document.fullscreenElement ? 'none' : 'flex';
    }

    /* ============================================================
     *  一言获取
     * ============================================================ */
    let refreshTimer = null;
    let activeRequest = null;
    let requestGeneration = 0;
    let lastQuote = null;
    let lastQuoteCategory = '';
    let retryAfter = 0;

    function canFetch() {
        return CONFIG.enabled && isSiteAllowed() && !document.hidden && !document.fullscreenElement;
    }

    function cancelRequest() {
        requestGeneration++;
        const request = activeRequest;
        activeRequest = null;
        const bar = getUIElement('hito-bar');
        if (bar) bar.removeAttribute('aria-busy');
        // 先使回调失效，再 abort，兼容同步触发 onabort 的脚本管理器。
        if (request && request.handle && typeof request.handle.abort === 'function') request.handle.abort();
    }

    function renderQuote(bar) {
        if (!lastQuote || !bar) return;
        let html = '<span class="hito-text">' + escapeHtml(lastQuote.hitokoto) + '</span>';
        if (CONFIG.showFrom && lastQuote.from) html += '<span class="hito-from">—— ' + escapeHtml(lastQuote.from) + '</span>';
        bar.innerHTML = html;
    }

    function fetchHitokoto() {
        if (!canFetch() || activeRequest) return;
        const bar = ensureBar();
        if (!bar) return;
        if (Date.now() < retryAfter) {
            const message = '请求过于频繁，请 ' + Math.ceil((retryAfter - Date.now()) / 1000) + ' 秒后重试';
            if (!lastQuote) bar.innerHTML = '<span class="hito-text">' + message + '</span>';
            bar.title = message;
            return;
        }
        bar.setAttribute('aria-busy', 'true');
        const category = CONFIG.category;
        const cat = category ? '?c=' + encodeURIComponent(category) : '';
        const url = 'https://v1.hitokoto.cn/' + cat + (cat ? '&' : '?') + 'encode=json';
        const generation = ++requestGeneration;
        const request = { handle: null, category: category };
        activeRequest = request;

        function finish(error, quote) {
            if (generation !== requestGeneration || activeRequest !== request) return;
            activeRequest = null;
            bar.removeAttribute('aria-busy');
            if (!canFetch() || category !== CONFIG.category) return;
            if (quote) {
                lastQuote = quote;
                lastQuoteCategory = category;
                retryAfter = 0;
                renderQuote(bar);
                bar.title = '点击换句，右键打开设置';
                if (CONFIG.animation) {
                    bar.classList.remove('hito-fade');
                    void bar.offsetWidth;
                    bar.classList.add('hito-fade');
                }
            } else {
                // 已有句子时保留内容；首屏失败则显示可重试提示。
                if (!lastQuote) bar.innerHTML = '<span class="hito-text">' + escapeHtml(error) + '</span>';
                bar.title = error;
            }
        }

        try {
            request.handle = GM_xmlhttpRequest({
                method: 'GET',
                url: url,
                timeout: 8000,
                onload: function (res) {
                    if (generation !== requestGeneration || activeRequest !== request) return;
                    if (res.status === 429) {
                        // 不自动立即重试；尊重服务端 Retry-After，缺省冷却一分钟。
                        const header = String(res.responseHeaders || '').match(/^retry-after:\s*([^\r\n]+)/im);
                        const value = header ? header[1].trim() : '';
                        const seconds = /^\d+$/.test(value) ? Number(value) * 1000 : Date.parse(value) - Date.now();
                        retryAfter = Date.now() + Math.max(1000, Number.isFinite(seconds) ? seconds : 60000);
                        finish('请求过于频繁，请稍后重试');
                        return;
                    }
                    if (res.status < 200 || res.status >= 300) {
                        finish('服务暂不可用（HTTP ' + res.status + '），点击重试');
                        return;
                    }
                    try {
                        const d = JSON.parse(res.responseText);
                        if (!d || typeof d.hitokoto !== 'string' || !d.hitokoto.trim()) throw new Error('Invalid quote');
                        finish(null, { hitokoto: d.hitokoto, from: typeof d.from === 'string' ? d.from : '' });
                    } catch (e) {
                        finish('解析失败，点击重试');
                    }
                },
                onerror: function () {
                    finish('网络错误，点击重试');
                },
                ontimeout: function () {
                    finish('请求超时，点击重试');
                },
                onabort: function () { finish('请求已取消，点击重试'); },
            });
        } catch (e) {
            finish('请求失败，点击重试');
        }
    }

    function setupTimer() {
        if (refreshTimer) { clearInterval(refreshTimer); refreshTimer = null; }
        if (canFetch() && CONFIG.refreshInterval > 0) {
            refreshTimer = setInterval(fetchHitokoto, CONFIG.refreshInterval * 1000);
        }
    }

    /* ============================================================
     *  创建浮动条
     * ============================================================ */
    function ensureBar() {
        const root = getShadowRoot();
        if (!root) return null;
        let bar = root.getElementById('hito-bar');
        if (bar) return bar;

        bar = document.createElement('div');
        bar.id = 'hito-bar';
        bar.innerHTML = '<span class="hito-loading">一言加载中...</span>';
        bar.title = '点击换句，右键打开设置';
        root.appendChild(bar);
        renderQuote(bar);

        bar.addEventListener('click', function () {
            fetchHitokoto();
        });
        bar.addEventListener('contextmenu', function (e) {
            e.preventDefault();
            openSettings();
        });

        applyVars();
        return bar;
    }

    function removeBar() {
        const bar = getUIElement('hito-bar');
        if (bar) bar.remove();
    }

    /* ============================================================
     *  仅监控 html 直接子节点；body 替换不会销毁 Shadow DOM 内部界面
     * ============================================================ */
    let spaObserver = null;
    function setupSPAWatcher() {
        if (spaObserver || !document.documentElement || typeof MutationObserver === 'undefined') return;
        spaObserver = new MutationObserver(function () {
            if (CONFIG.enabled && isSiteAllowed() && hostElement && hostElement.parentNode !== document.documentElement) {
                ensureBar();
                if (!lastQuote) fetchHitokoto();
            }
        });
        spaObserver.observe(document.documentElement, { childList: true });
    }

    /* ============================================================
     *  设置面板
     * ============================================================ */
    let settingsKeydown = null;
    let settingsStatusPreview = null;
    let focusBeforeSettings = null;

    function closeSettings() {
        const overlay = getUIElement('hito-settings-overlay');
        if (overlay) overlay.remove();
        if (settingsKeydown) document.removeEventListener('keydown', settingsKeydown);
        settingsKeydown = null;
        settingsStatusPreview = null;
        if (focusBeforeSettings && focusBeforeSettings.isConnected && typeof focusBeforeSettings.focus === 'function') focusBeforeSettings.focus();
        focusBeforeSettings = null;
    }

    function openSettings() {
        const root = getShadowRoot();
        if (!root) return;
        let overlay = getUIElement('hito-settings-overlay');
        if (overlay) { closeSettings(); return; }
        const baseline = validateConfig(CONFIG);
        let resetHostOverride = false;
        focusBeforeSettings = root.activeElement || document.activeElement;

        overlay = document.createElement('div');
        overlay.id = 'hito-settings-overlay';

        let catOptions = '';
        for (const k in CATEGORIES) {
            catOptions += '<option value="' + k + '"' + (CONFIG.category === k ? ' selected' : '') + '>' + CATEGORIES[k] + '</option>';
        }

        let bgColor = '#000000';
        let bgAlpha = 0.55;
        const rgbaMatch = CONFIG.background.match(/rgba?\(([^,]+),([^,]+),([^,]+),?([^)]*)\)/);
        if (rgbaMatch) {
            const r = parseInt(rgbaMatch[1].trim(), 10);
            const g = parseInt(rgbaMatch[2].trim(), 10);
            const b = parseInt(rgbaMatch[3].trim(), 10);
            bgColor = '#' + [r, g, b].map(function (x) {
                return x.toString(16).padStart(2, '0');
            }).join('');
            bgAlpha = rgbaMatch[4] ? parseFloat(rgbaMatch[4].trim()) : 1;
        }

        overlay.innerHTML = `
            <div id="hito-settings-panel" role="dialog" aria-modal="true" aria-labelledby="hito-settings-title" tabindex="-1">
                <div class="hito-sp-header">
                    <span id="hito-settings-title">一言 · 设置</span>
                    <button type="button" class="hito-sp-close" id="hito-sp-close" aria-label="关闭设置">&times;</button>
                </div>
                <div class="hito-sp-body">
                    <div class="hito-sp-hint" id="hito-sync-notice" role="status"></div>
                    <div class="hito-sp-row">
                        <div>
                            <div class="hito-sp-label">启用一言</div>
                            <div class="hito-sp-hint">关闭后不再显示</div>
                        </div>
                        <div class="hito-sp-control">
                            <input type="checkbox" id="hito-cfg-enabled" ${CONFIG.enabled ? 'checked' : ''}>
                        </div>
                    </div>

                    <div class="hito-sp-row">
                        <div>
                            <div class="hito-sp-label">句子分类</div>
                            <div class="hito-sp-hint">选择感兴趣的类型</div>
                        </div>
                        <div class="hito-sp-control">
                            <select id="hito-cfg-category">${catOptions}</select>
                        </div>
                    </div>

                    <div class="hito-sp-row">
                        <div>
                            <div class="hito-sp-label">自动刷新</div>
                            <div class="hito-sp-hint">0 = 不自动刷新</div>
                        </div>
                        <div class="hito-sp-control">
                            <input type="number" id="hito-cfg-refresh" min="0" max="3600" value="${CONFIG.refreshInterval}" style="width:70px"> 秒
                        </div>
                    </div>

                    <div class="hito-sp-row">
                        <div>
                            <div class="hito-sp-label">显示位置</div>
                        </div>
                        <div class="hito-sp-control">
                            <select id="hito-cfg-position">
                                <option value="top" ${CONFIG.position==='top'?'selected':''}>顶部</option>
                                <option value="bottom" ${CONFIG.position==='bottom'?'selected':''}>底部</option>
                            </select>
                        </div>
                    </div>

                    <div class="hito-sp-row">
                        <div>
                            <div class="hito-sp-label">字号</div>
                        </div>
                        <div class="hito-sp-control">
                            <input type="range" id="hito-cfg-fontSize" min="8" max="48" value="${CONFIG.fontSize}">
                            <span class="hito-value-tag" id="hito-val-fontSize">${CONFIG.fontSize}px</span>
                        </div>
                    </div>

                    <div class="hito-sp-row">
                        <div>
                            <div class="hito-sp-label">透明度</div>
                        </div>
                        <div class="hito-sp-control">
                            <input type="range" id="hito-cfg-opacity" min="0" max="1" step="0.05" value="${CONFIG.opacity}">
                            <span class="hito-value-tag" id="hito-val-opacity">${CONFIG.opacity}</span>
                        </div>
                    </div>

                    <div class="hito-sp-row">
                        <div>
                            <div class="hito-sp-label">背景色</div>
                        </div>
                        <div class="hito-sp-control">
                            <input type="color" id="hito-cfg-bgColor" value="${bgColor}">
                            <input type="range" id="hito-cfg-bgAlpha" min="0" max="1" step="0.05" value="${bgAlpha}" style="width:80px">
                            <span class="hito-value-tag" id="hito-val-bgAlpha">${bgAlpha}</span>
                        </div>
                    </div>

                    <div class="hito-sp-row">
                        <div>
                            <div class="hito-sp-label">毛玻璃模糊</div>
                        </div>
                        <div class="hito-sp-control">
                            <input type="range" id="hito-cfg-blur" min="0" max="40" step="0.1" value="${CONFIG.blur}">
                            <span class="hito-value-tag" id="hito-val-blur">${CONFIG.blur}px</span>
                        </div>
                    </div>

                    <div class="hito-sp-row">
                        <div>
                            <div class="hito-sp-label">边距</div>
                            <div class="hito-sp-hint">距上/下边缘</div>
                        </div>
                        <div class="hito-sp-control">
                            <input type="number" id="hito-cfg-marginX" min="0" max="500" value="${CONFIG.marginX}" style="width:70px"> px
                        </div>
                    </div>

                    <div class="hito-sp-row">
                        <div>
                            <div class="hito-sp-label">最大宽度</div>
                        </div>
                        <div class="hito-sp-control">
                            <input type="range" id="hito-cfg-maxWidth" min="20" max="100" step="0.1" value="${CONFIG.maxWidth}">
                            <span class="hito-value-tag" id="hito-val-maxWidth">${CONFIG.maxWidth}%</span>
                        </div>

                    </div>

                    <div class="hito-sp-row">
                        <div>
                            <div class="hito-sp-label">显示来源</div>
                            <div class="hito-sp-hint">「—— 某作品」</div>
                        </div>
                        <div class="hito-sp-control">
                            <input type="checkbox" id="hito-cfg-showFrom" ${CONFIG.showFrom ? 'checked' : ''}>
                        </div>
                    </div>

                    <div class="hito-sp-row">
                        <div>
                            <div class="hito-sp-label">切换动画</div>
                        </div>
                        <div class="hito-sp-control">
                            <input type="checkbox" id="hito-cfg-animation" ${CONFIG.animation ? 'checked' : ''}>
                        </div>
                    </div>

                    <!-- ========== 站点匹配 ========== -->
                    <div class="hito-sp-section">
                        <div class="hito-sp-section-title">🌐 站点匹配</div>
                        <div class="hito-sp-row" style="border-bottom:none">
                            <div>
                                <div class="hito-sp-label">当前站点状态</div>
                                <div class="hito-sp-hint">${escapeHtml(getCurrentHost()) || '未知'}</div>
                            </div>
                            <div class="hito-sp-control">
                                <span class="hito-sp-status ${isSiteAllowed() ? 'hito-sp-status-on' : 'hito-sp-status-off'}" id="hito-site-status">
                                    ${isSiteAllowed() ? '● 已启用' : '● 已禁用'}
                                </span>
                            </div>
                        </div>

                        <div class="hito-sp-row-block">
                            <div class="hito-sp-label">当前站点例外</div>
                            <div class="hito-sp-hint" id="hito-override-status"></div>
                            <div class="hito-sp-hint">快捷菜单仅修改当前域名的例外，优先于名单，不影响其他站点。</div>
                            <button type="button" class="hito-btn hito-btn-reset" id="hito-btn-resetHost" style="margin-top:8px">恢复当前站点规则</button>
                        </div>

                        <div class="hito-sp-row-block">
                            <div class="hito-sp-label">匹配模式</div>
                            <div class="hito-sp-hint" style="margin-bottom:8px">
                                全站通用=所有网站显示<br>
                                仅指定站点=只列表中网站显示<br>
                                排除指定站点=列表中网站不显示
                            </div>
                            <div class="hito-sp-control">
                                <select id="hito-cfg-siteMode" style="width:100%">
                                    <option value="all" ${CONFIG.siteMode==='all'?'selected':''}>全站通用</option>
                                    <option value="whitelist" ${CONFIG.siteMode==='whitelist'?'selected':''}>仅指定站点</option>
                                    <option value="blacklist" ${CONFIG.siteMode==='blacklist'?'selected':''}>排除指定站点</option>
                                </select>
                            </div>
                        </div>

                        <div class="hito-sp-row-block">
                            <div class="hito-sp-label">域名列表</div>
                            <div class="hito-sp-hint" style="margin-bottom:8px">
                                每行一个域名，支持通配符 *<br>
                                示例：google.com / *.google.com / github.com
                            </div>
                            <textarea id="hito-cfg-siteList" placeholder="google.com&#10;*.google.com&#10;github.com">${escapeHtml(CONFIG.siteList)}</textarea>
                            <div style="margin-top:6px;display:flex;gap:8px;flex-wrap:wrap">
                                <button class="hito-btn hito-btn-reset" id="hito-btn-addCurrent" style="padding:4px 12px;font-size:12px">
                                    + 添加当前站点
                                </button>
                                <button class="hito-btn hito-btn-reset" id="hito-btn-clearSites" style="padding:4px 12px;font-size:12px">
                                    清空列表
                                </button>
                            </div>
                        </div>
                    </div>
                </div>
                <div class="hito-sp-footer">
                    <button class="hito-btn hito-btn-reset" id="hito-btn-reset">恢复默认</button>
                    <button class="hito-btn hito-btn-primary" id="hito-btn-save">保存</button>
                </div>
            </div>
        `;
        root.appendChild(overlay);
        requestAnimationFrame(function () {
            if (!overlay.isConnected) return;
            overlay.classList.add('hito-show');
            getUIElement('hito-settings-panel').focus();
        });

        // ---- 实时预览：range 拖动时更新数值标签 ----
        const liveMap = {
            fontSize:  { suffix: 'px' },
            opacity:   { suffix: ''   },
            blur:      { suffix: 'px' },
            maxWidth:  { suffix: '%'  },
            bgAlpha:   { suffix: ''   },
        };
        for (const key in liveMap) {
            const input = getUIElement('hito-cfg-' + key);
            const tag = getUIElement('hito-val-' + key);
            if (input && tag) {
                input.addEventListener('input', function () {
                    tag.textContent = input.value + liveMap[key].suffix;
                });
            }
        }

        // ---- 关闭按钮 ----
        getUIElement('hito-sp-close').addEventListener('click', closeSettings);
        // 用 mousedown 代替 click：只有鼠标直接按下在遮罩背景上才关闭，
        // 避免在面板内拖选文字时松开到遮罩上导致误关
        overlay.addEventListener('mousedown', function (e) {
            if (e.target === overlay) closeSettings();
        });

        settingsKeydown = function (e) {
            if (e.key === 'Escape') {
                e.preventDefault();
                closeSettings();
            } else if (e.key === 'Tab') {
                const controls = Array.from(overlay.querySelectorAll('button:not(:disabled), input, select, textarea'));
                const first = controls[0];
                const last = controls[controls.length - 1];
                const active = root.activeElement;
                if (e.shiftKey && (active === first || active === getUIElement('hito-settings-panel'))) { e.preventDefault(); last.focus(); }
                else if (!e.shiftKey && active === last) { e.preventDefault(); first.focus(); }
            }
        };
        document.addEventListener('keydown', settingsKeydown);

        // ---- 站点：添加当前站点 ----
        getUIElement('hito-btn-addCurrent').addEventListener('click', function () {
            const ta = getUIElement('hito-cfg-siteList');
            const host = getCurrentHost();
            if (!host) return;
            const lines = ta.value.split(/[\n,;]+/).map(function (s) { return s.trim(); }).filter(Boolean);
            if (lines.indexOf(host) === -1) {
                lines.push(host);
                ta.value = lines.join('\n');
            }
            updateSiteStatusPreview();
        });

        // ---- 站点：清空列表 ----
        getUIElement('hito-btn-clearSites').addEventListener('click', function () {
            getUIElement('hito-cfg-siteList').value = '';
            updateSiteStatusPreview();
        });

        getUIElement('hito-btn-resetHost').addEventListener('click', function () {
            resetHostOverride = true;
            updateSiteStatusPreview();
        });

        // ---- 站点：模式切换时实时更新状态预览 ----
        function updateSiteStatusPreview() {
            const mode = getUIElement('hito-cfg-siteMode').value;
            const list = getUIElement('hito-cfg-siteList').value;
            const host = getCurrentHost();
            const overrides = Object.assign({}, CONFIG.siteOverrides);
            if (resetHostOverride) delete overrides[host];
            const allowed = isSiteAllowed(Object.assign({}, CONFIG, { siteMode: mode, siteList: list, siteOverrides: overrides }));
            const el = getUIElement('hito-site-status');
            el.textContent = allowed ? '● 已启用' : '● 已禁用';
            el.className = 'hito-sp-status ' + (allowed ? 'hito-sp-status-on' : 'hito-sp-status-off');
            const hasOverride = Object.hasOwn(overrides, host);
            getUIElement('hito-override-status').textContent = hasOverride ? (overrides[host] ? '例外：始终允许当前域名' : '例外：禁用当前域名') : '无例外，遵循匹配模式和域名列表';
            getUIElement('hito-btn-resetHost').disabled = !hasOverride;
        }
        settingsStatusPreview = updateSiteStatusPreview;
        getUIElement('hito-cfg-siteMode').addEventListener('change', updateSiteStatusPreview);
        getUIElement('hito-cfg-siteList').addEventListener('input', updateSiteStatusPreview);
        updateSiteStatusPreview();

        // ---- 恢复默认 ----
        getUIElement('hito-btn-reset').addEventListener('click', function () {
            CONFIG = validateConfig(null);
            saveConfig(CONFIG);
            closeSettings();
            applyConfigChange();
        });

        function readSettingsDraft() {
            const newVal = function (id) { return getUIElement(id).value; };
            const checked = function (id) { return getUIElement(id).checked; };
            const number = function (id) { const value = newVal(id).trim(); return value === '' ? NaN : Number(value); };

            const bgC = newVal('hito-cfg-bgColor');
            const bgA = parseFloat(newVal('hito-cfg-bgAlpha'));
            const r = parseInt(bgC.slice(1, 3), 16);
            const g = parseInt(bgC.slice(3, 5), 16);
            const b = parseInt(bgC.slice(5, 7), 16);

            return validateConfig(Object.assign({}, baseline, {
                enabled: checked('hito-cfg-enabled'), category: newVal('hito-cfg-category'),
                refreshInterval: number('hito-cfg-refresh'), position: newVal('hito-cfg-position'),
                fontSize: number('hito-cfg-fontSize'), opacity: number('hito-cfg-opacity'),
                background: 'rgba(' + r + ',' + g + ',' + b + ',' + bgA + ')',
                blur: number('hito-cfg-blur'), marginX: number('hito-cfg-marginX'), maxWidth: number('hito-cfg-maxWidth'),
                showFrom: checked('hito-cfg-showFrom'), animation: checked('hito-cfg-animation'),
                siteMode: newVal('hito-cfg-siteMode'), siteList: newVal('hito-cfg-siteList'),
            }));
        }
        // 浏览器可能按滑块 step 对旧值取整，未编辑的字段不能因此覆盖远程更新。
        const initialDraft = readSettingsDraft();

        // ---- 保存 ----
        getUIElement('hito-btn-save').addEventListener('click', function () {
            const draft = readSettingsDraft();
            // 跨标签更新期间保留草稿，仅提交实际修改过的字段，避免旧面板覆盖新配置。
            Object.keys(draft).forEach(function (key) {
                if (key !== 'siteOverrides' && draft[key] !== initialDraft[key]) CONFIG[key] = draft[key];
            });
            if (resetHostOverride) delete CONFIG.siteOverrides[getCurrentHost()];
            CONFIG = validateConfig(CONFIG);
            saveConfig(CONFIG);
            closeSettings();
            applyConfigChange();
        });
    }

    function applyConfigChange() {
        if (lastQuote && lastQuoteCategory !== CONFIG.category) {
            lastQuote = null;
            const oldBar = getUIElement('hito-bar');
            if (oldBar) oldBar.innerHTML = '<span class="hito-loading">一言加载中...</span>';
        }
        if (!canFetch() || (activeRequest && activeRequest.category !== CONFIG.category)) cancelRequest();
        if (CONFIG.enabled && isSiteAllowed()) {
            ensureBar();
            applyVars();
            renderQuote(getUIElement('hito-bar'));
            setupSPAWatcher();
            if (!lastQuote) fetchHitokoto();
        } else {
            removeBar();
            if (spaObserver) { spaObserver.disconnect(); spaObserver = null; }
        }
        setupTimer();
        refreshSiteMenu();
        if (settingsStatusPreview) settingsStatusPreview();
    }

    /* ============================================================
     *  油猴菜单
     * ============================================================ */
    let siteMenuId = null;
    let siteMenuLabel = '';
    function toggleCurrentSite() {
        const host = getCurrentHost();
        if (!host) return;
        const allowed = !isSiteAllowed();
        if (allowed === isSiteAllowed(CONFIG, true)) delete CONFIG.siteOverrides[host];
        else CONFIG.siteOverrides[host] = allowed;
        saveConfig(CONFIG);
        applyConfigChange();
    }

    function refreshSiteMenu() {
        const canUpdate = typeof GM_unregisterMenuCommand === 'function';
        const label = canUpdate ? '🌐 在当前站点' + (isSiteAllowed() ? '禁用' : '启用') : '🌐 切换当前站点启用状态';
        if (siteMenuLabel === label) return;
        if (siteMenuId !== null) GM_unregisterMenuCommand(siteMenuId);
        siteMenuId = GM_registerMenuCommand(label, toggleCurrentSite);
        siteMenuLabel = label;
    }

    /* ============================================================
     *  启动
     * ============================================================ */
    GM_registerMenuCommand('⚙ 一言设置', openSettings);
    GM_registerMenuCommand('🔄 换一句', fetchHitokoto);
    GM_registerMenuCommand('🔌 开关一言', function () {
        CONFIG.enabled = !CONFIG.enabled;
        saveConfig(CONFIG);
        applyConfigChange();
    });

    function handlePageState() {
        if (!canFetch()) cancelRequest();
        applyVars();
        setupTimer();
        if (canFetch() && !lastQuote) fetchHitokoto();
    }

    document.addEventListener('visibilitychange', handlePageState);
    document.addEventListener('fullscreenchange', handlePageState);
    // bfcache 恢复后补回资源；离开页面时释放在途请求和计时器。
    window.addEventListener('pagehide', function () {
        cancelRequest();
        if (refreshTimer) { clearInterval(refreshTimer); refreshTimer = null; }
    });
    window.addEventListener('pageshow', handlePageState);

    if (typeof GM_addValueChangeListener === 'function') {
        GM_addValueChangeListener('hitokoto_config', function (name, oldValue, newValue, remote) {
            if (!remote) return;
            CONFIG = validateConfig(newValue);
            applyConfigChange();
            const notice = getUIElement('hito-sync-notice');
            if (notice) notice.textContent = '其他标签页已更新配置；保存时仅提交本面板修改过的字段。';
        });
    }

    if (document.documentElement) applyConfigChange();
    else document.addEventListener('DOMContentLoaded', applyConfigChange, { once: true });

})();
