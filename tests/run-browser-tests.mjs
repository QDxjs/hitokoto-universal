import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile, writeFile, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { resolve, dirname, join, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createCdpClient } from './cdp-client.mjs';

// Only local fixture pages and mocked GM requests are used. No API traffic.
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const output = join(root, '.test-output');
const candidates = [
  process.env.BROWSER_PATH,
  join(process.env['ProgramFiles(x86)'] || '', 'Microsoft/Edge/Application/msedge.exe'),
  join(process.env.ProgramFiles || '', 'Google/Chrome/Application/chrome.exe'),
  '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].filter(Boolean);
const executable = candidates.find(path => existsSync(path));
if (!executable) throw new Error('Chrome/Edge not found. Set BROWSER_PATH to a Chromium browser executable.');
await mkdir(output, { recursive: true });
const profile = await mkdtemp(join(output, 'browser-'));
const routes = new Map([
  ['/', 'tests/index.html'], ['/tests/browser-tests.js', 'tests/browser-tests.js'],
  ['/hitokoto.user.js', 'hitokoto-universal.user.js'],
  ['/fixture.html', 'tests/fixture.html'],
]);
const server = createServer(async (req, res) => {
  const name = routes.get(new URL(req.url, 'http://localhost').pathname);
  if (!name) { res.writeHead(404); res.end(); return; }
  try {
    const content = await readFile(join(root, name));
    res.setHeader('Content-Type', extname(name) === '.html' ? 'text/html; charset=utf-8' : 'text/javascript; charset=utf-8');
    res.end(content);
  } catch (error) { res.writeHead(500); res.end(error.message); }
});
let stderr = '';
let spawnError;
const delay = ms => new Promise(done => setTimeout(done, ms));
let browser;
let socket;
let client;
let browserClosed = false;

try {
  await new Promise((done, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', done);
  });
  const address = `http://127.0.0.1:${server.address().port}/`;
  browser = spawn(executable, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--disable-background-networking', '--disable-extensions', '--hide-scrollbars',
    '--no-proxy-server', '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank',
  ], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
  browser.on('error', error => { spawnError = error; });
  browser.stderr?.on('data', chunk => { stderr = (stderr + chunk).slice(-5000); });
  browser.on('exit', () => { browserClosed = true; });
  let debugPort;
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    if (spawnError) throw spawnError;
    if (browserClosed) throw new Error(`Browser exited before connecting. ${stderr}`);
    try { debugPort = Number((await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).split('\n')[0]); break; }
    catch { await delay(100); }
  }
  if (!debugPort) throw new Error(`Browser debug connection timed out. ${stderr}`);
  const target = await (await fetch(`http://127.0.0.1:${debugPort}/json/new?${encodeURIComponent(address)}`, {
    method: 'PUT', signal: AbortSignal.timeout(10000),
  })).json();
  socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((done, reject) => {
    const timer = setTimeout(() => finish(new Error('Browser debug WebSocket open timed out.')), 10000);
    const opened = () => finish();
    const failed = () => finish(new Error('Browser debug WebSocket could not open.'));
    function finish(error) {
      clearTimeout(timer);
      socket.removeEventListener('open', opened);
      socket.removeEventListener('error', failed);
      socket.removeEventListener('close', failed);
      error ? reject(error) : done();
    }
    socket.addEventListener('open', opened, { once: true });
    socket.addEventListener('error', failed, { once: true });
    socket.addEventListener('close', failed, { once: true });
  });
  client = createCdpClient(socket);
  const send = client.send;
  async function evaluate(expression) {
    const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result.value;
  }
  let result;
  const testDeadline = Date.now() + 60000;
  while (Date.now() < testDeadline) {
    result = await evaluate('window.__testResults || null');
    if (result) break;
    await delay(100);
  }
  if (!result) throw new Error('Browser tests timed out.');
  async function browserCheck(name, check) {
    try { await check(); result.tests.push({ name, ok: true }); result.passed++; }
    catch (error) { result.tests.push({ name, ok: false, error: error.stack || String(error) }); }
  }
  async function capture(name, quoteOnly = false) {
    const clip = quoteOnly ? await evaluate(`(() => {
      const f = window.__preview, frame = f.frame.getBoundingClientRect(), bar = f.ui('hito-bar').getBoundingClientRect(), menu = f.ui('hito-actions');
      const bounds = menu.hidden ? bar : menu.getBoundingClientRect();
      const x = Math.max(0, frame.left + Math.min(bar.left, bounds.left) - 16);
      const y = Math.max(0, frame.top + Math.min(bar.top, bounds.top) - 16);
      return { x, y, width: Math.min(innerWidth - x, frame.left + Math.max(bar.right, bounds.right) + 16 - x),
        height: Math.min(innerHeight - y, frame.top + Math.max(bar.bottom, bounds.bottom) + 16 - y), scale: 1 };
    })()`) : null;
    const image = await send('Page.captureScreenshot', { format: 'png', ...(clip ? { clip } : {}) });
    await writeFile(join(output, name + '.png'), Buffer.from(image.data, 'base64'));
  }
  async function keypress(key, code, virtual, text) {
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: virtual, ...(text ? { text } : {}) });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: virtual });
  }
  async function pointFor(id) {
    return evaluate(`(() => {
      const f = window.__preview, element = f.ui(${JSON.stringify(id)}), rect = element.getBoundingClientRect();
      if (!rect.width || !rect.height || element.disabled) throw new Error('Control is hidden or disabled');
      const frame = f.frame.getBoundingClientRect();
      return { x: frame.left + rect.left + rect.width / 2, y: frame.top + rect.top + rect.height / 2 };
    })()`);
  }
  async function mouseClick(id) {
    const point = await pointFor(id);
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point });
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', ...point, button: 'left', clickCount: 1 });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...point, button: 'left', clickCount: 1 });
  }
  async function touch(id) {
    const point = await pointFor(id);
    await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ ...point, radiusX: 8, radiusY: 8, force: 1 }] });
    await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await delay(100);
  }
  // Keep two actual browser renders for desktop/mobile visual review.
  await send('Emulation.setDeviceMetricsOverride', { width: 1200, height: 1000, deviceScaleFactor: 1, mobile: false });
  await evaluate('window.__showPreview(false)');
  await delay(300);
  await capture('desktop-settings');
  await evaluate('window.__preview.ui("hito-settings-panel").scrollTop = 99999');
  await capture('desktop-settings-bottom');
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  const mobile = await evaluate('window.__showPreview(true)');
  if (mobile.panelWidth > mobile.viewportWidth) throw new Error('Mobile settings panel exceeds viewport width.');
  await delay(300);
  await capture('mobile-settings');
  await evaluate('window.__preview.ui("hito-settings-panel").scrollTop = 99999');
  await capture('mobile-settings-bottom');
  await evaluate('window.__preview.theme(true); window.__preview.ui("hito-settings-panel").scrollTop = 0');
  await capture('mobile-settings-dark');
  await send('Emulation.setDeviceMetricsOverride', { width: 320, height: 568, deviceScaleFactor: 1, mobile: true });
  await evaluate('window.__preview.frame.style.width = "320px"; window.__preview.frame.style.height = "568px"');
  await browserCheck('320px viewport keeps settings and footer controls reachable', async () => {
    const valid = await evaluate(`(() => {
      const f = window.__preview, panel = f.ui('hito-settings-panel');
      panel.scrollTop = panel.scrollHeight;
      const save = f.ui('hito-btn-save').getBoundingClientRect();
      return panel.scrollWidth <= panel.clientWidth && save.left >= 0 && save.right <= f.win.innerWidth && save.bottom <= f.win.innerHeight;
    })()`);
    if (!valid) throw new Error('Settings content or save control overflows the 320px viewport.');
  });
  await capture('mobile-settings-320-dark-bottom');
  await send('Emulation.setDeviceMetricsOverride', { width: 1200, height: 1000, deviceScaleFactor: 1, mobile: false });
  await evaluate('window.__showPreview(false)');
  await evaluate('window.__preview.theme(true)'); await delay(250);
  await capture('desktop-settings-dark');
  await evaluate('window.__preview.ui("hito-btn-cancel").click()');
  await evaluate('window.__preview.sync({ ...window.__preview.state.config, position: "top", align: "left", background: "rgba(255,255,255,0.85)" })');
  await delay(200);
  await capture('desktop-bar-left-light');
  await evaluate('window.__preview.sync({ ...window.__preview.state.config, position: "top", align: "right", background: "rgba(0,0,0,0.55)" })');
  await delay(200);
  await capture('desktop-bar-right-dark');
  await evaluate('window.__preview.sync({ ...window.__preview.state.config, position: "top", align: "center", background: "rgba(0,0,0,0.55)" })');
  await delay(200);
  await send('Page.bringToFront');
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 20, y: 250 });
  await browserCheck('desktop actions stay hidden until hovering or focusing the quote', async () => {
    await delay(200);
    const quiet = await evaluate(`(() => {
      const f = window.__preview;
      return f.ui('hito-actions').hidden && f.win.getComputedStyle(f.ui('hito-more')).opacity === '0' && !f.ui('hito-copy').getClientRects().length;
    })()`);
    if (!quiet) throw new Error('Closed desktop quote still shows action controls.');
    await capture('desktop-bar-compact', true);
    const point = await pointFor('hito-quote');
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point }); await delay(180);
    if (!await evaluate('Number(window.__preview.win.getComputedStyle(window.__preview.ui("hito-more")).opacity) > 0')) throw new Error('Hover did not expose the more button.');
  });
  await capture('desktop-bar-hover');
  await browserCheck('native mouse opens actions and copies without refreshing the quote', async () => {
    const before = await evaluate('window.__preview.state.requests.length');
    await mouseClick('hito-more');
    if (!await evaluate('!window.__preview.ui("hito-actions").hidden')) throw new Error('Mouse did not open actions.');
    await capture('desktop-bar-menu');
    await capture('desktop-bar-actions', true);
    await mouseClick('hito-copy');
    const valid = await evaluate(`(() => {
      const f = window.__preview;
      return f.ui('hito-actions').hidden && f.state.clipboard.length === 1 && f.root().activeElement === f.ui('hito-more') && f.state.requests.length === ${before};
    })()`);
    if (!valid) throw new Error('Mouse copy failed or unexpectedly refreshed the quote.');
    await evaluate('window.__preview.advance(); window.__preview.menu("🔄"); window.__preview.respond()');
  });
  await browserCheck('native keyboard reaches the disclosure and every action, then dismisses with Escape', async () => {
    await evaluate('window.__preview.ui("hito-quote").focus()');
    await keypress('Tab', 'Tab', 9);
    if (!await evaluate('window.__preview.root().activeElement === window.__preview.ui("hito-more")')) throw new Error('Tab missed the more button.');
    await keypress('Enter', 'Enter', 13, '\r');
    if (!await evaluate('window.__preview.root().activeElement === window.__preview.ui("hito-copy")')) throw new Error('Keyboard activation did not focus the first action.');
    for (const id of ['hito-settings', 'hito-hide']) {
      await keypress('Tab', 'Tab', 9);
      if (!await evaluate(`window.__preview.root().activeElement === window.__preview.ui(${JSON.stringify(id)})`)) throw new Error('Tab missed action ' + id);
    }
    await keypress('Escape', 'Escape', 27);
    if (!await evaluate('window.__preview.ui("hito-actions").hidden && window.__preview.root().activeElement === window.__preview.ui("hito-more")')) throw new Error('Escape did not restore focus.');
    await keypress(' ', 'Space', 32, ' ');
    await keypress('Tab', 'Tab', 9); await keypress('Enter', 'Enter', 13, '\r');
    if (!await evaluate('!!window.__preview.ui("hito-settings-panel") && window.__preview.ui("hito-actions").hidden')) throw new Error('Keyboard could not open settings.');
    await keypress('Escape', 'Escape', 27);
    if (!await evaluate('window.__preview.root().activeElement === window.__preview.ui("hito-more")')) throw new Error('Settings did not return focus to a visible control.');
    await keypress('Enter', 'Enter', 13, '\r');
    await keypress('Tab', 'Tab', 9); await keypress('Tab', 'Tab', 9); await keypress('Tab', 'Tab', 9);
    if (!await evaluate('window.__preview.ui("hito-actions").hidden')) throw new Error('Tabbing out left actions open.');
  });
  await browserCheck('native Enter and Space activate the quote button without clicking toolbar actions', async () => {
    await send('Page.bringToFront');
    for (const [key, code, virtual] of [['Enter', 'Enter', 13], [' ', 'Space', 32]]) {
      const before = await evaluate('window.__preview.state.requests.length');
      await evaluate('window.__preview.advance(); window.__preview.ui("hito-quote").focus()');
      await send('Input.dispatchKeyEvent', {
        type: 'keyDown', key, code, windowsVirtualKeyCode: virtual,
        text: key === 'Enter' ? '\r' : ' ',
      });
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: virtual });
      const after = await evaluate('window.__preview.state.requests.length');
      if (after !== before + 1) {
        const focus = await evaluate('({ parent: document.activeElement?.tagName, inner: window.__preview.root().activeElement?.id, focused: window.__preview.doc.hasFocus() })');
        throw new Error(`Native ${code} did not activate the quote exactly once: ${JSON.stringify({ before, after, focus })}`);
      }
      await evaluate('window.__preview.respond()');
    }
  });
  await capture('desktop-bar-dark');
  await send('Emulation.setDeviceMetricsOverride', { width: 320, height: 568, deviceScaleFactor: 1, mobile: true });
  await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
  await evaluate('window.__showPreview(true)');
  await evaluate('window.__preview.frame.style.width = "320px"; window.__preview.frame.style.height = "568px"; window.__preview.ui("hito-btn-cancel").click()');
  await delay(300);
  await capture('mobile-bar-320');
  await browserCheck('320px touch uses the available quote width and keeps reachable actions within both viewport edges', async () => {
    const coarse = await evaluate(`(() => {
      const f = window.__preview, more = f.ui('hito-more');
      const bar = f.ui('hito-bar').getBoundingClientRect();
      return f.win.matchMedia('(pointer: coarse)').matches && Number(f.win.getComputedStyle(more).opacity) > 0 && more.offsetWidth >= 44 && more.offsetHeight >= 44 &&
        bar.width >= f.win.innerWidth * .85 && bar.width <= f.win.innerWidth * .9 + 1 && bar.height < 120;
    })()`);
    if (!coarse) throw new Error('Mobile quote is unnecessarily narrow, or the touch control is hidden or smaller than 44px.');
    for (const position of ['top', 'bottom']) {
      await evaluate(`window.__preview.sync({ ...window.__preview.state.config, position: ${JSON.stringify(position)}, marginX: 0, maxWidth: 100, theme: 'dark' })`);
      await delay(450);
      await touch('hito-more');
      const fits = await evaluate(`(() => {
        const f = window.__preview, menu = f.ui('hito-actions'), r = menu.getBoundingClientRect(), bar = f.ui('hito-bar').getBoundingClientRect();
        return !menu.hidden && r.left >= 7 && r.right <= f.win.innerWidth - 7 && r.top >= 7 && r.bottom <= f.win.innerHeight - 7 &&
          (${JSON.stringify(position)} === 'top' ? r.top >= bar.bottom : r.bottom <= bar.top);
      })()`);
      if (!fits) throw new Error('Touch actions clip at the ' + position + ' viewport edge.');
      await capture('mobile-bar-320-menu-' + position);
      await touch('hito-more');
    }
    await touch('hito-more'); await touch('hito-hide');
    if (!await evaluate('!window.__preview.ui("hito-bar") && window.__preview.state.writes === 0 && window.__preview.state.requests.length === 1')) throw new Error('Touch could not hide the quote independently.');
    await evaluate('window.__preview.menu("👁")');
  });
  await browserCheck('reduced-motion preference disables quote animation', async () => {
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    const animation = await evaluate('window.__preview.win.getComputedStyle(window.__preview.ui("hito-bar")).animationName');
    if (animation !== 'none') throw new Error('Quote animation ignored reduced motion.');
  });
  await browserCheck('print media hides both quote and settings', async () => {
    await evaluate('window.__preview.action("hito-settings")');
    await send('Emulation.setEmulatedMedia', { media: 'print', features: [] });
    const hidden = await evaluate(`['hito-bar', 'hito-settings-overlay'].every(id => window.__preview.win.getComputedStyle(window.__preview.ui(id)).display === 'none')`);
    if (!hidden) throw new Error('Userscript UI remains visible when printing.');
  });
  await send('Emulation.setEmulatedMedia', { media: '', features: [] });
  await browserCheck('liquid glass refracts the live backdrop near the edge and keeps the action menu reachable', async () => {
    await send('Emulation.setDeviceMetricsOverride', { width: 720, height: 224, deviceScaleFactor: 1, mobile: false });
    await send('Emulation.setTouchEmulationEnabled', { enabled: false });
    await evaluate('window.__showPreview(false)');
    const clip = await evaluate(`(() => {
      const f = window.__preview;
      f.frame.style.cssText = 'width:720px;height:224px;border:0;display:block';
      f.ui('hito-btn-cancel').click();
      f.doc.body.style.backgroundColor = '#182739';
      f.doc.getElementById('page-text').remove();
      const art = f.doc.createElement('section');
      art.id = 'glass-fixture-art';
      art.style.cssText = 'position:fixed;inset:0;pointer-events:none;background:' +
        'repeating-linear-gradient(0deg,transparent 0 8px,rgba(200,238,255,.50) 8px 10px),' +
        'repeating-linear-gradient(124deg,transparent 0 44px,rgba(206,238,255,.21) 44px 46px),' +
        'linear-gradient(116deg,#0d1d34,#166477 44%,#3e5288 73%,#162c51)';
      f.doc.body.appendChild(art);
      f.sync({ ...f.state.config, material: 'liquid', marginX: 52, animation: false });
      const r = f.ui('hito-bar').getBoundingClientRect(), frame = f.frame.getBoundingClientRect();
      return { x: Math.round(frame.left+r.left), y: Math.round(frame.top+r.top), width: Math.floor(r.width), height: Math.floor(r.height), scale: 1 };
    })()`);
    const painted = () => evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
    await delay(150);
    await painted();
    await capture('desktop-liquid-dark');
    const screenshot = async () => (await send('Page.captureScreenshot', { format: 'png', clip })).data;
    const refracted = await screenshot();
    const normalScale = await evaluate(`(() => {
      const effect = window.__preview.ui('hito-liquid-filter').querySelector('feDisplacementMap');
      const scale = effect.getAttribute('scale');
      effect.setAttribute('scale', '0');
      return scale;
    })()`);
    await painted();
    const flat = await screenshot();
    const change = await evaluate(`(async () => {
      async function rgba(data) {
        const image = new Image();
        image.src = 'data:image/png;base64,' + data;
        await image.decode();
        const canvas = document.createElement('canvas');
        canvas.width = image.width; canvas.height = image.height;
        const context = canvas.getContext('2d');
        context.drawImage(image, 0, 0);
        return context.getImageData(0, 0, image.width, image.height);
      }
      const [a,b] = await Promise.all([rgba(${JSON.stringify(refracted)}),rgba(${JSON.stringify(flat)})]);
      function mean(yStart,yEnd) {
        let total = 0, count = 0;
        for (let y = yStart; y < yEnd; y++) for (let x = 28; x < a.width - 28; x++) {
          const i = 4 * (y*a.width+x);
          for (let c = 0; c < 3; c++) { total += Math.abs(a.data[i+c] - b.data[i+c]); count++; }
        }
        return total / count;
      }
      return { edge: mean(2, 10), center: mean(23, a.height - 23) };
    })()`);
    if (!(change.edge > 1 && change.edge > change.center * 2)) throw new Error(`Expected local refraction, got ${JSON.stringify(change)}`);
    await evaluate(`(() => {
      const f = window.__preview;
      f.ui('hito-liquid-filter').querySelector('feDisplacementMap').setAttribute('scale',${JSON.stringify(normalScale)});
      f.doc.body.style.backgroundColor = '#f4efe9';
      f.doc.getElementById('glass-fixture-art').style.background =
        'repeating-linear-gradient(0deg,transparent 0 8px,rgba(255,255,255,.55) 8px 10px),' +
        'repeating-linear-gradient(124deg,transparent 0 44px,rgba(255,255,255,.24) 44px 46px),' +
        'linear-gradient(116deg,#e5d9f0,#eab8a6 44%,#c8d9ee 73%,#eed8c3)';
    })()`);
    await painted();
    if (!await evaluate(`window.__preview.ui('hito-bar').dataset.pageTone === 'light'`)) throw new Error('The live backdrop did not switch to light mode.');
    await capture('desktop-liquid-light');
    await mouseClick('hito-more');
    if (!await evaluate(`!window.__preview.ui('hito-actions').hidden`)) throw new Error('Could not open the liquid bar menu.');
    await mouseClick('hito-settings');
    if (!await evaluate(`!!window.__preview.ui('hito-cfg-material')`)) throw new Error('The filter clipped the actions outside the quote bar.');
    await send('Emulation.setDeviceMetricsOverride', { width: 320, height: 568, deviceScaleFactor: 1, mobile: true });
    await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
    await evaluate(`(() => {
      const f = window.__preview;
      f.frame.style.width = '320px'; f.frame.style.height = '568px';
      f.ui('hito-btn-cancel').click();
    })()`);
    await painted();
    const fits = await evaluate(`(() => {
      const f = window.__preview, bar = f.ui('hito-bar'), r = bar.getBoundingClientRect();
      return bar.dataset.material === 'liquid' && r.left >= 15 && r.right <= f.win.innerWidth - 15 &&
        f.ui('hito-more').offsetWidth >= 44 && f.ui('hito-quote').scrollWidth <= f.ui('hito-quote').clientWidth;
    })()`);
    if (!fits) throw new Error('Liquid appearance clips the quote or touch affordance at 320px.');
    await capture('mobile-liquid-320', true);
  });
  await writeFile(join(output, 'results.json'), JSON.stringify(result, null, 2) + '\n');
  console.log(`${result.passed}/${result.tests.length} browser tests passed`);
  for (const test of result.tests) console.log(`${test.ok ? 'PASS' : 'FAIL'} ${test.name}${test.error ? `\n  ${test.error}` : ''}`);
  console.log(`Visual checks: ${join(output, 'desktop-settings.png')}, ${join(output, 'mobile-settings.png')}`);
  if (result.passed !== result.tests.length) process.exitCode = 1;
  // Closing the connection can race the Browser.close response after successful checks.
  try { await send('Browser.close'); } catch (error) { if (socket.readyState === 1 && !browserClosed) throw error; }
} finally {
  client?.dispose();
  socket?.close();
  if (browser && !browserClosed) browser.kill();
  if (server.listening) {
    const closed = new Promise(done => server.close(done));
    server.closeAllConnections();
    await closed;
  }
  // The profile was created under this run's output directory; never touch a personal profile.
  if (dirname(profile) !== output) throw new Error('Refusing to remove a profile outside the test output directory.');
  for (let attempt = 0; attempt < 10; attempt++) {
    try { await rm(profile, { recursive: true, force: true }); break; }
    catch { await delay(100); }
  }
}
