// ==UserScript==
// @name         一言 · 全站通用版
// @name:zh-CN   一言 · 全站通用版
// @name:en      Hitokoto · Universal
// @namespace    https://v1.hitokoto.cn
// @version      2.7.0
// @description  全站显示一言随机句子。支持多分类、完整出处与复制、深浅主题、外观预览、临时隐藏、站点规则与自动刷新。支持键盘操作，点击正文换句。
// @description:zh-CN  全站显示一言随机句子。支持多分类、完整出处与复制、深浅主题、外观预览、临时隐藏、站点规则与自动刷新。支持键盘操作，点击正文换句。
// @description:en  Show random Hitokoto quotes on websites. Multi-category filters, author attribution, copy, themes, appearance preview, visit-only hiding, site rules, and keyboard-accessible controls.
// @author       Hitokoto Universal
// @license      MIT; https://opensource.org/licenses/MIT
// @match        *://*/*
// @grant        GM_xmlhttpRequest
// @grant        GM_setValue
// @grant        GM_getValue
// @grant        GM_registerMenuCommand
// @grant        GM_unregisterMenuCommand
// @grant        GM_addValueChangeListener
// @grant        GM_setClipboard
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
        schemaVersion:  2,
        categories:     [],         // 分类集合，空数组=全部；载入时迁移旧 category
        category:       '',         // 供旧版读取的单分类兼容字段
        refreshInterval: 30,        // 自动刷新间隔（秒），0=不刷新
        position:       'top',     // top | bottom
        align:          'center',  // left | center | right
        fontSize:       15,        // 正文字号 px
        opacity:        0.9,       // 0~1
        material:       'frost',   // frost | liquid
        background:     'rgba(0,0,0,0.55)', // 背景色
        blur:           8,         // 毛玻璃模糊 px
        marginX:        16,        // 距上/下边距 px
        maxWidth:       90,        // 最大宽度 %
        showFrom:       true,      // 显示来源
        animation:      true,      // 开启切换动画
        theme:          'system',  // system | light | dark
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
        const cfg = Object.assign({}, DEFAULT_CONFIG, { categories: [], siteOverrides: {} });
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return cfg;
        ['enabled', 'showFrom', 'animation'].forEach(function (key) {
            if (typeof raw[key] === 'boolean') cfg[key] = raw[key];
        });
        const categories = Array.isArray(raw.categories) ? raw.categories : [raw.category];
        cfg.categories = Array.from(new Set(categories.filter(function (key) {
            return typeof key === 'string' && key !== '' && Object.hasOwn(CATEGORIES, key);
        }))).sort();
        cfg.category = cfg.categories[0] || '';
        if (['system', 'light', 'dark'].indexOf(raw.theme) !== -1) cfg.theme = raw.theme;
        if (raw.material === 'liquid') cfg.material = 'liquid';
        if (raw.position === 'top' || raw.position === 'bottom') cfg.position = raw.position;
        if (['left', 'center', 'right'].indexOf(raw.align) !== -1) cfg.align = raw.align;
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
    // 预览仅覆盖外观，不改变请求分类、开关或 GM 存储。
    let appearancePreview = null;
    let sessionHidden = false;
    const systemTheme = typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: dark)') : null;

    function effectiveAppearance() {
        return Object.assign({}, CONFIG, appearancePreview);
    }

    function categoryKey(config) {
        return (config || CONFIG).categories.join(',');
    }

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
            --hito-panel-bg: #fff;
            --hito-panel-text: #333;
            --hito-border: #e5e7eb;
            --hito-muted: #6b7280;
            --hito-input-bg: #fff;
            --hito-soft-bg: #f0f0f0;
            --hito-accent: #316bd2;
        }
        :host([data-theme="dark"]) {
            --hito-panel-bg: #20242c;
            --hito-panel-text: #edf0f5;
            --hito-border: #414854;
            --hito-muted: #b4bdcb;
            --hito-input-bg: #2c323c;
            --hito-soft-bg: #343c48;
            --hito-accent: #9bbfff;
        }
        *, *::before, *::after { box-sizing: border-box; }
        #hito-placement {
            --hito-safe-insets: env(safe-area-inset-top, 0px) env(safe-area-inset-right, 0px)
                env(safe-area-inset-bottom, 0px) env(safe-area-inset-left, 0px);
            position: absolute; inset: var(--hito-safe-insets);
            display: flex; flex-direction: column; align-items: center; pointer-events: none;
        }
        /* 屏幕过矮时先缩短边距，保留已保存的边距值。 */
        #hito-placement::before { content: ''; flex: 0 1 var(--hito-mx, 16px); }
        #hito-placement[data-position="bottom"] { flex-direction: column-reverse; }
        #hito-placement[data-align="left"] { align-items: flex-start; }
        #hito-placement[data-align="right"] { align-items: flex-end; }
        #hito-bar {
            position: relative;
            z-index: 1;
            flex: none;
            width: max-content;
            max-width: min(var(--hito-mw, 90%), calc(100% - 32px));
            max-height: 100%;
            margin-inline: 16px;
            padding: 10px 42px;
            min-height: 44px;
            background: var(--hito-bg, rgba(0,0,0,0.55));
            backdrop-filter: blur(var(--hito-blur, 8px));
            -webkit-backdrop-filter: blur(var(--hito-blur, 8px));
            border-radius: 20px;
            color: var(--hito-fg, #fff);
            font-size: var(--hito-fs, 15px);
            line-height: 1.6;
            text-align: center;
            box-shadow: 0 2px 12px rgba(0,0,0,0.3);
            user-select: none;
            display: flex;
            align-items: center;
            gap: 6px;
            flex-direction: column;
            transition: opacity .3s;
            pointer-events: auto;
            overflow-wrap: anywhere;
        }
        #hito-bar .hito-text  { font-weight: 400; }
        #hito-bar .hito-from  { font-size: .8em; opacity: .6; }
        #hito-bar[data-material="liquid"] {
            --hito-glass-center: .66;
            --hito-glass-top: .17;
            --hito-glass-bottom: .26;
            --hito-glass-glint: rgba(255,255,255,.9);
            --hito-glass-rim: rgba(243,248,255,.74);
            background: linear-gradient(180deg, rgba(4,9,23,var(--hito-glass-top)),
                rgba(4,9,23,var(--hito-glass-center)) 18% 82%, rgba(4,9,23,var(--hito-glass-bottom))),
                linear-gradient(110deg, rgba(226,245,255,.14), transparent 30% 75%, rgba(220,239,255,.11));
            -webkit-backdrop-filter: blur(1.5px);
            backdrop-filter: blur(1.5px);
            box-shadow: 0 6px 18px rgba(0,0,0,.26), 0 1px 2px rgba(0,0,0,.26);
            text-shadow: 0 1px 3px rgba(0,0,0,.45);
        }
        #hito-bar[data-material="liquid"][data-refraction] { backdrop-filter: blur(1.5px) url(#hito-liquid-filter); }
        #hito-bar[data-material="liquid"][data-page-tone="dark"] {
            --hito-glass-center: .35;
            --hito-glass-top: .04;
            --hito-glass-bottom: .12;
            --hito-glass-glint: rgba(238,250,255,.78);
            --hito-glass-rim: rgba(219,240,255,.62);
        }
        #hito-bar[data-material="liquid"] .hito-from { opacity: .83; }
        #hito-bar[data-material="liquid"]::after {
            content: ''; position: absolute; inset: 0; border-radius: inherit; pointer-events: none;
            box-shadow: inset 0 1px 0 var(--hito-glass-glint), inset 0 -1px 0 var(--hito-glass-rim);
        }
        @supports (mask-composite: exclude) {
            #hito-bar[data-material="liquid"]::after {
                box-shadow: none;
                padding: 1px;
                background: linear-gradient(158deg, var(--hito-glass-glint), rgba(233,247,255,.4) 24%,
                    rgba(162,205,245,.08) 53%, var(--hito-glass-rim));
                mask: linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0);
                mask-composite: exclude;
            }
        }
        #hito-bar .hito-loading { opacity: .5; font-size: .9em; }
        #hito-bar:hover, #hito-bar:focus-within { opacity: 1 !important; }
        #hito-quote {
            appearance: none; border: 0; padding: 0; margin: 0; background: none;
            color: inherit; font: inherit; text-align: inherit; cursor: pointer;
            max-width: 100%; min-height: 0; overflow: auto; overflow-wrap: anywhere;
        }
        #hito-content { display: flex; flex-direction: column; gap: 4px; }
        #hito-more {
            position: absolute; right: 5px; top: 50%; transform: translateY(-50%);
            display: inline-flex; align-items: center; justify-content: center;
            width: 32px; height: 32px; padding: 0; border: 0; border-radius: 50%;
            color: inherit; background: transparent; cursor: pointer; opacity: .65;
            transition: opacity .15s, background .15s;
        }
        #hito-more:hover, #hito-more[aria-expanded="true"] { opacity: 1; background: var(--hito-more-hover, rgba(255,255,255,.12)); }
        #hito-more svg { width: 18px; height: 18px; }
        #hito-actions {
            position: absolute; z-index: 1; width: 176px;
            overflow-y: auto; padding: 5px; border: 1px solid var(--hito-border); border-radius: 12px;
            background: var(--hito-panel-bg); color: var(--hito-panel-text); text-align: left;
            box-shadow: 0 6px 24px rgba(0,0,0,.18);
            text-shadow: none;
        }
        #hito-actions[hidden] { display: none !important; }
        #hito-actions button {
            display: flex; align-items: center; gap: 10px; width: 100%; min-height: 38px;
            font: 13px/1.5 -apple-system, "Segoe UI", "Microsoft YaHei", sans-serif;
            color: inherit; background: none; border: 0; border-radius: 7px;
            padding: 8px 10px; text-align: left; cursor: pointer;
        }
        #hito-actions button:hover { background: var(--hito-soft-bg); }
        #hito-actions button:disabled { opacity: .45; cursor: default; background: none; }
        #hito-actions svg { width: 16px; height: 16px; flex-shrink: 0; }
        #hito-bar.hito-menu-open { opacity: 1 !important; animation: none; }
        #hito-feedback { font-size: 12px; max-width: 100%; }
        #hito-feedback:empty { display: none; }
        button:focus-visible, input:focus-visible, select:focus-visible, textarea:focus-visible {
            outline: 2px solid var(--hito-accent); outline-offset: 3px;
        }
        #hito-bar button:focus-visible { outline-color: var(--hito-fg, #fff); }
        #hito-actions button:focus-visible { outline-color: var(--hito-accent); outline-offset: -2px; }
        #hito-bar.hito-fade   { animation: hitoFade .4s ease; }
        @keyframes hitoFade {
            from { opacity: 0; }
            to   { opacity: var(--hito-op, .9); }
        }
        @media (max-width: 768px) {
            #hito-bar { padding: 8px 40px; }
        }
        @media (hover: hover) and (pointer: fine) {
            #hito-more { opacity: 0; pointer-events: none; }
            #hito-bar:hover #hito-more, #hito-bar:focus-within #hito-more,
            #hito-bar.hito-menu-open #hito-more { opacity: .8; pointer-events: auto; }
        }
        @media (pointer: coarse) {
            #hito-bar { min-height: 52px; padding-left: 46px; padding-right: 46px; }
            #hito-more { width: 44px; height: 44px; right: 1px; }
            #hito-actions button { min-height: 44px; }
        }
        @media (prefers-reduced-motion: reduce) {
            *, *::before, *::after { animation: none !important; transition: none !important; }
        }
        @media print { #hito-bar, #hito-settings-overlay { display: none !important; } }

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
            background: var(--hito-panel-bg); border-radius: 16px;
            box-shadow: 0 8px 40px rgba(0,0,0,.25);
            font-family: -apple-system, "Segoe UI", "Microsoft YaHei", sans-serif;
            color: var(--hito-panel-text); transform: scale(.92); transition: transform .2s;
        }
        #hito-settings-overlay.hito-show #hito-settings-panel { transform: scale(1); }
        #hito-settings-panel .hito-sp-header {
            padding: 18px 24px; font-size: 18px; font-weight: 600;
            border-bottom: 1px solid var(--hito-border); display: flex; justify-content: space-between; align-items: center;
        }
        #hito-settings-panel .hito-sp-close { cursor: pointer; font-size: 22px; color: var(--hito-muted); line-height: 1; border: 0; background: none; padding: 6px; }
        #hito-settings-panel .hito-sp-close:hover { color: var(--hito-panel-text); }
        #hito-settings-panel .hito-sp-body { padding: 16px 24px; }
        #hito-settings-panel .hito-sp-row {
            display: flex; align-items: center; justify-content: space-between;
            padding: 10px 0; border-bottom: 1px solid var(--hito-border); gap: 12px;
        }
        #hito-settings-panel .hito-sp-row:last-child { border-bottom: none; }
        #hito-settings-panel [data-frost-only][hidden] { display: none; }
        #hito-settings-panel .hito-sp-label { font-size: 14px; flex-shrink: 0; }
        #hito-settings-panel .hito-sp-hint  { font-size: 12px; color: var(--hito-muted); margin-top: 2px; }
        #hito-settings-panel .hito-sp-control { flex: 1; min-width: 0; display: flex; align-items: center; justify-content: flex-end; gap: 8px; }
        #hito-settings-panel select,
        #hito-settings-panel input[type="number"],
        #hito-settings-panel input[type="text"] {
            padding: 5px 10px; border: 1px solid var(--hito-border); border-radius: 6px;
            font-size: 13px; width: 140px; max-width: 100%; text-align: right;
            background: var(--hito-input-bg); color: var(--hito-panel-text);
        }
        #hito-settings-panel input[type="range"] { width: 140px; min-width: 0; accent-color: var(--hito-accent); }
        #hito-settings-panel input[type="color"] { width: 44px; height: 28px; border: 1px solid var(--hito-border); border-radius: 6px; cursor: pointer; background: var(--hito-input-bg); }
        #hito-settings-panel input[type="checkbox"] { width: 18px; height: 18px; cursor: pointer; }
        #hito-settings-panel textarea {
            width: 100%; min-height: 80px; padding: 8px 10px;
            border: 1px solid var(--hito-border); border-radius: 6px; font-size: 13px;
            background: var(--hito-input-bg); color: var(--hito-panel-text);
            font-family: "Consolas", "Monaco", monospace; resize: vertical;
            line-height: 1.5; box-sizing: border-box;
        }
        #hito-settings-panel textarea:focus { border-color: var(--hito-accent); }
        #hito-settings-panel .hito-sp-section {
            margin-top: 16px; padding-top: 12px;
            border-top: 2px solid var(--hito-border);
        }
        #hito-settings-panel .hito-sp-section-title {
            font-size: 14px; font-weight: 600; color: var(--hito-accent);
            margin-bottom: 4px; display: flex; align-items: center; gap: 6px;
        }
        #hito-settings-panel .hito-sp-row-block {
            display: block; padding: 10px 0; border-bottom: 1px solid var(--hito-border);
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
            padding: 14px 24px; border-top: 1px solid var(--hito-border);
            display: flex; justify-content: flex-end; gap: 10px; flex-wrap: wrap;
        }
        #hito-settings-panel .hito-btn {
            padding: 8px 20px; border-radius: 8px; font-size: 14px;
            cursor: pointer; border: none; transition: opacity .2s;
        }
        #hito-settings-panel .hito-btn:hover { opacity: .85; }
        #hito-settings-panel .hito-btn-primary { background: #4f8cf0; color: #fff; }
        #hito-settings-panel .hito-btn-reset   { background: var(--hito-soft-bg); color: var(--hito-panel-text); }
        #hito-settings-panel button:disabled { opacity: .5; cursor: default; }
        #hito-settings-panel .hito-value-tag {
            font-size: 12px; color: var(--hito-muted); min-width: 38px; text-align: right;
        }
        #hito-cfg-categories { border: 0; padding: 0; margin: 0; min-width: 0; }
        #hito-cfg-categories legend { padding: 0; margin-bottom: 6px; }
        .hito-categories { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 8px; }
        .hito-category { display: inline-flex; align-items: center; gap: 5px; padding: 4px 8px; border: 1px solid var(--hito-border); border-radius: 14px; font-size: 12px; cursor: pointer; }
        #hito-settings-panel .hito-category input { width: 15px; height: 15px; margin: 0; accent-color: var(--hito-accent); }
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
        applyTheme();
        if (hostElement.parentNode !== document.documentElement) document.documentElement.appendChild(hostElement);
        return shadowRoot;
    }

    function getUIElement(id) {
        return shadowRoot ? shadowRoot.getElementById(id) : null;
    }

    function parseRgba(value) {
        const match = String(value || '').match(/^rgba?\(\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*(?:,\s*([^)\s]+)\s*)?\)$/i);
        if (!match) return null;
        const alpha = match[4] !== undefined ? parseFloat(match[4]) : 1;
        return [Number(match[1]), Number(match[2]), Number(match[3]), Number.isFinite(alpha) ? alpha : 1];
    }

    function shouldUseDarkBarText(appearance, hostDark) {
        const parts = parseRgba(appearance.background);
        if (!parts) return false;
        const lum = (0.299 * parts[0] + 0.587 * parts[1] + 0.114 * parts[2]) / 255;
        if (parts[3] >= 0.45) return lum > 0.62;
        return !hostDark && lum > 0.62 && parts[3] >= 0.25;
    }

    function applyTheme() {
        if (!hostElement) return;
        const appearance = effectiveAppearance();
        const theme = appearance.theme;
        const dark = theme === 'dark' || (theme === 'system' && systemTheme && systemTheme.matches);
        hostElement.dataset.theme = dark ? 'dark' : 'light';
        hostElement.style.setProperty('color-scheme', dark ? 'dark' : 'light', 'important');
        const bar = getUIElement('hito-bar');
        if (bar) {
            const darkText = appearance.material === 'frost' && shouldUseDarkBarText(appearance, dark);
            bar.style.setProperty('--hito-fg', darkText ? '#1f2329' : '#fff');
            bar.style.setProperty('--hito-more-hover', darkText ? 'rgba(0,0,0,.08)' : 'rgba(255,255,255,.12)');
        }
    }

    /* ============================================================
     *  液态玻璃：小型位移贴图由浏览器应用到实际页面背景
     * ============================================================ */
    function ensureLiquidFilter() {
        if (getUIElement('hito-liquid-filter')) return true;
        if (!window.CSS?.supports('backdrop-filter', 'url(#hito-liquid-filter)')) return false;
        // 162×34 PNG；R/G 分别是水平/垂直偏移，中央中性，外缘最多偏移 8 CSS px。
        const map = 'iVBORw0KGgoAAAANSUhEUgAAAKIAAAAiCAIAAABTIJWUAAADu0lEQVR42u2YzSt0fRiAz1axwCMLLMZiNr5CimYjSSGZBUWKmITUkfE5Omau' +
            'GSfj4zFySkhDlCgWI6Ek2UyUkK/NLFhgIQ8WlO37mL/iPU/31fUX3Ff9uu+fYrWSYSE3lcJkihOoiKMmhuZY1HiGEuGXaA5HEzHiWY5lK4a9' +
            'OI4TOE3mMpU7CxEriiWDv6UzLeSnYEuiMo0GK+1ZOPPQCkA0iXoBgTzms1izsptGOInzFG6jjR8yUFJzsWT+lM5JpzSb2iIcJajl9FcxbAfR' +
            'JI7YmajCKCdYwmYRh9lcpUcbZ/KUi5JcSEo+6TnYbFSX0WSns46eRlwO3K0gmkRfK34HU43M1rFiZ7uMsI37HJ7zeSlESSgmyUZ2KWXV1NfT' +
            '1kJ3B4MqmhNPL4gm0duL7mRMZbqDhRbW6zmo5rqUVxvvxShxFaRVUlSLvYmWNrq6GOhDc+HRYFg0k14N3cV4HzNdLLURauKklsdKPitQYmqw' +
            'NlDioK6Tjm76BtA0PG4EM+J1o2tMDjDXzUYnRw4iDXzXoMQ2k9VOuUpjD+ogLg23R8ZlYnwe/BrGIKs97KvctPPVjBKvkuekqh+HC6eGJo3N' +
            'j+4hoBF0sdPPhZMPFSVxiAIN+zCtbno9P4+8YHZG4LeHRTehYc403oZQfkXPa3t0Le9FMv8rmWERQnAGf5DMklmQzIJkFiSzIJkFySxIZkEy' +
            'S2bJLJkFySxIZuF/lTlxlAId+witPnq9kvlfyexl0UdohDOdt1GUeIO8AFUTOPw4dTSvTMn06F4COkE/OxNcBPgwUGKXyZqn3KBxCnUMl45b' +
            'SpsZnxe/jjHG6hT7BjfzfC2jxGxhXaMkSN0sHdP0jaPpeHwyLlPi9aHrTI4zN83GLEdBImt8b6HE7ZG2S9Em9hVaFuiaYWASzY9Hj77xonn0' +
            '6uh+xieZmWFpgdAKJ5s87vK5h5JwTFKY7EPKtqlfp22J7jkGDbQAnt/RjU00g97f6AHGDKbnWFhifZ2Dba4PeQ3zfoySfErKOelX2MJUH9AU' +
            'onODnlVcQdyL0a1cNIO+RfxBplaZ3WAlxPYB4TD3Vzyf83KKknqJ5RZrhJx7Sq+pPcFxhLpP/w7DoejlJZrBkRATOxj7BI/YPOHwmqt7IhEe' +
            'bnm6RLHc/TTOfCD/GdsrlY80RGi/wXmBdha9rkUzqJ8RuGD+hrUIu4+EXzl/5vYhWvoO5W/jjAdynyh8ofidik9qvmn+Qv1g6C36gyKawdE3' +
            'jA+Wv9j6Zu+T43dOX7h84i5a+j8BQkfhrRRGlQAAAABJRU5ErkJggg==';
        const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        svg.setAttribute('aria-hidden', 'true');
        svg.style.cssText = 'position:absolute;width:0;height:0;pointer-events:none';
        // 如果网页策略禁止内嵌图片，中性位移仍保留普通背景虚化和液态玻璃的外观。
        svg.innerHTML = '<filter id="hito-liquid-filter" x="0%" y="0%" width="100%" height="100%" color-interpolation-filters="sRGB">' +
            '<feFlood flood-color="#808080" result="neutral"/>' +
            '<feImage href="data:image/png;base64,' + map + '" preserveAspectRatio="none" result="rim"/>' +
            '<feComposite in="rim" in2="neutral" operator="over" result="displacement"/>' +
            '<feDisplacementMap in="SourceGraphic" in2="displacement" scale="16" xChannelSelector="R" yChannelSelector="G"/></filter>';
        shadowRoot.appendChild(svg);
        return true;
    }

    function pageTone() {
        const root = getComputedStyle(document.documentElement);
        const body = document.body ? getComputedStyle(document.body) : root;
        const schemes = (body.colorScheme || root.colorScheme || '').split(/\s+/);
        const darkCanvas = schemes.includes('dark') && (!schemes.includes('light') || (systemTheme && systemTheme.matches));
        const base = darkCanvas ? 18 : 255;
        let color = [base, base, base];
        for (const style of (body === root ? [root] : [root, body])) {
            const rgb = parseRgba(style.backgroundColor);
            if (!rgb || style.backgroundImage !== 'none') return 'light';
            color = color.map(function (channel, index) { return channel * (1 - rgb[3]) + rgb[index] * rgb[3]; });
        }
        const [r, g, b] = color.map(function (channel) {
            const c = channel / 255;
            return c <= .04045 ? c / 12.92 : Math.pow((c + .055) / 1.055, 2.4);
        });
        return .2126 * r + .7152 * g + .0722 * b > .34 ? 'light' : 'dark';
    }

    let liquidFrame = null;
    let liquidObserver = null;
    let liquidBody = null;

    function updateLiquidTone() {
        const bar = getUIElement('hito-bar');
        if (!bar || bar.dataset.material !== 'liquid' || document.hidden || document.fullscreenElement) return;
        const tone = pageTone();
        if (bar.dataset.pageTone !== tone) bar.dataset.pageTone = tone;
    }

    function scheduleLiquidTone() {
        if (liquidFrame !== null) return;
        liquidFrame = requestAnimationFrame(function () {
            liquidFrame = null;
            updateLiquidTone();
        });
    }

    function watchLiquidPage() {
        if (typeof MutationObserver === 'undefined' || (liquidObserver && liquidBody === document.body)) return;
        if (!liquidObserver) {
            liquidObserver = new MutationObserver(function () {
                if (liquidBody !== document.body) watchLiquidPage();
                scheduleLiquidTone();
            });
            window.addEventListener('resize', scheduleLiquidTone);
        }
        liquidObserver.disconnect();
        liquidBody = document.body;
        const attributes = ['class', 'style', 'data-theme', 'data-color-mode', 'data-color-scheme', 'data-bs-theme'];
        liquidObserver.observe(document.documentElement, { childList: true, attributeFilter: attributes });
        if (liquidBody) liquidObserver.observe(liquidBody, { attributeFilter: attributes });
    }

    function stopLiquidWatch() {
        if (!liquidObserver && liquidFrame === null) return;
        if (liquidObserver) liquidObserver.disconnect();
        liquidObserver = null;
        liquidBody = null;
        if (liquidFrame !== null) cancelAnimationFrame(liquidFrame);
        liquidFrame = null;
        window.removeEventListener('resize', scheduleLiquidTone);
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
        const appearance = effectiveAppearance();
        applyTheme();
        if (hostElement) hostElement.style.setProperty('z-index', String(CONFIG.zindex), 'important');
        const bar = getUIElement('hito-bar');
        if (!bar) return;
        const placement = getUIElement('hito-placement');
        placement.style.setProperty('--hito-mx', appearance.marginX + 'px');
        placement.dataset.position = appearance.position;
        placement.dataset.align = appearance.align;
        bar.style.setProperty('--hito-bg', appearance.background);
        bar.style.setProperty('--hito-blur', appearance.blur + 'px');
        bar.style.setProperty('--hito-fs', appearance.fontSize + 'px');
        bar.style.setProperty('--hito-mw', appearance.maxWidth + '%');
        bar.style.setProperty('--hito-op', appearance.opacity);
        bar.style.opacity = appearance.opacity;
        bar.dataset.material = appearance.material;
        if (appearance.material === 'liquid' && !document.hidden && !document.fullscreenElement) {
            bar.toggleAttribute('data-refraction', ensureLiquidFilter());
            updateLiquidTone();
            watchLiquidPage();
        } else {
            stopLiquidWatch();
            bar.removeAttribute('data-refraction');
            delete bar.dataset.pageTone;
        }
        bar.classList.toggle('hito-fade', appearance.animation);
        bar.style.display = document.fullscreenElement ? 'none' : 'flex';
        positionActions();
    }

    /* ============================================================
     *  一言获取
     * ============================================================ */
    let refreshTimer = null;
    let feedbackTimer = null;
    let activeRequest = null;
    let requestGeneration = 0;
    let lastQuote = null;
    let lastQuoteCategory = '';
    let retryAfter = 0;
    let nextRequestAt = 0;
    let backoffUntil = 0;
    let failureCount = 0;
    let pendingInitialFetch = false;
    let lastError = '';
    let lastAttemptCategory = '';

    function canFetch() {
        return CONFIG.enabled && isSiteAllowed() && !sessionHidden && !document.hidden && !document.fullscreenElement;
    }

    function clearRefreshTimer() {
        if (refreshTimer !== null) clearTimeout(refreshTimer);
        refreshTimer = null;
    }

    function clearFeedbackTimer() {
        if (feedbackTimer !== null) clearTimeout(feedbackTimer);
        feedbackTimer = null;
    }

    function cancelRequest() {
        clearRefreshTimer();
        pendingInitialFetch = false;
        requestGeneration++;
        const request = activeRequest;
        activeRequest = null;
        const bar = getUIElement('hito-bar');
        if (bar) bar.removeAttribute('aria-busy');
        // 先使回调失效，再 abort，兼容同步触发 onabort 的脚本管理器。
        if (request && request.handle && typeof request.handle.abort === 'function') request.handle.abort();
    }

    function formatAttribution(quote) {
        const author = quote.from_who || '';
        const work = quote.from || '';
        if (author && author === work) return '—— ' + author;
        const title = work ? (/^《.*》$/.test(work) ? work : '《' + work + '》') : '';
        return author || title ? '—— ' + author + title : '';
    }

    function setFeedback(message, autoClearMs) {
        clearFeedbackTimer();
        const feedback = getUIElement('hito-feedback');
        if (feedback) feedback.textContent = message;
        if (message && autoClearMs > 0) {
            feedbackTimer = setTimeout(function () {
                feedbackTimer = null;
                const current = getUIElement('hito-feedback');
                if (current && current.textContent === message) current.textContent = '';
                positionActions();
            }, autoClearMs);
        }
        positionActions();
    }

    function setQuoteMessage(message) {
        const content = getUIElement('hito-content');
        if (content) {
            content.textContent = message;
            positionActions();
        }
    }

    function renderQuote(bar) {
        if (!lastQuote || !bar) return;
        const content = bar.querySelector('#hito-content');
        if (!content) return;
        const text = document.createElement('span');
        text.className = 'hito-text';
        text.textContent = lastQuote.hitokoto;
        content.replaceChildren(text);
        const attribution = formatAttribution(lastQuote);
        if (effectiveAppearance().showFrom && attribution) {
            const from = document.createElement('span');
            from.className = 'hito-from';
            from.textContent = attribution;
            content.appendChild(from);
        }
        const copy = getUIElement('hito-copy');
        if (copy) copy.disabled = false;
        positionActions();
    }

    async function copyQuote() {
        if (!lastQuote) return;
        const attribution = formatAttribution(lastQuote);
        const text = lastQuote.hitokoto + (attribution ? '\n' + attribution : '');
        try {
            setFeedback('正在复制…');
            if (typeof GM_setClipboard === 'function') {
                await new Promise(function (resolve, reject) {
                    let settled = false;
                    const finish = function (error) {
                        if (settled) return;
                        settled = true;
                        clearTimeout(timer);
                        if (error) reject(error); else resolve();
                    };
                    const timer = setTimeout(function () { finish(new Error('Clipboard confirmation timed out')); }, 3000);
                    try {
                        const result = GM_setClipboard(text, 'text', function () { finish(); });
                        if (result && typeof result.then === 'function') result.then(function () { finish(); }, finish);
                    } catch (error) { finish(error); }
                });
            }
            else if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') await navigator.clipboard.writeText(text);
            else throw new Error('Clipboard unavailable');
            setFeedback('已复制正文与出处', 2500);
        } catch (e) {
            setFeedback('复制失败，请检查脚本剪贴板权限', 4000);
        }
    }

    function fetchHitokoto(reason) {
        reason = typeof reason === 'string' ? reason : 'initial';
        if (!canFetch() || activeRequest) return;
        const bar = ensureBar();
        if (!bar) return;
        const now = Date.now();
        const remaining = Math.max(nextRequestAt, retryAfter, backoffUntil) - now;
        if (remaining > 0) {
            if (!lastQuote) setQuoteMessage(lastError || '一言加载中...');
            if (reason === 'manual' || (!lastQuote && lastError)) {
                setFeedback('请 ' + Math.ceil(remaining / 1000) + ' 秒后重试', Math.min(remaining, 2500));
            }
            // 首次展示或切换分类的请求可延后执行；0 间隔不会自动重试已经失败的请求。
            if (reason === 'initial' && !lastQuote && !lastError) pendingInitialFetch = true;
            setupTimer();
            return;
        }
        clearRefreshTimer();
        pendingInitialFetch = false;
        nextRequestAt = now + 1000;
        setFeedback('');
        bar.setAttribute('aria-busy', 'true');
        const category = categoryKey();
        lastAttemptCategory = category;
        lastError = '';
        if (!lastQuote) setQuoteMessage('一言加载中...');
        const query = CONFIG.categories.map(function (key) { return 'c=' + encodeURIComponent(key); });
        query.push('encode=json');
        const url = 'https://v1.hitokoto.cn/?' + query.join('&');
        const generation = ++requestGeneration;
        const request = { handle: null, category: category };
        activeRequest = request;

        function finish(error, quote, rateLimited) {
            if (generation !== requestGeneration || activeRequest !== request) return;
            activeRequest = null;
            bar.removeAttribute('aria-busy');
            if (!canFetch() || category !== categoryKey()) return;
            if (quote) {
                lastQuote = quote;
                lastQuoteCategory = category;
                retryAfter = 0;
                backoffUntil = 0;
                failureCount = 0;
                renderQuote(bar);
                bar.title = '点击正文换句，右键打开设置；更多操作见 ⋯';
                if (effectiveAppearance().animation) {
                    bar.classList.remove('hito-fade');
                    void bar.offsetWidth;
                    bar.classList.add('hito-fade');
                }
            } else {
                lastError = error;
                // 已有句子时保留内容；首屏失败则显示可重试提示。
                if (!rateLimited) {
                    failureCount++;
                    const base = 2000 * Math.pow(2, Math.min(failureCount - 1, 5));
                    backoffUntil = Date.now() + Math.min(60000, Math.round(base * (0.85 + Math.random() * 0.3)));
                }
                if (!lastQuote) setQuoteMessage(error);
                else setFeedback(error);
                bar.title = error;
            }
            setupTimer();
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
                        finish('一言服务限制了上次请求，点击重试', null, true);
                        return;
                    }
                    if (res.status < 200 || res.status >= 300) {
                        finish('服务暂不可用（HTTP ' + res.status + '），点击重试');
                        return;
                    }
                    try {
                        const d = JSON.parse(res.responseText);
                        if (!d || typeof d.hitokoto !== 'string' || !d.hitokoto.trim()) throw new Error('Invalid quote');
                        finish(null, {
                            hitokoto: d.hitokoto.trim(),
                            from: typeof d.from === 'string' ? d.from.trim() : '',
                            from_who: typeof d.from_who === 'string' ? d.from_who.trim() : '',
                            uuid: typeof d.uuid === 'string' ? d.uuid : '',
                            type: typeof d.type === 'string' && Object.hasOwn(CATEGORIES, d.type) ? d.type : '',
                        });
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
        clearRefreshTimer();
        if (!canFetch() || activeRequest || (!pendingInitialFetch && CONFIG.refreshInterval === 0)) return;
        const gate = Math.max(0, nextRequestAt, retryAfter, backoffUntil) - Date.now();
        const delay = Math.max(pendingInitialFetch ? 0 : CONFIG.refreshInterval * 1000, gate);
        refreshTimer = setTimeout(function () {
            refreshTimer = null;
            fetchHitokoto(pendingInitialFetch ? 'initial' : 'timer');
        }, Math.min(2147483647, delay));
    }

    /* ============================================================
     *  创建浮动条
     * ============================================================ */
    let actionDismiss = null;

    function positionActions() {
        const menu = getUIElement('hito-actions');
        const bar = getUIElement('hito-bar');
        const placement = getUIElement('hito-placement');
        if (!bar || !menu || menu.hidden || !placement) return;
        const safe = placement.getBoundingClientRect();
        const minTop = safe.top + 8;
        const maxBottom = safe.bottom - 8;
        menu.style.maxWidth = Math.max(0, safe.width - 16) + 'px';
        menu.style.maxHeight = Math.max(0, safe.height - 16) + 'px';
        const rect = bar.getBoundingClientRect();
        const { width, height } = menu.getBoundingClientRect();
        const below = rect.bottom + 8;
        const above = rect.top - height - 8;
        let top = placement.dataset.position === 'bottom' ? above : below;
        if (top < minTop && below + height <= maxBottom) top = below;
        else if (top + height > maxBottom && above >= minTop) top = above;
        top = Math.max(minTop, Math.min(top, maxBottom - height));
        const preferredLeft = placement.dataset.align === 'left' && rect.width < width
            ? rect.left
            : rect.right - width;
        const left = Math.max(safe.left + 8, Math.min(preferredLeft, safe.right - width - 8));
        menu.style.left = (left - rect.left) + 'px';
        menu.style.top = (top - rect.top) + 'px';
    }

    function closeActions(restoreFocus) {
        const menu = getUIElement('hito-actions');
        if (!menu || menu.hidden) return;
        menu.hidden = true;
        getUIElement('hito-bar').classList.remove('hito-menu-open');
        const more = getUIElement('hito-more');
        more.setAttribute('aria-expanded', 'false');
        if (actionDismiss) actionDismiss();
        actionDismiss = null;
        if (restoreFocus) more.focus();
    }

    function openActions(focusItem, last) {
        const bar = getUIElement('hito-bar');
        const menu = getUIElement('hito-actions');
        if (!bar || !menu) return;
        const items = function () { return Array.from(menu.querySelectorAll('button:not(:disabled)')); };
        if (menu.hidden) {
            menu.hidden = false;
            bar.classList.remove('hito-fade');
            bar.classList.add('hito-menu-open');
            getUIElement('hito-more').setAttribute('aria-expanded', 'true');
            const outside = function (e) {
                if (e.composedPath().indexOf(bar) === -1) closeActions(false);
            };
            const keydown = function (e) {
                if (e.key === 'Escape') {
                    e.preventDefault();
                    e.stopPropagation();
                    closeActions(true);
                } else if (menu.contains(shadowRoot.activeElement) && ['ArrowDown', 'ArrowUp', 'Home', 'End'].indexOf(e.key) !== -1) {
                    e.preventDefault();
                    const buttons = items();
                    const index = buttons.indexOf(shadowRoot.activeElement);
                    const next = e.key === 'Home' ? 0 : e.key === 'End' ? buttons.length - 1 :
                        (index + (e.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length;
                    buttons[next].focus();
                }
            };
            document.addEventListener('pointerdown', outside, true);
            document.addEventListener('keydown', keydown);
            window.addEventListener('resize', positionActions);
            actionDismiss = function () {
                document.removeEventListener('pointerdown', outside, true);
                document.removeEventListener('keydown', keydown);
                window.removeEventListener('resize', positionActions);
            };
        }
        positionActions();
        if (focusItem) {
            const buttons = items();
            buttons[last ? buttons.length - 1 : 0].focus();
        }
    }

    function ensureBar() {
        const root = getShadowRoot();
        if (!root) return null;
        let bar = root.getElementById('hito-bar');
        if (bar) return bar;

        const placement = document.createElement('div');
        placement.id = 'hito-placement';
        bar = document.createElement('div');
        bar.id = 'hito-bar';
        bar.innerHTML = '<button type="button" id="hito-quote" aria-label="换一句" aria-describedby="hito-content">' +
            '<span id="hito-content"><span class="hito-loading">一言加载中...</span></span></button>' +
            '<button type="button" id="hito-more" aria-label="更多一言操作" title="更多操作" aria-expanded="false" aria-controls="hito-actions">' +
            '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="1.6" fill="currentColor"/><circle cx="12" cy="12" r="1.6" fill="currentColor"/><circle cx="19" cy="12" r="1.6" fill="currentColor"/></svg></button>' +
            '<div id="hito-actions" role="group" aria-label="一言操作" hidden>' +
            '<button type="button" id="hito-copy" disabled aria-label="复制正文与出处"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3"/></svg>复制</button>' +
            '<button type="button" id="hito-settings" aria-label="打开一言设置"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><path d="M4 7h16M4 17h16"/><circle cx="9" cy="7" r="3" fill="var(--hito-panel-bg)"/><circle cx="15" cy="17" r="3" fill="var(--hito-panel-bg)"/></svg>设置</button>' +
            '<button type="button" id="hito-hide" aria-label="本次访问隐藏一言"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><path d="M3 3l18 18M10.6 10.6a2 2 0 0 0 2.8 2.8M9.8 5.3A12 12 0 0 1 12 5c5 0 9 7 9 7a20 20 0 0 1-3 3.8M6.2 6.2C4.2 8 3 12 3 12s4 7 9 7a11 11 0 0 0 5-1.4"/></svg>本次隐藏</button></div>' +
            '<span id="hito-feedback" role="status" aria-live="polite"></span>';
        bar.title = '点击正文换句，右键打开设置；更多操作见 ⋯';
        placement.appendChild(bar);
        root.appendChild(placement);
        renderQuote(bar);

        getUIElement('hito-quote').addEventListener('click', function () {
            closeActions(false);
            fetchHitokoto('manual');
        });
        getUIElement('hito-more').addEventListener('click', function (e) {
            if (getUIElement('hito-actions').hidden) openActions(e.detail === 0);
            else closeActions(false);
        });
        getUIElement('hito-more').addEventListener('keydown', function (e) {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault();
                e.stopPropagation();
                openActions(true, e.key === 'ArrowUp');
            }
        });
        bar.addEventListener('focusout', function (e) {
            if (!bar.contains(e.relatedTarget)) closeActions(false);
        });
        getUIElement('hito-copy').addEventListener('click', function () {
            closeActions(true);
            copyQuote();
        });
        getUIElement('hito-settings').addEventListener('click', openSettings);
        getUIElement('hito-hide').addEventListener('click', function () {
            sessionHidden = true;
            applyConfigChange();
        });
        bar.addEventListener('contextmenu', function (e) {
            e.preventDefault();
            openSettings();
        });

        applyVars();
        return bar;
    }

    function removeBar() {
        closeActions(false);
        clearFeedbackTimer();
        stopLiquidWatch();
        const placement = getUIElement('hito-placement');
        if (placement) placement.remove();
    }

    /* ============================================================
     *  仅监控 html 直接子节点；body 替换不会销毁 Shadow DOM 内部界面
     * ============================================================ */
    let spaObserver = null;
    function setupSPAWatcher() {
        if (spaObserver || !document.documentElement || typeof MutationObserver === 'undefined') return;
        spaObserver = new MutationObserver(function () {
            if (CONFIG.enabled && isSiteAllowed() && !sessionHidden && hostElement && hostElement.parentNode !== document.documentElement) {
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
    let settingsAppearancePreview = null;
    let focusBeforeSettings = null;

    function closeSettings() {
        const overlay = getUIElement('hito-settings-overlay');
        if (overlay) overlay.remove();
        if (settingsKeydown) document.removeEventListener('keydown', settingsKeydown);
        settingsKeydown = null;
        settingsStatusPreview = null;
        settingsAppearancePreview = null;
        appearancePreview = null;
        // 无远程监听或通知尚未送达时，取消也应恢复到最新持久配置。
        const latest = loadConfig();
        const changed = JSON.stringify(latest) !== JSON.stringify(CONFIG);
        CONFIG = latest;
        if (changed) applyConfigChange();
        else {
            applyVars();
            renderQuote(getUIElement('hito-bar'));
        }
        if (focusBeforeSettings && focusBeforeSettings.isConnected && typeof focusBeforeSettings.focus === 'function') focusBeforeSettings.focus();
        focusBeforeSettings = null;
    }

    function openSettings() {
        closeActions(true);
        const root = getShadowRoot();
        if (!root) return;
        let overlay = getUIElement('hito-settings-overlay');
        if (overlay) { closeSettings(); return; }
        const baseline = validateConfig(CONFIG);
        let resetHostOverride = false;
        focusBeforeSettings = root.activeElement || document.activeElement;

        overlay = document.createElement('div');
        overlay.id = 'hito-settings-overlay';

        let catOptions = '<label class="hito-category"><input type="checkbox" id="hito-category-all"' +
            (CONFIG.categories.length === 0 ? ' checked' : '') + '>全部</label>';
        for (const k in CATEGORIES) {
            if (!k) continue;
            catOptions += '<label class="hito-category"><input type="checkbox" id="hito-category-' + k + '" data-category="' + k + '"' +
                (CONFIG.categories.indexOf(k) !== -1 ? ' checked' : '') + '>' + CATEGORIES[k] + '</label>';
        }

        let bgColor = '#000000';
        let bgAlpha = 0.55;
        const rgbaParts = parseRgba(CONFIG.background);
        if (rgbaParts) {
            bgColor = '#' + [rgbaParts[0], rgbaParts[1], rgbaParts[2]].map(function (x) {
                return x.toString(16).padStart(2, '0');
            }).join('');
            bgAlpha = rgbaParts[3];
        }

        overlay.innerHTML = `
            <div id="hito-settings-panel" role="dialog" aria-modal="true" aria-labelledby="hito-settings-title" tabindex="-1">
                <div class="hito-sp-header">
                    <span id="hito-settings-title">一言 · 设置</span>
                    <button type="button" class="hito-sp-close" id="hito-sp-close" aria-label="关闭设置">&times;</button>
                </div>
                <div class="hito-sp-body">
                    <div class="hito-sp-hint" id="hito-sync-notice" role="status"></div>
                    <div class="hito-sp-hint">外观修改即时预览；取消或关闭不保存。总开关和站点规则保存后生效。</div>
                    <div class="hito-sp-row">
                        <div>
                            <label class="hito-sp-label" for="hito-cfg-enabled">启用一言</label>
                            <div class="hito-sp-hint">关闭后不再显示</div>
                        </div>
                        <div class="hito-sp-control">
                            <input type="checkbox" id="hito-cfg-enabled" ${CONFIG.enabled ? 'checked' : ''}>
                        </div>
                    </div>

                    <div class="hito-sp-row-block">
                        <fieldset id="hito-cfg-categories" aria-describedby="hito-category-hint">
                            <legend class="hito-sp-label">句子分类</legend>
                            <div class="hito-sp-hint" id="hito-category-hint">可选择多个；全部或不勾选表示不限分类。</div>
                            <div class="hito-categories">${catOptions}</div>
                        </fieldset>
                    </div>

                    <div class="hito-sp-row">
                        <div>
                            <label class="hito-sp-label" for="hito-cfg-refresh">自动刷新</label>
                            <div class="hito-sp-hint">0 = 不自动刷新</div>
                        </div>
                        <div class="hito-sp-control">
                            <input type="number" id="hito-cfg-refresh" min="0" max="3600" value="${CONFIG.refreshInterval}" style="width:70px"> 秒
                        </div>
                    </div>

                    <div class="hito-sp-row">
                        <div>
                            <label class="hito-sp-label" for="hito-cfg-position">显示位置</label>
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
                            <label class="hito-sp-label" for="hito-cfg-align">水平对齐</label>
                        </div>
                        <div class="hito-sp-control">
                            <select id="hito-cfg-align">
                                <option value="left" ${CONFIG.align==='left'?'selected':''}>居左</option>
                                <option value="center" ${CONFIG.align==='center'?'selected':''}>居中</option>
                                <option value="right" ${CONFIG.align==='right'?'selected':''}>居右</option>
                            </select>
                        </div>
                    </div>

                    <div class="hito-sp-row">
                        <label class="hito-sp-label" for="hito-cfg-theme">界面主题</label>
                        <div class="hito-sp-control">
                            <select id="hito-cfg-theme">
                                <option value="system" ${CONFIG.theme==='system'?'selected':''}>跟随系统</option>
                                <option value="light" ${CONFIG.theme==='light'?'selected':''}>浅色</option>
                                <option value="dark" ${CONFIG.theme==='dark'?'selected':''}>深色</option>
                            </select>
                        </div>
                    </div>

                    <div class="hito-sp-row">
                        <label class="hito-sp-label" for="hito-cfg-material">浮条材质</label>
                        <div class="hito-sp-control">
                            <select id="hito-cfg-material">
                                <option value="frost" ${CONFIG.material==='frost'?'selected':''}>毛玻璃</option>
                                <option value="liquid" ${CONFIG.material==='liquid'?'selected':''}>液态玻璃（自动适配）</option>
                            </select>
                        </div>
                    </div>

                    <div class="hito-sp-row">
                        <div>
                            <label class="hito-sp-label" for="hito-cfg-fontSize">字号</label>
                        </div>
                        <div class="hito-sp-control">
                            <input type="range" id="hito-cfg-fontSize" min="8" max="48" value="${CONFIG.fontSize}">
                            <span class="hito-value-tag" id="hito-val-fontSize">${CONFIG.fontSize}px</span>
                        </div>
                    </div>

                    <div class="hito-sp-row">
                        <div>
                            <label class="hito-sp-label" for="hito-cfg-opacity">透明度</label>
                        </div>
                        <div class="hito-sp-control">
                            <input type="range" id="hito-cfg-opacity" min="0" max="1" step="0.05" value="${CONFIG.opacity}">
                            <span class="hito-value-tag" id="hito-val-opacity">${CONFIG.opacity}</span>
                        </div>
                    </div>

                    <div class="hito-sp-row" data-frost-only>
                        <div>
                            <label class="hito-sp-label" for="hito-cfg-bgColor">背景色</label>
                        </div>
                        <div class="hito-sp-control">
                            <input type="color" id="hito-cfg-bgColor" value="${bgColor}">
                            <input type="range" id="hito-cfg-bgAlpha" aria-label="背景透明度" min="0" max="1" step="0.05" value="${bgAlpha}" style="width:80px">
                            <span class="hito-value-tag" id="hito-val-bgAlpha">${bgAlpha}</span>
                        </div>
                    </div>

                    <div class="hito-sp-row" data-frost-only>
                        <div>
                            <label class="hito-sp-label" for="hito-cfg-blur">毛玻璃模糊</label>
                        </div>
                        <div class="hito-sp-control">
                            <input type="range" id="hito-cfg-blur" min="0" max="40" step="0.1" value="${CONFIG.blur}">
                            <span class="hito-value-tag" id="hito-val-blur">${CONFIG.blur}px</span>
                        </div>
                    </div>

                    <div class="hito-sp-row">
                        <div>
                            <label class="hito-sp-label" for="hito-cfg-marginX">边距</label>
                            <div class="hito-sp-hint">距上/下边缘</div>
                        </div>
                        <div class="hito-sp-control">
                            <input type="number" id="hito-cfg-marginX" min="0" max="500" value="${CONFIG.marginX}" style="width:70px"> px
                        </div>
                    </div>

                    <div class="hito-sp-row">
                        <div>
                            <label class="hito-sp-label" for="hito-cfg-maxWidth">最大宽度</label>
                        </div>
                        <div class="hito-sp-control">
                            <input type="range" id="hito-cfg-maxWidth" min="20" max="100" step="0.1" value="${CONFIG.maxWidth}">
                            <span class="hito-value-tag" id="hito-val-maxWidth">${CONFIG.maxWidth}%</span>
                        </div>

                    </div>

                    <div class="hito-sp-row">
                        <div>
                            <label class="hito-sp-label" for="hito-cfg-showFrom">显示来源</label>
                            <div class="hito-sp-hint">作者及作品；复制时始终保留出处</div>
                        </div>
                        <div class="hito-sp-control">
                            <input type="checkbox" id="hito-cfg-showFrom" ${CONFIG.showFrom ? 'checked' : ''}>
                        </div>
                    </div>

                    <div class="hito-sp-row">
                        <div>
                            <label class="hito-sp-label" for="hito-cfg-animation">切换动画</label>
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
                                <div class="hito-sp-label">当前站点规则</div>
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
                            <label class="hito-sp-label" for="hito-cfg-siteMode">匹配模式</label>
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
                            <label class="hito-sp-label" for="hito-cfg-siteList">域名列表</label>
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
                    <button class="hito-btn hito-btn-reset" id="hito-btn-cancel">取消</button>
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

        // ---- 数值标签与外观预览 ----
        const material = getUIElement('hito-cfg-material');
        const frostControls = overlay.querySelectorAll('[data-frost-only]');
        function updateMaterialControls() {
            frostControls.forEach(function (row) { row.hidden = material.value === 'liquid'; });
        }
        updateMaterialControls();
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
        getUIElement('hito-btn-cancel').addEventListener('click', closeSettings);
        const categoryInputs = Array.from(overlay.querySelectorAll('[data-category]'));
        const allCategories = getUIElement('hito-category-all');
        allCategories.addEventListener('change', function () {
            if (allCategories.checked) categoryInputs.forEach(function (input) { input.checked = false; });
            allCategories.checked = categoryInputs.every(function (input) { return !input.checked; });
        });
        categoryInputs.forEach(function (input) {
            input.addEventListener('change', function () {
                allCategories.checked = categoryInputs.every(function (item) { return !item.checked; });
            });
        });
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
                    const controls = Array.from(overlay.querySelectorAll('button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled)'))
                        .filter(function (element) { return element.getClientRects().length; });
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
                enabled: checked('hito-cfg-enabled'),
                categories: categoryInputs.filter(function (input) { return input.checked; }).map(function (input) { return input.dataset.category; }),
                refreshInterval: number('hito-cfg-refresh'), position: newVal('hito-cfg-position'), align: newVal('hito-cfg-align'),
                fontSize: number('hito-cfg-fontSize'), opacity: number('hito-cfg-opacity'),
                material: material.value,
                background: 'rgba(' + r + ',' + g + ',' + b + ',' + bgA + ')',
                blur: number('hito-cfg-blur'), marginX: number('hito-cfg-marginX'), maxWidth: number('hito-cfg-maxWidth'),
                showFrom: checked('hito-cfg-showFrom'), animation: checked('hito-cfg-animation'),
                theme: newVal('hito-cfg-theme'),
                siteMode: newVal('hito-cfg-siteMode'), siteList: newVal('hito-cfg-siteList'),
            }));
        }
        // 浏览器可能按滑块 step 对旧值取整，未编辑的字段不能因此覆盖远程更新。
        const initialDraft = readSettingsDraft();

        function mergeSettingsDraft() {
            const draft = readSettingsDraft();
            const merged = Object.assign({}, CONFIG, { siteOverrides: Object.assign({}, CONFIG.siteOverrides) });
            Object.keys(draft).forEach(function (key) {
                if (['siteOverrides', 'background', 'category', 'schemaVersion'].indexOf(key) !== -1) return;
                if (JSON.stringify(draft[key]) !== JSON.stringify(initialDraft[key])) merged[key] = draft[key];
            });
            // RGB 与 alpha 分别比较 UI 初值，保留另一分量的远程更新和未编辑的旧精度。
            const parts = function (value) { return value.slice(5, -1).split(',').map(Number); };
            const before = parts(initialDraft.background);
            const edited = parts(draft.background);
            const latest = parts(CONFIG.background);
            let changed = false;
            if (edited.slice(0, 3).join(',') !== before.slice(0, 3).join(',')) {
                latest.splice(0, 3, edited[0], edited[1], edited[2]);
                changed = true;
            }
            if (edited[3] !== before[3]) { latest[3] = edited[3]; changed = true; }
            if (changed) merged.background = 'rgba(' + latest.join(',') + ')';
            if (resetHostOverride) delete merged.siteOverrides[getCurrentHost()];
            return validateConfig(merged);
        }

        function updateAppearancePreview() {
            updateMaterialControls();
            const merged = mergeSettingsDraft();
            appearancePreview = {};
            ['fontSize', 'opacity', 'material', 'background', 'blur', 'marginX', 'maxWidth', 'position', 'align', 'theme', 'showFrom', 'animation'].forEach(function (key) {
                appearancePreview[key] = merged[key];
            });
            applyVars();
            renderQuote(getUIElement('hito-bar'));
        }
        settingsAppearancePreview = updateAppearancePreview;
        overlay.addEventListener('input', updateAppearancePreview);
        overlay.addEventListener('change', updateAppearancePreview);

        // ---- 保存 ----
        getUIElement('hito-btn-save').addEventListener('click', function () {
            // 提交前再读一次持久配置，减少未收到远程通知时的覆盖；仍不承诺原子事务。
            CONFIG = loadConfig();
            CONFIG = mergeSettingsDraft();
            saveConfig(CONFIG);
            closeSettings();
            applyConfigChange();
        });
    }

    function applyConfigChange() {
        if (lastAttemptCategory !== categoryKey()) lastError = '';
        if (settingsAppearancePreview) settingsAppearancePreview();
        if (lastQuote && lastQuoteCategory !== categoryKey()) {
            lastQuote = null;
            setQuoteMessage('一言加载中...');
            setFeedback('');
            const copy = getUIElement('hito-copy');
            if (copy) copy.disabled = true;
        }
        if (!canFetch() || (activeRequest && activeRequest.category !== categoryKey())) cancelRequest();
        if (CONFIG.enabled && isSiteAllowed() && !sessionHidden) {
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
    function toggleCurrentSite(targetAllowed) {
        const host = getCurrentHost();
        if (!host) return;
        CONFIG = loadConfig();
        const currentlyAllowed = isSiteAllowed();
        const allowed = typeof targetAllowed === 'boolean' ? targetAllowed : !currentlyAllowed;
        if (allowed !== currentlyAllowed) {
            if (allowed === isSiteAllowed(CONFIG, true)) delete CONFIG.siteOverrides[host];
            else CONFIG.siteOverrides[host] = allowed;
            saveConfig(CONFIG);
        }
        applyConfigChange();
    }

    function refreshSiteMenu() {
        const canUpdate = typeof GM_unregisterMenuCommand === 'function';
        const targetAllowed = canUpdate ? !isSiteAllowed() : undefined;
        const label = canUpdate ? '🌐 在当前站点' + (targetAllowed ? '启用' : '禁用') : '🌐 切换当前站点启用状态';
        if (siteMenuLabel === label) return;
        if (siteMenuId !== null) GM_unregisterMenuCommand(siteMenuId);
        siteMenuId = GM_registerMenuCommand(label, function () { toggleCurrentSite(targetAllowed); });
        siteMenuLabel = label;
    }

    /* ============================================================
     *  启动
     * ============================================================ */
    GM_registerMenuCommand('⚙ 一言设置', openSettings);
    GM_registerMenuCommand('🔄 换一句', function () { fetchHitokoto('manual'); });
    GM_registerMenuCommand('👁 显示本次隐藏的一言', function () {
        sessionHidden = false;
        applyConfigChange();
    });
    GM_registerMenuCommand('🔌 开关一言', function () {
        CONFIG = loadConfig();
        CONFIG.enabled = !CONFIG.enabled;
        saveConfig(CONFIG);
        applyConfigChange();
    });

    function handlePageState() {
        if (document.hidden || document.fullscreenElement) closeActions(false);
        if (!canFetch()) cancelRequest();
        applyVars();
        setupTimer();
        if (canFetch() && !lastQuote) fetchHitokoto();
    }

    document.addEventListener('visibilitychange', handlePageState);
    document.addEventListener('fullscreenchange', handlePageState);
    // bfcache 恢复后补回资源；离开页面时释放在途请求和计时器。
    window.addEventListener('pagehide', function () {
        closeActions(false);
        cancelRequest();
        stopLiquidWatch();
    });
    window.addEventListener('pageshow', handlePageState);

    if (systemTheme) {
        const updateSystemTheme = function () { applyTheme(); updateLiquidTone(); };
        if (typeof systemTheme.addEventListener === 'function') systemTheme.addEventListener('change', updateSystemTheme);
        else if (typeof systemTheme.addListener === 'function') systemTheme.addListener(updateSystemTheme);
    }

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
