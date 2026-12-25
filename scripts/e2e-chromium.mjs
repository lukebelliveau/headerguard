/**
 * Real-Chromium Manifest V3 End-to-End Test & Visual Screenshot Audit for HeaderGuard.
 * Zero external npm dependencies: uses Node 22 built-in http + WebSocket over Chrome DevTools Protocol.
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
const DIST_DIR = resolve(ROOT, 'dist');
const SCREENSHOT_DIR =
  process.env.HG_SCREENSHOT_DIR ||
  resolve(ROOT, '.e2e-screenshots');

function findChromeBinary() {
  const candidates = [
    process.env.CHROME_BIN,
    join(
      homedir(),
      'Library/Caches/ms-playwright/chromium-1243/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'
    ),
    join(
      homedir(),
      'Library/Caches/ms-playwright/chromium-1223/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'
    ),
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
  ].filter(Boolean);

  for (const c of candidates) {
    if (existsSync(c)) return c;
  }
  throw new Error(`No Chrome for Testing / Chromium binary found. Checked: ${candidates.join(', ')}`);
}

class CdpClient {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.nextId = 1;
    this.pending = new Map();
    this.events = [];
    this.listeners = new Map();
  }

  async connect() {
    this.ws = new WebSocket(this.wsUrl);
    await new Promise((res, rej) => {
      this.ws.addEventListener('open', res, { once: true });
      this.ws.addEventListener('error', rej, { once: true });
    });
    this.ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(String(ev.data));
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve: r, reject: j } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) j(new Error(`${msg.error.message} (${msg.error.code})`));
        else r(msg.result);
      } else if (msg.method) {
        this.events.push(msg);
        const fns = this.listeners.get(msg.method) || [];
        for (const fn of fns) fn(msg.params);
      }
    });
  }

  on(method, fn) {
    if (!this.listeners.has(method)) this.listeners.set(method, []);
    this.listeners.get(method).push(fn);
  }

  send(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolvePromise, rejectPromise) => {
      this.pending.set(id, { resolve: resolvePromise, reject: rejectPromise });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async eval(expression) {
    const res = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res.exceptionDetails) {
      throw new Error(
        `Page eval error: ${res.exceptionDetails.exception?.description || res.exceptionDetails.text}`
      );
    }
    return res.result?.value;
  }

  close() {
    try {
      this.ws?.close();
    } catch {
      // ignore
    }
  }
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function fetchJson(url, method = 'GET') {
  const res = await fetch(url, { method });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return res.json();
}

async function run() {
  if (!existsSync(join(DIST_DIR, 'manifest.json'))) {
    throw new Error('dist/manifest.json missing. Run npm run build first.');
  }
  mkdirSync(SCREENSHOT_DIR, { recursive: true });

  // 1. Start local header-echo HTTP server
  const receivedLog = [];
  const server = createServer((req, res) => {
    receivedLog.push({ url: req.url, headers: { ...req.headers } });
    res.writeHead(200, {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
    });
    res.end(JSON.stringify({ url: req.url, headers: req.headers }, null, 2));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  const echoUrl = `http://127.0.0.1:${port}/headers`;

  // 2. Launch Chrome for Testing with HeaderGuard dist/ loaded
  const chromeBin = findChromeBinary();
  const profileDir = mkdtempSync(join(tmpdir(), 'headerguard-e2e-'));
  const chrome = spawn(
    chromeBin,
    [
      '--headless=new',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-gpu',
      '--remote-debugging-port=0',
      `--user-data-dir=${profileDir}`,
      `--disable-extensions-except=${DIST_DIR}`,
      `--load-extension=${DIST_DIR}`,
      'about:blank',
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] }
  );

  let debugPort = null;
  const stderrChunks = [];
  chrome.stderr.on('data', (chunk) => {
    const text = chunk.toString();
    stderrChunks.push(text);
    const m = text.match(/DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\//);
    if (m) debugPort = Number(m[1]);
  });

  const startTime = Date.now();
  while (!debugPort && Date.now() - startTime < 15000) {
    await sleep(100);
  }
  if (!debugPort) {
    chrome.kill('SIGKILL');
    server.close();
    throw new Error(`Chrome DevTools did not start.\n${stderrChunks.join('')}`);
  }

  const consoleErrors = [];
  const cdpClients = [];

  try {
    // 3. Discover loaded HeaderGuard extension ID via service_worker target (verify manifest name)
    let swTarget = null;
    let swCdp = null;
    for (let i = 0; i < 40 && !swTarget; i++) {
      const targets = await fetchJson(`http://127.0.0.1:${debugPort}/json/list`);
      const swTargets = targets.filter(
        (t) => t.type === 'service_worker' && t.url.startsWith('chrome-extension://')
      );
      for (const candidate of swTargets) {
        try {
          const probe = new CdpClient(candidate.webSocketDebuggerUrl);
          await probe.connect();
          await probe.send('Runtime.enable');
          const name = await probe.eval(`chrome.runtime.getManifest().name`);
          if (name === 'HeaderGuard') {
            swTarget = candidate;
            swCdp = probe;
            cdpClients.push(probe);
            break;
          }
          probe.close();
        } catch {
          // ignore built-in component extensions
        }
      }
      if (!swTarget) await sleep(150);
    }
    if (!swTarget || !swCdp) {
      const targets = await fetchJson(`http://127.0.0.1:${debugPort}/json/list`);
      throw new Error(
        `HeaderGuard MV3 service worker target never started. Targets: ${JSON.stringify(targets.map((t) => ({ type: t.type, url: t.url })))}`
      );
    }
    const extId = new URL(swTarget.url).host;
    console.log(`✓ MV3 Service Worker active: chrome-extension://${extId}/background.js`);

    // Monitor service worker runtime errors
    swCdp.on('Runtime.exceptionThrown', (p) => {
      consoleErrors.push(`SW exception: ${p.exceptionDetails?.text}`);
    });
    swCdp.on('Runtime.consoleAPICalled', (p) => {
      if (p.type === 'error') {
        consoleErrors.push(`SW console.error: ${p.args.map((a) => a.value).join(' ')}`);
      }
    });

    // Helper to open a page target and attach CDP
    async function openTab(url) {
      const target = await fetchJson(
        `http://127.0.0.1:${debugPort}/json/new?${encodeURIComponent(url)}`,
        'PUT'
      );
      const client = new CdpClient(target.webSocketDebuggerUrl);
      await client.connect();
      cdpClients.push(client);
      client.on('Runtime.exceptionThrown', (p) => {
        consoleErrors.push(
          `Page(${url}) exception: ${p.exceptionDetails?.exception?.description || p.exceptionDetails?.text}`
        );
      });
      client.on('Runtime.consoleAPICalled', (p) => {
        if (p.type === 'error') {
          consoleErrors.push(`Page(${url}) console.error: ${p.args.map((a) => a.value).join(' ')}`);
        }
      });
      await client.send('Page.enable');
      await client.send('Runtime.enable');
      await sleep(450);
      return client;
    }

    // 4. Open Popup UI and verify clean default render (no slop badges, no premature errors!)
    const popupUrl = `chrome-extension://${extId}/popup.html`;
    const popup = await openTab(popupUrl);
    await popup.send('Emulation.setDeviceMetricsOverride', {
      width: 416,
      height: 460,
      deviceScaleFactor: 2,
      mobile: false,
    });
    await sleep(300);

    const initialPopupText = await popup.eval(`document.body.innerText`);
    if (initialPopupText.includes('Zero-Telemetry')) {
      throw new Error('AI slop badge "Zero-Telemetry" still present in popup!');
    }
    if (initialPopupText.includes('invalid rule')) {
      throw new Error('Premature validation error displayed on untouched blank draft row!');
    }
    console.log('✓ Popup loaded cleanly with zero premature errors and zero slop badges.');

    // 5. Type X-Environment = staging into the real popup input fields
    await popup.eval(`(() => {
      const setReactInput = (el, val) => {
        const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
        setter.call(el, val);
        el.dispatchEvent(new Event('input', { bubbles: true }));
      };
      const nameInput = document.querySelector('input[placeholder="Header name"]');
      const valInput = document.querySelector('input[placeholder="Value"]');
      if (!nameInput || !valInput) throw new Error('Missing popup header inputs');
      setReactInput(nameInput, 'X-Environment');
      setReactInput(valInput, 'staging');
    })()`);
    await sleep(600);

    // Also add a second header (X-Debug-Trace: 1) so screenshots look realistic & useful
    await popup.eval(`(() => {
      const btn = [...document.querySelectorAll('button')].find(b => b.textContent.includes('+ Add header'));
      if (btn) btn.click();
    })()`);
    await sleep(150);
    await popup.eval(`(() => {
      const setReactInput = (el, val) => {
        const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
        setter.call(el, val);
        el.dispatchEvent(new Event('input', { bubbles: true }));
      };
      const nameInputs = document.querySelectorAll('input[placeholder="Header name"]');
      const valInputs = document.querySelectorAll('input[placeholder="Value"]');
      setReactInput(nameInputs[1], 'X-Debug-Trace');
      setReactInput(valInputs[1], '1');
    })()`);
    await sleep(600);

    // Verify dynamic rules are actually installed in Chrome DNR!
    const dnrRuleCount = await swCdp.eval(`(async () => {
      const rules = await chrome.declarativeNetRequest.getDynamicRules();
      return rules.length;
    })()`);
    if (dnrRuleCount < 1) {
      throw new Error(`Expected >= 1 Chrome DNR dynamic rule, got ${dnrRuleCount}`);
    }
    console.log(`✓ Chrome declarativeNetRequest synced live (${dnrRuleCount} dynamic rule active).`);

    // 6. Visit local echo server in a real browser tab & verify real wire-level header injection!
    receivedLog.length = 0;
    const echoTab = await openTab(echoUrl);
    const echoBody = await echoTab.eval(`document.body.innerText`);
    const parsedEcho = JSON.parse(echoBody);
    if (parsedEcho.headers['x-environment'] !== 'staging') {
      throw new Error(
        `Real Chromium DNR did NOT inject x-environment: staging! Received: ${JSON.stringify(parsedEcho.headers)}`
      );
    }
    if (parsedEcho.headers['x-debug-trace'] !== '1') {
      throw new Error(
        `Real Chromium DNR did NOT inject x-debug-trace: 1! Received: ${JSON.stringify(parsedEcho.headers)}`
      );
    }
    console.log('✓ REAL HTTP WIRE VERIFICATION PASSED: Chrome injected x-environment=staging & x-debug-trace=1!');

    // 7. Capture crisp Popup Light & Dark screenshots
    await popup.send('Emulation.setEmulatedMedia', {
      features: [{ name: 'prefers-color-scheme', value: 'light' }],
    });
    await sleep(200);
    const popupLight = await popup.send('Page.captureScreenshot', { format: 'png' });
    writeFileSync(join(SCREENSHOT_DIR, 'popup-light.png'), Buffer.from(popupLight.data, 'base64'));

    await popup.send('Emulation.setEmulatedMedia', {
      features: [{ name: 'prefers-color-scheme', value: 'dark' }],
    });
    await sleep(200);
    const popupDark = await popup.send('Page.captureScreenshot', { format: 'png' });
    writeFileSync(join(SCREENSHOT_DIR, 'popup-dark.png'), Buffer.from(popupDark.data, 'base64'));

    // 8. Test Global Pause switch stops sending headers over the wire!
    await popup.eval(`document.querySelector('button[aria-label="Global master switch"]').click()`);
    await sleep(500);
    await echoTab.send('Page.reload', { ignoreCache: true });
    await sleep(500);
    const pausedEcho = JSON.parse(await echoTab.eval(`document.body.innerText`));
    if ('x-environment' in pausedEcho.headers) {
      throw new Error('Header was still sent after pausing HeaderGuard!');
    }
    console.log('✓ Global Pause switch cleanly stopped Chrome from injecting x-environment.');

    // Re-enable for Options screenshots
    await popup.eval(`document.querySelector('button[aria-label="Global master switch"]').click()`);
    await sleep(400);

    // 9. Open Options / Settings UI & capture Light & Dark screenshots + 1280x800 store screenshot
    const optionsUrl = `chrome-extension://${extId}/options.html`;
    const options = await openTab(optionsUrl);
    await options.send('Emulation.setDeviceMetricsOverride', {
      width: 1280,
      height: 800,
      deviceScaleFactor: 2,
      mobile: false,
    });
    await options.send('Emulation.setEmulatedMedia', {
      features: [{ name: 'prefers-color-scheme', value: 'light' }],
    });
    await sleep(300);
    const optLight = await options.send('Page.captureScreenshot', { format: 'png' });
    writeFileSync(join(SCREENSHOT_DIR, 'options-light.png'), Buffer.from(optLight.data, 'base64'));

    await options.send('Emulation.setEmulatedMedia', {
      features: [{ name: 'prefers-color-scheme', value: 'dark' }],
    });
    await sleep(300);
    const optDark = await options.send('Page.captureScreenshot', { format: 'png' });
    writeFileSync(join(SCREENSHOT_DIR, 'options-dark.png'), Buffer.from(optDark.data, 'base64'));

    // Verify 0 console / SW errors across the entire real-browser session
    if (consoleErrors.length > 0) {
      throw new Error(`Console/SW errors detected:\n${consoleErrors.join('\n')}`);
    }
    console.log('✓ ZERO console errors, ZERO page errors, ZERO service worker exceptions.');
    console.log(`✓ Saved screenshots in ${SCREENSHOT_DIR}`);
  } finally {
    for (const c of cdpClients) c.close();
    chrome.kill('SIGTERM');
    server.close();
  }
}

run().catch((err) => {
  console.error('E2E FAILED:', err);
  process.exit(1);
});
