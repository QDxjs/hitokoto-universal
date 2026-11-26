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
            config: structuredClone(config), requests: [], intervals: new Map(),
            menu: new Map(), keydown: new Set(), hidden: !!options.hidden,
            fullscreen: null, writes: 0, listener: null, errors: [], observerCount: 0,
        };
        let nextId = 0;
        win.GM_getValue = () => structuredClone(state.config);
        win.GM_setValue = (name, value) => { state.config = structuredClone(value); state.writes++; };
        win.GM_registerMenuCommand = (label, callback) => { const id = nextId++; state.menu.set(id, { label, callback }); return id; };
        if (!options.noOptionalApis) {
            win.GM_unregisterMenuCommand = id => state.menu.delete(id);
            win.GM_addValueChangeListener = (name, callback) => { state.listener = callback; };
        }
        win.GM_xmlhttpRequest = callbacks => {
            if (options.throwRequest) throw new Error('Mock transport failed');
            const request = { callbacks, aborted: false };
            state.requests.push(request);
            return { abort() { request.aborted = true; callbacks.onabort?.(); } };
        };
        win.setInterval = (callback, ms) => { const id = ++nextId; state.intervals.set(id, { callback, ms }); return id; };
        win.clearInterval = id => state.intervals.delete(id);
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
        const instrumented = source.replace(/\}\)\(\);\s*$/, 'window.__internals = { validateConfig, isSiteAllowed, patternToRegex };})();');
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
            menu: prefix => menu(prefix).callback(),
            label: prefix => menu(prefix).label,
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
        equal(f.state.intervals.size, 0);
        const validate = f.win.__internals.validateConfig;
        const valid = validate({ refreshInterval: 0, opacity: 0, blur: 0, marginX: 0 });
        equal([valid.refreshInterval, valid.opacity, valid.blur, valid.marginX], [0, 0, 0, 0]);
        const invalid = validate({ refreshInterval: Infinity, fontSize: NaN, opacity: -1, maxWidth: 999, zindex: Infinity, category: 'unknown', background: 'rgba(999,0,0,1);color:red' });
        equal([invalid.refreshInterval, invalid.fontSize, invalid.opacity, invalid.maxWidth, invalid.zindex, invalid.category, invalid.background], [30, 15, 0, 100, 99999, '', 'rgba(0,0,0,0.55)']);
        equal(validate({ refreshInterval: 0.1 }).refreshInterval, 1);
        equal(validate({ refreshInterval: 9999 }).refreshInterval, 3600);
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
            equal(f.state.menu.size, 4, 'No duplicate menus');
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
            () => f.ui('hito-settings-overlay').dispatchEvent(new f.win.MouseEvent('mousedown', { bubbles: true, composed: true })),
            () => f.ui('hito-btn-save').click(),
            () => f.ui('hito-btn-reset').click(),
            () => f.doc.dispatchEvent(new f.win.KeyboardEvent('keydown', { key: 'Escape' })),
            () => f.menu('⚙'),
        ];
        for (let i = 0; i < 18; i++) {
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
        equal(f.state.requests.length, 0); equal(f.state.intervals.size, 0);
        f.visibility(false); equal(f.state.requests.length, 1);
        f.visibility(true); assert(f.state.requests[0].aborted);
        f.respond(0, { hitokoto: 'stale hidden response' });
        assert(!f.ui('hito-bar').textContent.includes('stale'));
        f.visibility(false); equal(f.state.requests.length, 2);
        f.respond();
        f.visibility(true); f.visibility(false);
        equal(f.state.requests.length, 2); equal(f.state.intervals.size, 0);
    });

    await test('visibility/fullscreen pause timer; foreground resume creates exactly one timer', async () => {
        const f = await fixture({ refreshInterval: 30 }); f.respond();
        equal(f.state.intervals.size, 1);
        f.visibility(true); equal(f.state.intervals.size, 0);
        f.visibility(false); f.visibility(false); equal(f.state.intervals.size, 1);
        f.fullscreen(true); equal(f.state.intervals.size, 0);
        equal(f.ui('hito-bar').style.display, 'none');
        f.menu('🔄'); equal(f.state.requests.length, 1);
        f.fullscreen(false); equal(f.state.intervals.size, 1);
        equal(f.ui('hito-bar').style.display, 'flex');
        f.win.dispatchEvent(new f.win.Event('pagehide')); equal(f.state.intervals.size, 0);
        f.win.dispatchEvent(new f.win.Event('pageshow')); equal(f.state.intervals.size, 1);
    });

    await test('cross-tab updates apply without writeback or unnecessary network calls', async () => {
        const f = await fixture(); f.respond();
        f.sync({ enabled: false }, false);
        assert(f.ui('hito-bar'), 'Local notification should be ignored');
        f.sync({ fontSize: 22, position: 'bottom', refreshInterval: 0 });
        equal(f.ui('hito-bar').style.getPropertyValue('--hito-fs'), '22px');
        assert(f.ui('hito-bar').classList.contains('hito-bottom'));
        equal(f.state.intervals.size, 0); equal(f.state.requests.length, 1); equal(f.state.writes, 0);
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
        assert(f.state.requests[1].callbacks.url.includes('c=i'));
        f.respond(0, { hitokoto: 'wrong category' });
        assert(!f.ui('hito-bar').textContent.includes('wrong category'));
        f.respond(1, { hitokoto: '正确分类' });
        assert(f.ui('hito-bar').textContent.includes('正确分类'));
        f.menu('🔄'); f.menu('🔌');
        assert(f.state.requests[2].aborted);
        f.respond(2, { hitokoto: 'late disabled' });
        assert(!f.ui('hito-bar'));
    });

    await test('concurrent refreshes deduplicate; HTTP and malformed payload failures permit retry', async () => {
        const f = await fixture();
        f.menu('🔄'); f.menu('🔄'); equal(f.state.requests.length, 1);
        f.respond(0, { error: 'bad' }, 500);
        assert(f.ui('hito-bar').textContent.includes('HTTP 500'));
        f.menu('🔄'); f.respond(1, 'not JSON');
        assert(f.ui('hito-bar').textContent.includes('解析失败'));
        f.menu('🔄'); f.respond(2, { hitokoto: '' });
        assert(f.ui('hito-bar').textContent.includes('解析失败'));
        f.menu('🔄'); f.respond();
        assert(f.ui('hito-bar').textContent.includes('山高水长'));
        f.menu('🔄'); f.state.requests[4].callbacks.ontimeout();
        assert(f.ui('hito-bar').textContent.includes('山高水长'), 'Failure should retain last quote');
        assert(!f.ui('hito-bar').hasAttribute('aria-busy'));
    });

    await test('429 Retry-After suppresses manual and timer requests until cooldown expires', async () => {
        const f = await fixture();
        let now = 1000000;
        f.win.Date.now = () => now;
        f.respond(0, {}, 429, 'Retry-After: 120\r\n');
        f.menu('🔄'); for (const timer of f.state.intervals.values()) timer.callback();
        equal(f.state.requests.length, 1);
        f.menu('🔌'); f.menu('🔌');
        assert(f.ui('hito-bar').textContent.includes('秒后重试'), 'Re-enabling during cooldown should explain the delay');
        equal(f.state.requests.length, 1);
        now += 120001; f.menu('🔄'); equal(f.state.requests.length, 2);
        f.respond();
        assert(f.ui('hito-bar').textContent.includes('山高水长'));
    });

    await test('HTML from API is escaped; loading preserves previous content', async () => {
        const f = await fixture();
        f.respond(0, { hitokoto: '<img src=x onerror=alert(1)>', from: '<script>bad</script>' });
        assert(!f.ui('hito-bar').querySelector('img,script'));
        assert(f.ui('hito-bar').textContent.includes('<img'));
        const html = f.ui('hito-bar').innerHTML;
        f.menu('🔄'); equal(f.ui('hito-bar').innerHTML, html);
        equal(f.ui('hito-bar').getAttribute('aria-busy'), 'true');
    });

    await test('optional GM APIs may be missing; no duplicate fallback menu or startup failure', async () => {
        const f = await fixture({}, { noOptionalApis: true }); f.respond();
        assert(f.label('🌐').includes('切换'));
        f.menu('🌐'); f.menu('🌐'); equal(f.state.menu.size, 4);
        equal(f.state.errors, []);
    });

    await test('synchronous request errors release request lock and allow retry', async () => {
        const f = await fixture({}, { throwRequest: true });
        assert(f.ui('hito-bar').textContent.includes('请求失败'));
        f.menu('🔄');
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

    const result = { passed: tests.filter(test => test.ok).length, tests };
    document.getElementById('results').textContent = JSON.stringify(result, null, 2);
    window.__testResults = result;
    window.__showPreview = async mobile => {
        for (const frame of frames.splice(0)) frame.remove();
        document.body.style.margin = '0';
        document.body.querySelector('h1').style.display = 'none';
        document.getElementById('results').style.display = 'none';
        const f = await fixture({ siteMode: 'whitelist', siteList: 'example.com\n*.example.com' });
        f.frame.style.cssText = `width:${mobile ? 390 : 1200}px;height:${mobile ? 844 : 1000}px;border:0;display:block`;
        f.doc.getElementById('hito-bar').remove();
        f.doc.getElementById('hito-settings-overlay').remove();
        f.doc.getElementById('page-text').textContent = '网页内容 / Hitokoto 设置预览';
        f.menu('⚙');
        await tick();
        window.__preview = f;
        const panel = f.ui('hito-settings-panel');
        return { panelWidth: panel.offsetWidth, viewportWidth: f.win.innerWidth };
    };
})().catch(error => {
    window.__testResults = { passed: 0, tests: [{ name: 'Test harness startup', ok: false, error: error.stack || String(error) }] };
});
