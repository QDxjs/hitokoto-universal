import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile, writeFile, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { resolve, dirname, join, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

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
await new Promise(done => server.listen(0, '127.0.0.1', done));
const address = `http://127.0.0.1:${server.address().port}/`;
const browser = spawn(executable, [
  '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
  '--disable-background-networking', '--disable-extensions', '--hide-scrollbars',
  '--no-proxy-server', '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank',
], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
let stderr = '';
let spawnError;
browser.on('error', error => { spawnError = error; });
browser.stderr.on('data', chunk => { stderr = (stderr + chunk).slice(-5000); });
const delay = ms => new Promise(done => setTimeout(done, ms));
let socket;
let browserClosed = false;
browser.on('exit', () => { browserClosed = true; });

try {
  let debugPort;
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    if (spawnError) throw spawnError;
    if (browserClosed) throw new Error(`Browser exited before connecting. ${stderr}`);
    try { debugPort = Number((await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).split('\n')[0]); break; }
    catch { await delay(100); }
  }
  if (!debugPort) throw new Error(`Browser debug connection timed out. ${stderr}`);
  const target = await (await fetch(`http://127.0.0.1:${debugPort}/json/new?${encodeURIComponent(address)}`, { method: 'PUT' })).json();
  socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((done, reject) => { socket.addEventListener('open', done, { once: true }); socket.addEventListener('error', reject, { once: true }); });
  let commandId = 0;
  const pending = new Map();
  socket.addEventListener('message', event => {
    const result = JSON.parse(event.data);
    const callback = pending.get(result.id);
    if (!callback) return;
    pending.delete(result.id);
    result.error ? callback.reject(new Error(result.error.message)) : callback.resolve(result.result);
  });
  function send(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = ++commandId;
      pending.set(id, { resolve, reject });
      socket.send(JSON.stringify({ id, method, params }));
    });
  }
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
  // Keep two actual browser renders for desktop/mobile visual review.
  await send('Emulation.setDeviceMetricsOverride', { width: 1200, height: 1000, deviceScaleFactor: 1, mobile: false });
  await evaluate('window.__showPreview(false)');
  await delay(300);
  let screenshot = await send('Page.captureScreenshot', { format: 'png' });
  await writeFile(join(output, 'desktop-settings.png'), Buffer.from(screenshot.data, 'base64'));
  await evaluate('window.__preview.ui("hito-settings-panel").scrollTop = 99999');
  screenshot = await send('Page.captureScreenshot', { format: 'png' });
  await writeFile(join(output, 'desktop-settings-bottom.png'), Buffer.from(screenshot.data, 'base64'));
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  const mobile = await evaluate('window.__showPreview(true)');
  if (mobile.panelWidth > mobile.viewportWidth) throw new Error('Mobile settings panel exceeds viewport width.');
  await delay(300);
  screenshot = await send('Page.captureScreenshot', { format: 'png' });
  await writeFile(join(output, 'mobile-settings.png'), Buffer.from(screenshot.data, 'base64'));
  await evaluate('window.__preview.ui("hito-settings-panel").scrollTop = 99999');
  screenshot = await send('Page.captureScreenshot', { format: 'png' });
  await writeFile(join(output, 'mobile-settings-bottom.png'), Buffer.from(screenshot.data, 'base64'));
  await writeFile(join(output, 'results.json'), JSON.stringify(result, null, 2) + '\n');
  console.log(`${result.passed}/${result.tests.length} browser tests passed`);
  for (const test of result.tests) console.log(`${test.ok ? 'PASS' : 'FAIL'} ${test.name}${test.error ? `\n  ${test.error}` : ''}`);
  console.log(`Visual checks: ${join(output, 'desktop-settings.png')}, ${join(output, 'mobile-settings.png')}`);
  if (result.passed !== result.tests.length) process.exitCode = 1;
  await send('Browser.close');
} finally {
  socket?.close();
  if (!browserClosed) browser.kill();
  await new Promise(done => server.close(done));
  // The profile was created under this run's output directory; never touch a personal profile.
  for (let attempt = 0; attempt < 10; attempt++) {
    try { await rm(profile, { recursive: true, force: true }); break; }
    catch { await delay(100); }
  }
}
