(async function () {
    'use strict';
    const source = await (await fetch('/hitokoto.user.js')).text();
    const tests = [];
    const frames = [];
    const tick = () => new Promise(resolve => setTimeout(resolve, 0));
    function assert(value, message = 'Assertion failed') { if (!value) throw new Error(message); }
    function equal(actual, expected, message = '') {
        if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(`${message} Expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
    }

    async function fixture(config = {}, options = {}) {
        const frame = document.createElement('iframe');
        frame.src = '/fixture.html';
        const loaded = new Promise(resolve => frame.addEventListener('load', resolve, { once: true }));
        document.body.appendChild(frame);
        frames.push(frame);
        await loaded;
        const win = frame.contentWindow;
        const doc = win.document;
        doc.open();
        doc.write('<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>div{color:magenta!important;font-size:90px!important;transform:rotate(10deg)!important}input,button,select{font-size:80px!important}body{margin:0;background:#eee}</style></head><body><p id="page-text">Hostile host CSS fixture</p><div id="hito-bar">Host-owned ID collision</div><div id="hito-settings-overlay">Host-owned overlay collision</div></body></html>');
        if (options.noBody) doc.body.remove();
        doc.close();
        const state = {
            config: structuredClone(config), requests: [], timers: new Map(),
            menu: new Map(), keydown: new Set(), hidden: !!options.hidden,
            fullscreen: null, writes: 0, listener: null, errors: [], observerCount: 0,
            now: 1000000, dark: !!options.dark, themeListeners: new Set(), clipboard: [],
        };
        let nextId = 0;
        win.GM_getValue = () => structuredClone(state.config);
        win.GM_setValue = (name, value) => { state.config = structuredClone(value); state.writes++; };
        if (!options.noClipboard) win.GM_setClipboard = (text, type, callback) => {
            if (options.clipboardError) throw new Error('Clipboard denied');
            if (options.clipboardPromiseError) return Promise.reject(new Error('Clipboard rejected'));
            state.clipboard.push({ text, type });
            if (!options.clipboardSilent) callback();
        };
        Object.defineProperty(win.navigator, 'clipboard', { configurable: true, value: options.nativeClipboard ? {
            async writeText(text) {
                if (options.clipboardError) throw new Error('Clipboard denied');
                state.clipboard.push({ text, type: 'native' });
            },
        } : undefined });
        win.GM_registerMenuCommand = (label, callback) => { const id = nextId++; state.menu.set(id, { label, callback }); return id; };
        if (!options.noOptionalApis) {
            win.GM_unregisterMenuCommand = id => state.menu.delete(id);
            win.GM_addValueChangeListener = (name, callback) => { state.listener = callback; };
        }
        win.GM_xmlhttpRequest = callbacks => {
            if (options.throwRequest) throw new Error('Mock transport failed');
            const request = { callbacks, aborted: false, at: state.now };
            state.requests.push(request);
            return { abort() { request.aborted = true; callbacks.onabort?.(); } };
        };
        win.Date.now = () => state.now;
        win.Math.random = () => 0.5;
        win.setTimeout = (callback, ms) => { const id = ++nextId; state.timers.set(id, { callback, ms, at: state.now + ms }); return id; };
        win.clearTimeout = id => state.timers.delete(id);
        const nativeMatchMedia = win.matchMedia.bind(win);
        win.matchMedia = query => query === '(prefers-color-scheme: dark)' ? {
            get matches() { return state.dark; },
            addEventListener(type, callback) { if (type === 'change') state.themeListeners.add(callback); },
        } : nativeMatchMedia(query);
        if (options.noRefraction) {
            const supports = win.CSS.supports.bind(win.CSS);
            win.CSS.supports = (...args) => args[0] === 'backdrop-filter' && args[1]?.startsWith('url(') ? false : supports(...args);
        }
        Object.defineProperty(doc, 'hidden', { configurable: true, get: () => state.hidden });
        Object.defineProperty(doc, 'fullscreenElement', { configurable: true, get: () => state.fullscreen });
        const add = doc.addEventListener.bind(doc);
        const remove = doc.removeEventListener.bind(doc);
        doc.addEventListener = (type, callback, ...args) => { if (type === 'keydown') state.keydown.add(callback); add(type, callback, ...args); };
        doc.removeEventListener = (type, callback, ...args) => { if (type === 'keydown') state.keydown.delete(callback); remove(type, callback, ...args); };
        win.addEventListener('error', event => { state.errors.push(event.message); });
        const Observer = win.MutationObserver;
        win.MutationObserver = class extends Observer {
            constructor(callback) { super(callback); state.observerCount++; }
        };
        // Tests alone expose the closure for precise configuration-boundary assertions.
        const instrumented = source.replace(/\}\)\(\);\s*$/, 'window.__internals = { validateConfig, isSiteAllowed, patternToRegex, categoryKey, formatAttribution, copyQuote, requestState: () => ({ failureCount, nextRequestAt, backoffUntil, retryAfter, pendingInitialFetch }) };})();');
        win.eval(instrumented);
        await tick();
        function menu(prefix) {
            const entry = [...state.menu.values()].find(item => item.label.startsWith(prefix));
            assert(entry, `Missing menu ${prefix}`);
            return entry;
        }
        const f = {
            frame, win, doc, state,
            root: () => doc.getElementById('hito-universal-host')?.shadowRoot,
            ui: id => f.root()?.getElementById(id),
            action(id) {
                if (f.ui('hito-actions').hidden) f.ui('hito-more').click();
                const button = f.ui(id);
                assert(button && button.getClientRects().length && !button.disabled, 'Action must be visible and enabled: ' + id);
                button.click();
            },
            menu: prefix => menu(prefix).callback(),
            label: prefix => menu(prefix).label,
            advance(ms = 1000) { state.now += ms; },
            fireTimer() {
                const [id, timer] = [...state.timers].sort((a, b) => a[1].at - b[1].at)[0] || [];
                assert(timer, 'No scheduled timer');
                state.timers.delete(id);
                state.now = Math.max(state.now, timer.at);
                timer.callback();
            },
            theme(dark) { state.dark = dark; for (const callback of state.themeListeners) callback({ matches: dark }); },
            respond(index = state.requests.length - 1, quote = { hitokoto: '山高水长。', from: '测试作品' }, status = 200, headers = '') {
                state.requests[index].callbacks.onload({ status, responseText: typeof quote === 'string' ? quote : JSON.stringify(quote), responseHeaders: headers });
            },
            sync(value, remote = true) {
                assert(state.listener, 'Missing value-change listener');
                const old = state.config;
                if (remote) state.config = structuredClone(value);
                state.listener('hitokoto_config', old, structuredClone(value), remote);
            },
            visibility(hidden) { state.hidden = hidden; doc.dispatchEvent(new win.Event('visibilitychange')); },
            fullscreen(active) { state.fullscreen = active ? doc.body : null; doc.dispatchEvent(new win.Event('fullscreenchange')); },
        };
        return f;
    }

    async function test(name, fn) {
        try { await fn(); tests.push({ name, ok: true }); }
        catch (error) { tests.push({ name, ok: false, error: error.stack || String(error) }); }
        finally { for (const frame of frames.splice(0)) frame.remove(); }
    }

    await test('v2.3 configuration migrates without writes; finite values and zero remain valid', async () => {
        const f = await fixture({ refreshInterval: 0, opacity: 0, marginX: 0, background: 'rgba(1,2,3,0)', fontSize: 24 });
        equal(f.state.writes, 0);
        equal(f.state.timers.size, 0);
        const validate = f.win.__internals.validateConfig;
        const valid = validate({ refreshInterval: 0, opacity: 0, blur: 0, marginX: 0 });
        equal([valid.refreshInterval, valid.opacity, valid.blur, valid.marginX], [0, 0, 0, 0]);
        const invalid = validate({ refreshInterval: Infinity, fontSize: NaN, opacity: -1, maxWidth: 999, zindex: Infinity, category: 'unknown', background: 'rgba(999,0,0,1);color:red' });
        equal([invalid.refreshInterval, invalid.fontSize, invalid.opacity, invalid.maxWidth, invalid.zindex, invalid.category, invalid.background], [30, 15, 0, 100, 99999, '', 'rgba(0,0,0,0.55)']);
        equal(validate({ refreshInterval: 0.1 }).refreshInterval, 1);
        equal(validate({ refreshInterval: 9999 }).refreshInterval, 3600);
        equal([validate({ align: 'left' }).align, validate({ align: 'right' }).align, validate({ align: 'invalid' }).align], ['left', 'right', 'center']);
        const a = validate(null); a.siteOverrides.example = false;
        assert(!Object.hasOwn(validate(null).siteOverrides, 'example'), 'Defaults must not share override objects');
    });

    for (const [mode, list] of [['all', 'other.test'], ['whitelist', '*'], ['blacklist', 'other.test']]) {
        await test(`site toggle preserves ${mode} mode/rules and removes redundant exception on second toggle`, async () => {
            const f = await fixture({ siteMode: mode, siteList: list });
            f.respond();
            f.menu('🌐');
            equal(f.state.config.siteMode, mode);
            equal(f.state.config.siteList, list);
            equal(f.state.config.siteOverrides[f.win.location.hostname], false);
            assert(!f.ui('hito-bar'));
            assert(f.label('🌐').endsWith('启用'));
            f.menu('🌐');
            equal(f.state.config.siteOverrides, {});
            equal(f.state.menu.size, 5, 'No duplicate menus');
            assert(f.ui('hito-bar'));
            assert(f.label('🌐').endsWith('禁用'));
        });
    }

    await test('wildcard exceptions affect only one domain; inherited blacklist can be enabled', async () => {
        const f = await fixture({ siteMode: 'blacklist', siteList: '*', enabled: true });
        equal(f.state.requests.length, 0);
        f.menu('🌐');
        equal(f.state.config.siteMode, 'blacklist');
        equal(f.state.config.siteList, '*');
        equal(f.state.config.siteOverrides[f.win.location.hostname], true);
        assert(f.ui('hito-bar'));
        f.respond();
        f.menu('⚙');
        f.ui('hito-btn-resetHost').click();
        f.ui('hito-btn-save').click();
        equal(f.state.config.siteOverrides, {});
        assert(!f.ui('hito-bar'));
    });

    await test('site menu honors its displayed action even when the stored configuration changed silently', async () => {
        const f = await fixture({ refreshInterval: 0 }); f.respond();
        const host = f.win.location.hostname;
        assert(f.label('🌐').endsWith('禁用'));
        f.state.config = { refreshInterval: 0, theme: 'dark', siteMode: 'blacklist', siteList: host, siteOverrides: { 'other.test': true } };
        f.menu('🌐');
        equal(f.state.writes, 0, 'A site already disabled in storage should stay disabled without a write');
        assert(!f.ui('hito-bar') && f.label('🌐').endsWith('启用'));

        f.state.config = { refreshInterval: 0, fontSize: 22, siteMode: 'whitelist', siteList: 'other.test', siteOverrides: { 'other.test': false } };
        f.menu('🌐');
        equal(f.state.config.siteOverrides, { 'other.test': false, [host]: true });
        equal([f.state.writes, f.state.config.siteMode, f.state.config.siteList, f.state.config.fontSize], [1, 'whitelist', 'other.test', 22]);
        assert(f.ui('hito-bar') && f.label('🌐').endsWith('禁用'));
    });

    await test('global and generic site toggles invert the latest saved state without overwriting other settings', async () => {
        const f = await fixture({ refreshInterval: 0 }, { noOptionalApis: true }); f.respond();
        const host = f.win.location.hostname;
        f.state.config = { enabled: false, refreshInterval: 0, fontSize: 23, siteOverrides: { [host]: false, 'other.test': true } };
        f.menu('🔌');
        equal([f.state.config.enabled, f.state.config.fontSize, f.state.writes], [true, 23, 1]);
        equal(f.state.config.siteOverrides, { [host]: false, 'other.test': true });
        assert(!f.ui('hito-bar'));

        f.state.config = { ...f.state.config, fontSize: 26, siteMode: 'whitelist', siteList: '*', siteOverrides: { 'other.test': false } };
        f.menu('🌐');
        equal(f.state.config.siteOverrides, { 'other.test': false, [host]: false });
        equal([f.state.config.fontSize, f.state.config.siteMode, f.state.config.siteList, f.state.writes], [26, 'whitelist', '*', 2]);
        assert(!f.ui('hito-bar'));
    });

    await test('wildcard subdomains and exact exceptions use the same matching logic', async () => {
        const f = await fixture();
        const pattern = f.win.__internals.patternToRegex('*.example.com');
        assert(pattern.test('api.example.com'));
        assert(!pattern.test('example.com'));
        assert(!pattern.test('badexample.com'));
        assert(!f.win.__internals.patternToRegex('example.com').test('exampleXcom'));
        const host = f.win.location.hostname;
        const config = { siteMode: 'whitelist', siteList: '*.example.com', siteOverrides: {} };
        assert(!f.win.__internals.isSiteAllowed(config));
        config.siteOverrides[host] = true;
        assert(f.win.__internals.isSiteAllowed(config));
        assert(!f.win.__internals.isSiteAllowed(config, true));
        config.siteList = host;
        delete config.siteOverrides[host];
        assert(f.win.__internals.isSiteAllowed(config));
    });

    await test('all settings close paths clean Escape listeners, including repeated menu open/close', async () => {
        const f = await fixture(); f.respond();
        const closers = [
            () => f.ui('hito-sp-close').click(),
            () => f.ui('hito-btn-cancel').click(),
            () => f.ui('hito-settings-overlay').dispatchEvent(new f.win.MouseEvent('mousedown', { bubbles: true, composed: true })),
            () => f.ui('hito-btn-save').click(),
            () => f.ui('hito-btn-reset').click(),
            () => f.doc.dispatchEvent(new f.win.KeyboardEvent('keydown', { key: 'Escape' })),
            () => f.menu('⚙'),
        ];
        for (let i = 0; i < 21; i++) {
            f.menu('⚙'); equal(f.state.keydown.size, 1);
            closers[i % closers.length]();
            equal(f.state.keydown.size, 0);
            assert(!f.ui('hito-settings-overlay'));
        }
        await tick();
        equal(f.state.errors, []);
    });

    await test('Shadow DOM isolates hostile CSS and IDs; host surface does not intercept page clicks', async () => {
        const f = await fixture(); f.respond(); f.menu('⚙');
        await new Promise(resolve => f.win.requestAnimationFrame(resolve));
        equal(f.doc.querySelector('#hito-bar').textContent, 'Host-owned ID collision');
        assert(f.ui('hito-bar') !== f.doc.querySelector('#hito-bar'));
        equal(f.win.getComputedStyle(f.ui('hito-bar')).fontSize, '15px');
        equal(f.win.getComputedStyle(f.ui('hito-cfg-refresh')).fontSize, '13px');
        equal(f.win.getComputedStyle(f.root().host).pointerEvents, 'none');
        equal(f.win.getComputedStyle(f.ui('hito-settings-overlay')).pointerEvents, 'auto');
        assert(f.root().host.parentNode === f.doc.documentElement);
        equal(f.doc.querySelectorAll('style').length, 1, 'No stylesheet injected into page');
        f.ui('hito-sp-close').click();
        const target = f.doc.elementFromPoint(500, 700);
        assert(target !== f.root().host, 'Empty overlay surface intercepted clicks');
    });

    await test('enable after disabled startup starts observer; body replacement and host removal preserve quote', async () => {
        const f = await fixture({ enabled: false });
        equal(f.state.observerCount, 0);
        f.menu('🔌'); equal(f.state.observerCount, 1);
        f.respond();
        const root = f.root();
        const quote = f.ui('hito-bar').textContent;
        f.doc.body.replaceWith(f.doc.createElement('body'));
        await tick();
        assert(f.root() === root);
        equal(f.ui('hito-bar').textContent, quote);
        root.host.remove();
        await tick();
        assert(f.root() === root);
        equal(f.ui('hito-bar').textContent, quote);
        equal(f.state.requests.length, 1, 'SPA recovery must not refetch cached quote');
    });

    await test('background startup makes no request; hide aborts and resume respects zero refresh', async () => {
        const f = await fixture({ refreshInterval: 0 }, { hidden: true });
        equal(f.state.requests.length, 0); equal(f.state.timers.size, 0);
        f.visibility(false); equal(f.state.requests.length, 1);
        f.visibility(true); assert(f.state.requests[0].aborted);
        f.respond(0, { hitokoto: 'stale hidden response' });
        assert(!f.ui('hito-bar').textContent.includes('stale'));
        f.advance(); f.visibility(false); equal(f.state.requests.length, 2);
        f.respond();
        f.visibility(true); f.visibility(false);
        equal(f.state.requests.length, 2); equal(f.state.timers.size, 0);
    });

    await test('visibility/fullscreen pause timer; foreground resume creates exactly one timer', async () => {
        const f = await fixture({ refreshInterval: 30 }); f.respond();
        equal(f.state.timers.size, 1);
        f.visibility(true); equal(f.state.timers.size, 0);
        f.visibility(false); f.visibility(false); equal(f.state.timers.size, 1);
        f.fullscreen(true); equal(f.state.timers.size, 0);
        equal(f.ui('hito-bar').style.display, 'none');
        f.menu('🔄'); equal(f.state.requests.length, 1);
        f.fullscreen(false); equal(f.state.timers.size, 1);
        equal(f.ui('hito-bar').style.display, 'flex');
        f.win.dispatchEvent(new f.win.Event('pagehide')); equal(f.state.timers.size, 0);
        f.win.dispatchEvent(new f.win.Event('pageshow')); equal(f.state.timers.size, 1);
    });

    await test('cross-tab updates apply without writeback or unnecessary network calls', async () => {
        const f = await fixture(); f.respond();
        f.sync({ enabled: false }, false);
        assert(f.ui('hito-bar'), 'Local notification should be ignored');
        f.sync({ fontSize: 22, position: 'bottom', refreshInterval: 0 });
        equal(f.ui('hito-bar').style.getPropertyValue('--hito-fs'), '22px');
        equal(f.ui('hito-placement').dataset.position, 'bottom');
        equal(f.state.timers.size, 0); equal(f.state.requests.length, 1); equal(f.state.writes, 0);
        f.sync({ enabled: false }); assert(!f.ui('hito-bar'));
        f.sync({ enabled: true }); assert(f.ui('hito-bar')); equal(f.state.requests.length, 1);
    });

    await test('settings draft merges only edited fields with remote configuration', async () => {
        const f = await fixture(); f.respond(); f.menu('⚙');
        f.ui('hito-cfg-fontSize').value = '21';
        f.sync({ fontSize: 15, position: 'bottom', refreshInterval: 0 });
        assert(f.ui('hito-sync-notice').textContent.includes('其他标签页'));
        f.ui('hito-btn-save').click();
        equal([f.state.config.fontSize, f.state.config.position, f.state.config.refreshInterval], [21, 'bottom', 0]);
        equal(f.state.keydown.size, 0);
    });

    await test('untouched sliders preserve values that do not align with UI step', async () => {
        const f = await fixture({ opacity: 0.913, blur: 8.123, maxWidth: 88.123, background: 'rgba(0,0,0,0.555)' });
        f.respond(); f.menu('⚙'); f.ui('hito-btn-save').click();
        equal([f.state.config.opacity, f.state.config.blur, f.state.config.maxWidth, f.state.config.background], [0.913, 8.123, 88.123, 'rgba(0,0,0,0.555)']);
    });

    await test('empty document body is not required for root-level UI startup', async () => {
        const f = await fixture({}, { noBody: true });
        assert(!f.doc.body);
        assert(f.ui('hito-bar'));
        equal(f.state.requests.length, 1);
        f.respond(); f.menu('⚙');
        assert(f.ui('hito-settings-panel'));
        f.ui('hito-sp-close').click();
        equal(f.state.errors, []);
    });

    await test('390px viewport preserves configured font, panel width, and modal stacking', async () => {
        const f = await fixture({ zindex: 2147483647, fontSize: 24 });
        f.frame.style.width = '390px'; f.frame.style.height = '844px';
        f.respond(0, { hitokoto: '这是用于验证移动端长句子换行及宽度限制的文本。'.repeat(12), from: '布局回归' });
        const quote = f.ui('hito-bar');
        assert(quote.getBoundingClientRect().width <= 390 * 0.9 + 1);
        equal(f.win.getComputedStyle(quote).fontSize, '24px');
        f.menu('⚙');
        const panel = f.ui('hito-settings-panel');
        assert(panel.offsetWidth <= 390 * 0.92 + 1);
        assert(Number(f.win.getComputedStyle(f.ui('hito-settings-overlay')).zIndex) > Number(f.win.getComputedStyle(quote).zIndex));
        panel.scrollTop = panel.scrollHeight;
        const footer = f.ui('hito-btn-save').getBoundingClientRect();
        assert(footer.bottom <= f.win.innerHeight && footer.left >= 0 && footer.right <= f.win.innerWidth, 'Save control must remain reachable');
    });

    await test('disable/category change abort request and discard late response', async () => {
        const f = await fixture();
        f.sync({ category: 'i' });
        assert(f.state.requests[0].aborted);
        equal(f.state.requests.length, 1, 'Category change must respect request spacing');
        f.fireTimer();
        assert(f.state.requests[1].callbacks.url.includes('c=i'));
        f.respond(0, { hitokoto: 'wrong category' });
        assert(!f.ui('hito-bar').textContent.includes('wrong category'));
        f.respond(1, { hitokoto: '正确分类' });
        assert(f.ui('hito-bar').textContent.includes('正确分类'));
        f.advance(); f.menu('🔄'); f.menu('🔌');
        assert(f.state.requests[2].aborted);
        f.respond(2, { hitokoto: 'late disabled' });
        assert(!f.ui('hito-bar'));
    });

    await test('concurrent refreshes deduplicate; HTTP and malformed payload failures permit retry', async () => {
        const f = await fixture();
        f.menu('🔄'); f.menu('🔄'); equal(f.state.requests.length, 1);
        f.respond(0, { error: 'bad' }, 500);
        assert(f.ui('hito-bar').textContent.includes('HTTP 500'));
        f.advance(2000); f.menu('🔄'); f.respond(1, 'not JSON');
        assert(f.ui('hito-bar').textContent.includes('解析失败'));
        f.advance(4000); f.menu('🔄'); f.respond(2, { hitokoto: '' });
        assert(f.ui('hito-bar').textContent.includes('解析失败'));
        f.advance(8000); f.menu('🔄'); f.respond();
        assert(f.ui('hito-bar').textContent.includes('山高水长'));
        f.advance(); f.menu('🔄'); f.state.requests[4].callbacks.ontimeout();
        assert(f.ui('hito-bar').textContent.includes('山高水长'), 'Failure should retain last quote');
        assert(!f.ui('hito-bar').hasAttribute('aria-busy'));
    });

    await test('429 Retry-After suppresses manual and timer requests until cooldown expires', async () => {
        const f = await fixture();
        f.respond(0, {}, 429, 'Retry-After: 120\r\n');
        f.menu('🔄'); f.fireTimer();
        equal(f.state.requests.length, 1);
        f.menu('🔌'); f.menu('🔌');
        assert(f.ui('hito-feedback').textContent.includes('秒后重试'), 'Re-enabling during cooldown should explain the delay');
        f.fireTimer();
        equal(f.state.requests.length, 1);
        f.fireTimer(); equal(f.state.requests.length, 2);
        equal(f.state.requests[1].at - f.state.requests[0].at, 120000);
        f.respond();
        assert(f.ui('hito-bar').textContent.includes('山高水长'));
    });

    await test('rate-limit countdown expires without changing quote or tooltip or scheduling a retry at zero interval', async () => {
        for (const withQuote of [false, true]) {
            const f = await fixture({ refreshInterval: 0 });
            if (withQuote) { f.respond(); f.advance(); f.menu('🔄'); }
            const seconds = withQuote ? 1 : 120;
            f.respond(f.state.requests.length - 1, {}, 429, 'Retry-After: ' + seconds);
            const content = f.ui('hito-content').textContent;
            const title = f.ui('hito-bar').title;
            assert(content.includes(withQuote ? '山高水长' : '上次请求'));
            f.advance(800);
            const count = f.state.requests.length;
            f.menu('🔄');
            assert(f.ui('hito-feedback').textContent.includes('秒后重试'));
            equal(f.ui('hito-bar').title, title, 'The countdown must never replace the tooltip');
            equal([...f.state.timers.values()].map(timer => timer.ms), [withQuote ? 200 : 2500]);
            f.fireTimer();
            equal(f.ui('hito-feedback').textContent, '');
            equal(f.ui('hito-content').textContent, content);
            equal(f.ui('hito-bar').title, title);
            equal([f.state.requests.length, f.state.timers.size], [count, 0]);
            f.advance(seconds * 1000);
            f.menu('🔄'); equal(f.state.requests.length, count + 1);
            f.respond(); equal(f.state.timers.size, 0);
        }
    });

    await test('HTML from API is escaped; loading preserves previous content', async () => {
        const f = await fixture();
        f.respond(0, { hitokoto: '<img src=x onerror=alert(1)>', from: '<script>bad</script>' });
        assert(!f.ui('hito-bar').querySelector('img,script'));
        assert(f.ui('hito-bar').textContent.includes('<img'));
        f.advance();
        const html = f.ui('hito-bar').innerHTML;
        f.menu('🔄'); equal(f.ui('hito-bar').innerHTML, html);
        equal(f.ui('hito-bar').getAttribute('aria-busy'), 'true');
    });

    await test('optional GM APIs may be missing; no duplicate fallback menu or startup failure', async () => {
        const f = await fixture({}, { noOptionalApis: true }); f.respond();
        assert(f.label('🌐').includes('切换'));
        f.menu('🌐'); f.menu('🌐'); equal(f.state.menu.size, 5);
        equal(f.state.errors, []);
    });

    await test('synchronous request errors release request lock and allow retry', async () => {
        const f = await fixture({}, { throwRequest: true });
        assert(f.ui('hito-bar').textContent.includes('请求失败'));
        f.advance(2000);
        f.menu('🔄');
        equal(f.win.__internals.requestState().failureCount, 2);
        assert(!f.ui('hito-bar').hasAttribute('aria-busy'));
        equal(f.state.errors, []);
    });

    await test('settings add/clear buttons update preview; empty numeric input defaults and oversized clamps', async () => {
        const f = await fixture({ siteMode: 'whitelist', siteList: '' });
        f.menu('⚙'); f.ui('hito-btn-addCurrent').click();
        assert(f.ui('hito-site-status').textContent.includes('已启用'));
        f.ui('hito-btn-clearSites').click();
        assert(f.ui('hito-site-status').textContent.includes('已禁用'));
        f.ui('hito-cfg-refresh').value = '';
        f.ui('hito-cfg-marginX').value = '9999';
        f.ui('hito-btn-save').click();
        equal(f.state.config.refreshInterval, 30);
        equal(f.state.config.marginX, 500);
    });

    await test('category migration is deterministic, validated, independent, and read-only', async () => {
        const f = await fixture({ category: 'i', refreshInterval: 0 });
        const validate = f.win.__internals.validateConfig;
        equal(validate({ category: 'i' }).categories, ['i']);
        equal(validate({ category: '' }).categories, []);
        const migrated = validate({ category: 'd', categories: ['i', 'a', 'i', '', 'j', 'unknown', null, '__proto__'] });
        equal([migrated.schemaVersion, migrated.categories, migrated.category], [2, ['a', 'i'], 'a']);
        equal(validate({ category: 'i', categories: [] }).categories, []);
        const first = validate(null); first.categories.push('a');
        equal(validate(null).categories, []);
        equal(f.state.writes, 0);
        assert(f.state.requests[0].callbacks.url.includes('c=i'));
    });

    await test('multi-category requests repeat c parameters and ignore selection order', async () => {
        const f = await fixture({ categories: ['i', 'a', 'a'] });
        const url = new URL(f.state.requests[0].callbacks.url);
        equal(url.searchParams.getAll('c'), ['a', 'i']);
        equal(url.searchParams.get('encode'), 'json');
        f.sync({ categories: ['i', 'a'] });
        assert(!f.state.requests[0].aborted, 'Equivalent sets must not abort a request');
        equal(f.state.requests.length, 1);
        f.respond();
        f.sync({ categories: ['a', 'i'] });
        equal(f.state.requests.length, 1);
    });

    await test('category controls support all, multiple, and empty selections without preview requests', async () => {
        const f = await fixture({ refreshInterval: 0 }); f.respond(); f.menu('⚙');
        const change = input => input.dispatchEvent(new f.win.Event('change', { bubbles: true }));
        const a = f.ui('hito-category-a'); const i = f.ui('hito-category-i'); const all = f.ui('hito-category-all');
        assert(all.checked);
        a.checked = true; change(a); i.checked = true; change(i);
        assert(!all.checked);
        equal(f.state.requests.length, 1);
        f.ui('hito-btn-save').click();
        equal(f.state.config.categories, ['a', 'i']);
        equal(f.state.config.category, 'a');
        equal(f.state.timers.size, 1, 'Required category fetch must wait for spacing, even with zero auto-refresh');
        f.fireTimer(); f.respond(); equal(f.state.timers.size, 0);
        f.menu('⚙');
        const currentAll = f.ui('hito-category-all'); currentAll.checked = true; change(currentAll);
        assert(!f.ui('hito-category-a').checked && !f.ui('hito-category-i').checked);
        f.ui('hito-btn-save').click(); equal(f.state.config.categories, []);
        f.fireTimer();
        equal(new URL(f.state.requests.at(-1).callbacks.url).searchParams.getAll('c'), []);
    });

    await test('manual bursts are spaced even when each response completes immediately', async () => {
        const f = await fixture({ refreshInterval: 0 }); f.respond();
        for (let i = 0; i < 6; i++) { f.advance(100); f.ui('hito-quote').click(); }
        equal(f.state.requests.length, 1);
        assert(f.ui('hito-feedback').textContent.includes('秒后重试'));
        f.advance(400); f.ui('hito-quote').click();
        equal(f.state.requests.length, 2);
        equal(f.state.requests[1].at - f.state.requests[0].at, 1000);
        f.menu('🔄'); equal(f.state.requests.length, 2);
        f.respond(); equal(f.ui('hito-feedback').textContent, '');
    });

    await test('failure backoff doubles, caps, blocks manual bypass, and resets after success', async () => {
        const f = await fixture({ refreshInterval: 1 });
        for (const expected of [2000, 4000, 8000, 16000, 32000, 60000, 60000]) {
            f.state.requests.at(-1).callbacks.onerror();
            equal(f.state.timers.size, 1);
            equal([...f.state.timers.values()][0].ms, expected);
            const count = f.state.requests.length;
            f.menu('🔄'); equal(f.state.requests.length, count);
            f.fireTimer(); equal(f.state.requests.length, count);
            f.fireTimer(); equal(f.state.requests.length, count + 1);
            equal(f.state.timers.size, 0, 'No timer should run during an active request');
        }
        f.respond();
        equal(f.win.__internals.requestState().failureCount, 0);
        equal([...f.state.timers.values()][0].ms, 1000);
    });

    await test('backoff does not shorten user intervals or auto-retry zero-refresh failures', async () => {
        const slow = await fixture({ refreshInterval: 120 });
        slow.state.requests[0].callbacks.ontimeout();
        equal([...slow.state.timers.values()][0].ms, 120000);
        const manual = await fixture({ refreshInterval: 0 });
        manual.state.requests[0].callbacks.onerror();
        equal(manual.state.timers.size, 0);
        manual.menu('🔄'); equal(manual.state.requests.length, 1);
        manual.advance(2000); manual.menu('🔄'); equal(manual.state.requests.length, 2);
        manual.respond(); equal(manual.state.timers.size, 0);
    });

    await test('429 date and invalid headers schedule the correct cooldown without manual bypass', async () => {
        for (const valid of [true, false]) {
            const f = await fixture({ refreshInterval: 1 });
            const delay = valid ? 5000 : 60000;
            const header = valid ? new Date(f.state.now + delay).toUTCString() : 'invalid';
            f.respond(0, {}, 429, 'Retry-After: ' + header);
            equal([...f.state.timers.values()][0].ms, delay);
            f.advance(delay - 1); f.menu('🔄'); equal(f.state.requests.length, 1);
            f.advance(1); f.menu('🔄'); equal(f.state.requests.length, 2);
            f.respond(); equal(f.win.__internals.requestState().retryAfter, 0);
        }
    });

    await test('deferred initial requests are canceled while hidden and restored only once', async () => {
        const f = await fixture({ refreshInterval: 0 }); f.respond();
        f.sync({ categories: ['i'], refreshInterval: 0 });
        equal(f.state.timers.size, 1);
        f.visibility(true); equal(f.state.timers.size, 0);
        f.visibility(false); f.visibility(false); equal(f.state.timers.size, 1);
        f.fireTimer(); equal(f.state.requests.length, 2);
        f.respond(); equal(f.state.timers.size, 0);
    });

    await test('all settings fields are named and quote actions use native keyboard-focusable buttons', async () => {
        const f = await fixture();
        assert(f.ui('hito-copy').disabled);
        f.respond(); f.action('hito-settings');
        for (const field of f.ui('hito-settings-panel').querySelectorAll('input,select,textarea')) {
            assert(field.labels?.length || field.getAttribute('aria-label') || field.getAttribute('aria-labelledby'), 'Unnamed field: ' + field.id);
        }
        for (const id of ['hito-quote', 'hito-more', 'hito-copy', 'hito-settings', 'hito-hide']) {
            equal(f.ui(id).tagName, 'BUTTON'); equal(f.ui(id).tabIndex, 0);
        }
        equal(f.ui('hito-feedback').getAttribute('role'), 'status');
    });

    await test('dialog traps both Tab directions, Escape restores focus, and quote updates preserve buttons', async () => {
        const f = await fixture(); f.respond();
        const more = f.ui('hito-more');
        const settings = f.ui('hito-settings'); f.action('hito-settings');
        await new Promise(resolve => f.win.requestAnimationFrame(resolve));
        f.doc.dispatchEvent(new f.win.KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, cancelable: true }));
        assert(f.root().activeElement === f.ui('hito-btn-save'));
        f.doc.dispatchEvent(new f.win.KeyboardEvent('keydown', { key: 'Tab', cancelable: true }));
        assert(f.root().activeElement === f.ui('hito-sp-close'));
        f.doc.dispatchEvent(new f.win.KeyboardEvent('keydown', { key: 'Escape', cancelable: true }));
        assert(f.root().activeElement === more && f.ui('hito-actions').hidden);
        f.advance(); f.menu('🔄'); f.respond();
        assert(f.ui('hito-settings') === settings && f.root().activeElement === more);
    });

    await test('quote defaults to content only and opening actions does not add a toolbar row', async () => {
        const f = await fixture(); f.respond();
        const bar = f.ui('hito-bar'), menu = f.ui('hito-actions'), more = f.ui('hito-more');
        const height = bar.offsetHeight;
        assert(menu.hidden && f.win.getComputedStyle(menu).display === 'none');
        assert(f.ui('hito-copy').getClientRects().length === 0);
        equal(more.getAttribute('aria-expanded'), 'false');
        equal(more.getAttribute('aria-controls'), menu.id);
        assert(height < 80, 'Default quote gained an extra toolbar row');
        more.click();
        assert(!menu.hidden && f.ui('hito-copy').getClientRects().length > 0);
        equal(bar.offsetHeight, height, 'Actions must float outside the quote layout');
        equal(more.getAttribute('aria-expanded'), 'true');
        equal([f.state.requests.length, f.state.writes], [1, 0]);
        more.click();
        assert(menu.hidden); equal(f.state.keydown.size, 0);
    });

    await test('action keyboard navigation skips unavailable copy and Escape restores the more button', async () => {
        const f = await fixture();
        const key = value => f.root().activeElement.dispatchEvent(new f.win.KeyboardEvent('keydown', { key: value, bubbles: true, composed: true, cancelable: true }));
        const more = f.ui('hito-more'); more.focus(); key('ArrowDown');
        assert(f.root().activeElement === f.ui('hito-settings'), 'Unavailable copy must be skipped');
        key('ArrowDown'); assert(f.root().activeElement === f.ui('hito-hide'));
        key('ArrowDown'); assert(f.root().activeElement === f.ui('hito-settings'));
        key('End'); assert(f.root().activeElement === f.ui('hito-hide'));
        key('Home'); assert(f.root().activeElement === f.ui('hito-settings'));
        key('Escape');
        assert(f.ui('hito-actions').hidden && f.root().activeElement === more);
        equal(f.state.keydown.size, 0);
        f.respond(); key('ArrowUp'); assert(f.root().activeElement === f.ui('hito-hide'));
        key('Home'); assert(f.root().activeElement === f.ui('hito-copy'));
    });

    await test('actions dismiss on outside pointer or focus without intercepting the page', async () => {
        const f = await fixture(); f.respond();
        const outside = f.doc.createElement('button'); f.doc.body.appendChild(outside);
        for (const dismiss of [
            () => outside.dispatchEvent(new f.win.PointerEvent('pointerdown', { bubbles: true, composed: true })),
            () => outside.focus(),
        ]) {
            f.ui('hito-more').click();
            f.ui('hito-copy').dispatchEvent(new f.win.PointerEvent('pointerdown', { bubbles: true, composed: true }));
            assert(!f.ui('hito-actions').hidden, 'Shadow DOM event retargeting dismissed an inside click');
            dismiss(); assert(f.ui('hito-actions').hidden);
            equal(f.state.keydown.size, 0);
        }
        assert(f.doc.activeElement === outside, 'Closing actions stole page focus');
    });

    await test('action listeners clean up on repeated closing, lifecycle changes, and removing the bar', async () => {
        const f = await fixture(); f.respond();
        for (let i = 0; i < 12; i++) {
            f.ui('hito-more').click(); equal(f.state.keydown.size, 1);
            f.doc.dispatchEvent(new f.win.KeyboardEvent('keydown', { key: 'Escape', cancelable: true }));
            equal(f.state.keydown.size, 0);
        }
        for (const change of [() => f.visibility(true), () => f.fullscreen(true), () => f.win.dispatchEvent(new f.win.Event('pagehide'))]) {
            f.ui('hito-more').click(); change();
            assert(f.ui('hito-actions').hidden); equal(f.state.keydown.size, 0);
            f.visibility(false); f.fullscreen(false);
        }
        f.action('hito-hide'); assert(!f.ui('hito-bar')); equal(f.state.keydown.size, 0);
        f.menu('👁'); assert(f.ui('hito-actions').hidden);
        f.ui('hito-more').click(); f.sync({ enabled: false });
        assert(!f.ui('hito-bar')); equal(f.state.keydown.size, 0);
    });

    await test('quote refresh and remote appearance changes preserve an open action group and focus', async () => {
        const f = await fixture(); f.respond();
        f.ui('hito-more').click(); f.ui('hito-settings').focus();
        const settings = f.ui('hito-settings');
        f.advance(); f.menu('🔄'); f.respond(1, { hitokoto: '更新后的长句子，用于检查浮动菜单的位置与焦点。', from: '测试' });
        f.sync({ position: 'bottom', fontSize: 20 });
        assert(!f.ui('hito-actions').hidden && f.ui('hito-bar').classList.contains('hito-menu-open'));
        assert(f.root().activeElement === settings && f.ui('hito-settings') === settings);
        const menu = f.ui('hito-actions').getBoundingClientRect(), bar = f.ui('hito-bar').getBoundingClientRect();
        assert(menu.bottom <= bar.top && menu.top >= 8, 'Bottom quote must open its actions upward');
    });

    await test('attribution handles missing, duplicate, quoted, null, and HTML-looking source fields', async () => {
        const f = await fixture();
        const format = f.win.__internals.formatAttribution;
        equal(format({ from_who: '作者', from: '作品' }), '—— 作者《作品》');
        equal(format({ from_who: '作者', from: '' }), '—— 作者');
        equal(format({ from: '作品' }), '—— 《作品》');
        equal(format({ from_who: '同名', from: '同名' }), '—— 同名');
        equal(format({ from: '《作品》' }), '—— 《作品》');
        equal(format({}), '');
        f.respond(0, { hitokoto: '正文', from_who: '<img src=x>', from: '<script>bad</script>' });
        assert(!f.ui('hito-bar').querySelector('img,script'));
        assert(f.ui('hito-content').textContent.includes('<img src=x>'));
        f.advance(); f.menu('🔄'); f.respond(1, { hitokoto: '无作者', from: null, from_who: null });
        equal(f.ui('hito-content').textContent, '无作者');
    });

    await test('copy preserves source even when hidden, uses text, and makes no network or storage writes', async () => {
        const f = await fixture({ showFrom: false });
        f.respond(0, { hitokoto: '正文', from_who: '作者', from: '作品' });
        assert(!f.ui('hito-content').textContent.includes('作者'));
        f.action('hito-copy'); await tick();
        equal(f.state.clipboard, [{ text: '正文\n—— 作者《作品》', type: 'text' }]);
        assert(f.ui('hito-feedback').textContent.includes('已复制'));
        equal([f.state.requests.length, f.state.writes], [1, 0]);
        f.fireTimer();
        equal(f.ui('hito-feedback').textContent, '');
    });

    await test('clipboard fallback and denial are handled without reporting false success', async () => {
        const fallback = await fixture({}, { noClipboard: true, nativeClipboard: true }); fallback.respond();
        await fallback.win.__internals.copyQuote(); equal(fallback.state.clipboard[0].type, 'native');
        const denied = await fixture({}, { clipboardError: true }); denied.respond();
        await denied.win.__internals.copyQuote();
        assert(denied.ui('hito-feedback').textContent.includes('复制失败'));
        equal(denied.state.clipboard, []); equal(denied.state.errors, []);
        denied.fireTimer();
        equal(denied.ui('hito-feedback').textContent, '');
        const absent = await fixture({}, { noClipboard: true }); absent.respond();
        await absent.win.__internals.copyQuote(); assert(absent.ui('hito-feedback').textContent.includes('复制失败'));
    });

    await test('clipboard success requires acknowledgment and async rejection is caught', async () => {
        const silent = await fixture({ refreshInterval: 0 }, { clipboardSilent: true }); silent.respond();
        const waiting = silent.win.__internals.copyQuote();
        equal(silent.ui('hito-feedback').textContent, '正在复制…');
        silent.fireTimer(); await waiting;
        assert(silent.ui('hito-feedback').textContent.includes('复制失败'));
        const rejected = await fixture({}, { clipboardPromiseError: true }); rejected.respond();
        await rejected.win.__internals.copyQuote();
        assert(rejected.ui('hito-feedback').textContent.includes('复制失败'));
        rejected.fireTimer();
        equal(rejected.ui('hito-feedback').textContent, '');
        equal(rejected.state.errors, []);
    });

    await test('page restoration preserves initial failure and zero refresh does not schedule its retry', async () => {
        const f = await fixture({ refreshInterval: 0 }, { throwRequest: true });
        f.win.dispatchEvent(new f.win.Event('pageshow'));
        f.win.dispatchEvent(new f.win.Event('pageshow'));
        assert(f.ui('hito-content').textContent.includes('请求失败'));
        f.fireTimer();
        equal(f.ui('hito-feedback').textContent, '');
        equal(f.state.timers.size, 0);
        equal(f.win.__internals.requestState().failureCount, 1);
    });

    await test('visit-only hide stops work and survives remote updates without persisting disabled rules', async () => {
        const f = await fixture(); f.respond();
        const quote = f.ui('hito-content').textContent;
        f.action('hito-hide');
        assert(!f.ui('hito-bar')); equal(f.state.timers.size, 0); equal(f.state.writes, 0);
        f.sync({ fontSize: 22 }); assert(!f.ui('hito-bar'));
        f.menu('🔄'); equal(f.state.requests.length, 1);
        f.menu('👁'); equal(f.ui('hito-content').textContent, quote);
        equal(f.ui('hito-bar').style.getPropertyValue('--hito-fs'), '22px');
        equal([f.state.requests.length, f.state.writes, f.state.timers.size], [1, 0, 1]);
        f.action('hito-hide'); f.sync({ enabled: false }); f.menu('👁');
        assert(!f.ui('hito-bar'), 'Restoring a visit must not bypass global disable');
    });

    await test('visit-only hide aborts a pending request and ignores its late response', async () => {
        const f = await fixture(); f.action('hito-hide');
        assert(f.state.requests[0].aborted);
        f.respond(0, { hitokoto: '迟到响应' }); assert(!f.ui('hito-bar'));
        f.menu('👁'); equal(f.state.timers.size, 1);
        f.fireTimer(); f.respond(1, { hitokoto: '恢复后的句子' });
        assert(f.ui('hito-content').textContent.includes('恢复后的句子'));
    });

    await test('system and explicit themes update without requests or storage writes', async () => {
        const f = await fixture(); f.respond();
        equal(f.root().host.dataset.theme, 'light');
        f.theme(true); equal(f.root().host.dataset.theme, 'dark');
        f.sync({ theme: 'light' }); f.theme(true); equal(f.root().host.dataset.theme, 'light');
        f.sync({ theme: 'dark' }); f.theme(false); equal(f.root().host.dataset.theme, 'dark');
        equal([f.state.requests.length, f.state.writes], [1, 0]);
        equal(f.win.__internals.validateConfig({ theme: 'invalid' }).theme, 'system');
    });

    await test('material previews, cancels and saves without losing legacy frosted appearance', async () => {
        const legacy = { refreshInterval: 0, background: 'rgba(22,43,85,0.625)', blur: 12.5 };
        const f = await fixture(legacy); f.respond(); f.menu('⚙');
        const bar = f.ui('hito-bar');
        const styles = () => {
            const css = f.win.getComputedStyle(bar);
            return [css.backgroundColor, css.backdropFilter];
        };
        const initialStyles = styles();
        const select = value => {
            const field = f.ui('hito-cfg-material');
            field.value = value;
            field.dispatchEvent(new f.win.Event('change', { bubbles: true }));
        };
        equal([f.ui('hito-cfg-material').value, bar.dataset.material, f.state.writes], ['frost', 'frost', 0]);
        assert(!f.ui('hito-liquid-filter'), 'Frosted mode should not create a refraction filter');
        equal(f.win.__internals.validateConfig({ material: 'other' }).material, 'frost');
        select('liquid');
        equal([bar.dataset.material, f.state.writes], ['liquid', 0]);
        assert(!f.ui('hito-cfg-bgColor').getClientRects().length && !f.ui('hito-cfg-blur').getClientRects().length);
        f.ui('hito-btn-cancel').click();
        equal([bar.dataset.material, ...styles()], ['frost', ...initialStyles]);
        f.menu('⚙'); select('liquid'); f.ui('hito-btn-save').click();
        equal([f.state.config.material, f.state.config.background, f.state.config.blur, f.state.writes, f.state.requests.length], ['liquid', legacy.background, legacy.blur, 1, 1]);
        const reopened = await fixture(f.state.config);
        equal(reopened.ui('hito-bar').dataset.material, 'liquid');
    });

    await test('liquid glass follows the webpage through live theme and body changes and keeps white text', async () => {
        const f = await fixture({ refreshInterval: 0, material: 'liquid', theme: 'dark', background: 'rgba(255,255,255,1)' });
        f.respond();
        const bar = f.ui('hito-bar');
        const nextPaint = async () => { await tick(); await new Promise(resolve => f.win.requestAnimationFrame(resolve)); };
        const hasTone = (tone, shade) => {
            const css = f.win.getComputedStyle(bar);
            equal([bar.dataset.pageTone, Number(css.getPropertyValue('--hito-glass-center')), css.color], [tone, shade, 'rgb(255, 255, 255)']);
        };
        hasTone('light', .66);
        f.doc.body.style.backgroundColor = '#191c24';
        await nextPaint(); hasTone('dark', .35);
        f.doc.body.style.backgroundImage = 'linear-gradient(white, black)';
        await nextPaint(); hasTone('light', .66);
        const newBody = f.doc.createElement('body');
        newBody.style.backgroundColor = 'transparent';
        f.doc.documentElement.style.cssText = 'background:#181a22;color-scheme:dark';
        f.doc.body.replaceWith(newBody);
        await nextPaint(); hasTone('dark', .35);
        newBody.style.backgroundColor = '#f1efed';
        await nextPaint(); hasTone('light', .66);
        f.visibility(true); assert(!bar.hasAttribute('data-refraction'));
        newBody.style.backgroundColor = '#1a1d25';
        f.visibility(false); hasTone('dark', .35);
        equal([f.state.requests.length, f.state.writes, f.state.errors.length], [1, 0, 0]);
    });

    await test('liquid glass keeps tint and blur when background SVG filters are unavailable', async () => {
        const f = await fixture({ material: 'liquid', background: 'rgba(255,255,255,1)' }, { noRefraction: true });
        const bar = f.ui('hito-bar');
        const css = f.win.getComputedStyle(bar);
        assert(!bar.hasAttribute('data-refraction') && !f.ui('hito-liquid-filter'));
        equal([bar.dataset.material, bar.dataset.pageTone, css.backdropFilter, css.color], ['liquid', 'light', 'blur(1.5px)', 'rgb(255, 255, 255)']);
        assert(css.backgroundImage.includes('linear-gradient'));
    });

    await test('appearance preview cancels to the latest remote configuration without writing', async () => {
        const f = await fixture(); f.respond(); f.menu('⚙');
        const font = f.ui('hito-cfg-fontSize'); font.value = '21';
        font.dispatchEvent(new f.win.Event('input', { bubbles: true }));
        equal(f.ui('hito-bar').style.getPropertyValue('--hito-fs'), '21px');
        f.sync({ fontSize: 22, position: 'bottom', theme: 'dark' });
        equal(f.ui('hito-bar').style.getPropertyValue('--hito-fs'), '21px');
        equal(f.ui('hito-placement').dataset.position, 'bottom');
        equal(f.root().host.dataset.theme, 'dark');
        f.ui('hito-btn-cancel').click();
        equal(f.ui('hito-bar').style.getPropertyValue('--hito-fs'), '22px');
        equal([f.state.writes, f.state.requests.length, f.state.keydown.size], [0, 1, 0]);
    });

    await test('appearance preview saves deliberately and does not apply operational settings early', async () => {
        const f = await fixture(); f.respond(); f.menu('⚙');
        f.ui('hito-cfg-enabled').checked = false;
        f.ui('hito-category-i').checked = true;
        const theme = f.ui('hito-cfg-theme'); theme.value = 'dark';
        theme.dispatchEvent(new f.win.Event('change', { bubbles: true }));
        equal(f.root().host.dataset.theme, 'dark');
        assert(f.ui('hito-bar')); equal([f.state.writes, f.state.requests.length], [0, 1]);
        f.ui('hito-btn-save').click();
        equal([f.state.config.theme, f.state.config.enabled, f.state.config.categories], ['dark', false, ['i']]);
        assert(!f.ui('hito-bar')); equal(f.state.timers.size, 0);
    });

    await test('background alpha and RGB merge independently and preserve untouched precision', async () => {
        const alpha = await fixture(); alpha.respond(); alpha.menu('⚙');
        alpha.ui('hito-cfg-bgAlpha').value = '0.8';
        alpha.sync({ background: 'rgba(255,0,0,0.55)' });
        alpha.ui('hito-btn-save').click(); equal(alpha.state.config.background, 'rgba(255,0,0,0.8)');
        const color = await fixture(); color.respond(); color.menu('⚙');
        color.ui('hito-cfg-bgColor').value = '#00ff00';
        color.sync({ background: 'rgba(0,0,0,0.913)' });
        color.ui('hito-btn-save').click(); equal(color.state.config.background, 'rgba(0,255,0,0.913)');
        const preview = await fixture(); preview.respond(); preview.menu('⚙');
        const slider = preview.ui('hito-cfg-bgAlpha'); slider.value = '0.8';
        slider.dispatchEvent(new preview.win.Event('input', { bubbles: true }));
        preview.sync({ background: 'rgba(255,0,0,0.55)' });
        equal(preview.ui('hito-bar').style.getPropertyValue('--hito-bg'), 'rgba(255,0,0,0.8)');
        preview.ui('hito-btn-cancel').click();
        equal(preview.ui('hito-bar').style.getPropertyValue('--hito-bg'), 'rgba(255,0,0,0.55)');
    });

    await test('save rereads storage when remote notifications are unavailable', async () => {
        const f = await fixture({}, { noOptionalApis: true }); f.respond(); f.menu('⚙');
        f.ui('hito-cfg-fontSize').value = '23';
        f.state.config = { fontSize: 15, theme: 'dark', categories: ['i'] };
        f.ui('hito-btn-save').click();
        equal([f.state.config.fontSize, f.state.config.theme, f.state.config.categories], [23, 'dark', ['i']]);
    });

    await test('cancel rereads the latest persisted configuration even without remote notifications', async () => {
        const f = await fixture({}, { noOptionalApis: true }); f.respond(); f.menu('⚙');
        const font = f.ui('hito-cfg-fontSize'); font.value = '21';
        font.dispatchEvent(new f.win.Event('input', { bubbles: true }));
        f.state.config = { fontSize: 22, theme: 'dark', refreshInterval: 0 };
        f.ui('hito-btn-cancel').click();
        equal(f.ui('hito-bar').style.getPropertyValue('--hito-fs'), '22px');
        equal(f.root().host.dataset.theme, 'dark');
        equal([f.state.writes, f.state.requests.length, f.state.timers.size], [0, 1, 0]);
    });

    await test('horizontal alignment previews, rolls back on cancel, and keeps actions inside viewport', async () => {
        const f = await fixture(); f.respond(0, { hitokoto: '短句', from: '' }); f.menu('⚙');
        const align = f.ui('hito-cfg-align');
        for (const value of ['left', 'right']) {
            align.value = value;
            align.dispatchEvent(new f.win.Event('change', { bubbles: true }));
            equal(f.ui('hito-placement').dataset.align, value);
        }
        f.ui('hito-btn-cancel').click();
        equal(f.ui('hito-placement').dataset.align, 'center');
        for (const value of ['left', 'right']) {
            f.sync({ align: value, position: 'top', maxWidth: 90 });
            f.ui('hito-more').click();
            const bar = f.ui('hito-bar').getBoundingClientRect();
            const menu = f.ui('hito-actions').getBoundingClientRect();
            assert(bar.left >= 15 && bar.right <= f.win.innerWidth - 15, 'Aligned bar clipped: ' + value);
            assert(menu.left >= 8 && menu.right <= f.win.innerWidth - 8, 'Aligned menu clipped: ' + value);
            if (value === 'left') equal(Math.round(menu.left), Math.round(bar.left), 'Left-aligned short quote should align menu left edge');
            f.ui('hito-more').click();
        }
    });

    await test('asymmetric safe insets contain wide quotes and actions, and large margins recover after resizing', async () => {
        const f = await fixture({ refreshInterval: 0, maxWidth: 100, animation: false });
        f.frame.style.cssText = 'width:844px;height:390px;border:0';
        const placement = f.ui('hito-placement');
        placement.style.setProperty('--hito-safe-insets', '23px 59px 21px 0px');
        f.respond(0, { hitokoto: '长风破浪会有时，直挂云帆济沧海。'.repeat(8) });
        const safeRect = () => placement.getBoundingClientRect();
        const barRect = () => f.ui('hito-bar').getBoundingClientRect();
        const near = (actual, expected) => Math.abs(actual - expected) < 1;
        const contains = (safe, rect, inset = 0) => rect.left >= safe.left + inset - .5 && rect.right <= safe.right - inset + .5 &&
            rect.top >= safe.top + inset - .5 && rect.bottom <= safe.bottom - inset + .5;
        const safe = safeRect();
        equal([safe.left, safe.top, safe.right, safe.bottom], [0, 23, 785, 369]);
        assert(near(barRect().width, safe.width - 32), 'Wide quote should use the available safe width');
        assert(near(barRect().left + barRect().width / 2, safe.left + safe.width / 2), 'Quote must center in the safe area');

        for (const position of ['top', 'bottom']) {
            f.frame.style.height = '390px';
            f.sync({ ...f.state.config, position, marginX: 500 });
            const gap = (s, r) => position === 'top' ? r.top - s.top : s.bottom - r.bottom;
            const bar = barRect();
            assert(contains(safe, bar) && near(gap(safe, bar), safe.height - bar.height), '500px margin clipped the ' + position + ' quote');
            f.ui('hito-more').click();
            const menu = f.ui('hito-actions');
            const actions = menu.getBoundingClientRect();
            assert(!menu.hidden && contains(safe, actions, 8), 'Menu crossed the safe edge');
            assert(position === 'top' ? actions.bottom <= bar.top : actions.top >= bar.bottom, 'Menu did not open on the available side');
            f.ui('hito-more').click();
            f.frame.style.height = '700px';
            assert(near(gap(safeRect(), barRect()), 500), 'Saved margin should return when it fits');
            equal([f.state.config.marginX, f.state.writes], [500, 0]);
        }

        f.frame.style.height = '390px';
        f.sync({ ...f.state.config, maxWidth: 20, fontSize: 48 });
        const quote = f.ui('hito-quote');
        assert(contains(safe, barRect()) && quote.scrollHeight > quote.clientHeight, 'Tall text should scroll inside the safe area');
    });

    await test('light bar backgrounds switch to dark text and revert on dark or transparent backgrounds', async () => {
        const f = await fixture(); f.respond();
        equal(f.ui('hito-bar').style.getPropertyValue('--hito-fg'), '#fff');
        f.sync({ background: 'rgba(255,255,255,0.85)' });
        equal(f.ui('hito-bar').style.getPropertyValue('--hito-fg'), '#1f2329');
        f.sync({ background: 'rgba(255,255,255,0.35)', theme: 'dark' });
        equal(f.ui('hito-bar').style.getPropertyValue('--hito-fg'), '#fff');
        f.sync({ background: 'rgba(255,255,255,0.35)', theme: 'light' });
        equal(f.ui('hito-bar').style.getPropertyValue('--hito-fg'), '#1f2329');
        f.sync({ background: 'rgba(255,255,255,0.1)' });
        equal(f.ui('hito-bar').style.getPropertyValue('--hito-fg'), '#fff');
    });

    const result = { passed: tests.filter(test => test.ok).length, tests };
    document.getElementById('results').textContent = JSON.stringify(result, null, 2);
    window.__testResults = result;
    window.__showPreview = async mobile => {
        for (const frame of frames.splice(0)) frame.remove();
        document.body.style.margin = '0';
        document.body.querySelector('h1').style.display = 'none';
        document.getElementById('results').style.display = 'none';
        const f = await fixture({ categories: ['a', 'i'], siteMode: 'whitelist', siteList: 'example.com\n*.example.com\n127.0.0.1' });
        f.frame.style.cssText = `width:${mobile ? 390 : 1200}px;height:${mobile ? 844 : 1000}px;border:0;display:block`;
        f.doc.getElementById('hito-bar').remove();
        f.doc.getElementById('hito-settings-overlay').remove();
        f.doc.getElementById('page-text').textContent = '网页内容 / Hitokoto 设置预览';
        f.respond(0, { hitokoto: '长风破浪会有时，直挂云帆济沧海。', from_who: '李白', from: '行路难' });
        f.menu('⚙');
        await tick();
        window.__preview = f;
        const panel = f.ui('hito-settings-panel');
        return { panelWidth: panel.offsetWidth, viewportWidth: f.win.innerWidth };
    };
})().catch(error => {
    window.__testResults = { passed: 0, tests: [{ name: 'Test harness startup', ok: false, error: error.stack || String(error) }] };
});
