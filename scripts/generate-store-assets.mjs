/**
 * Generates Chrome Web Store & Microsoft Edge Add-ons visual assets from real
 * rendered HeaderGuard Chromium captures:
 *   - store-icon-128x128.png (128x128)
 *   - store-icon-300x300.png (300x300, Edge Add-ons logo)
 *   - promo-small-440x280.png (440x280, Chrome & Edge promo tile)
 *   - 01-popup-overview-1280x800.png (1280x800, Light + Dark popup showcase)
 *   - 02-rules-and-scope-1280x800.png (1280x800, Settings: Rules & Scope)
 *   - 03-import-export-1280x800.png (1280x800, Settings: ModHeader Import & Vault)
 *   - 04-debug-curl-dnr-1280x800.png (1280x800, Settings: cURL & Live DNR Rules, Dark)
 */
import { spawn } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
const DIST_DIR = resolve(ROOT, 'dist');
const OUT_DIR =
  process.env.HG_ASSETS_OUT ||
  resolve(ROOT, '../../studio/launch/marketplaces/headerguard/assets');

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
  throw new Error('No Chromium / Chrome for Testing binary found.');
}

// Programmatic crisp PNG renderer for 300x300 Edge logo (same SDF glyph as generate-icons.mjs)
const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  CRC_TABLE[n] = c >>> 0;
}
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function makeChunk(type, data) {
  const t = Buffer.from(type, 'ascii');
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
  return Buffer.concat([len, t, data, crc]);
}
function encodePng(width, height, rgba) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  return Buffer.concat([
    sig,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', deflateSync(raw, { level: 9 })),
    makeChunk('IEND', Buffer.alloc(0)),
  ]);
}
function sdRoundedBox(px, py, bx, by, r) {
  const qx = Math.abs(px) - bx + r;
  const qy = Math.abs(py) - by + r;
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
}
function renderIconPng(size) {
  const rgba = Buffer.alloc(size * size * 4);
  const ss = 3;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let accR = 0, accG = 0, accB = 0, accA = 0;
      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const px = ((x + (sx + 0.5) / ss) / size) * 2 - 1;
          const py = ((y + (sy + 0.5) / ss) / size) * 2 - 1;
          const bgDist = sdRoundedBox(px, py, 0.92, 0.92, 0.32);
          if (bgDist > 0) continue;
          let r = 24, g = 24, b = 27;
          if (bgDist > -0.055) { r = 63; g = 63; b = 70; }
          const row1Key = sdRoundedBox(px + 0.34, py + 0.38, 0.22, 0.085, 0.05);
          const row1Val = sdRoundedBox(px - 0.24, py + 0.38, 0.30, 0.085, 0.05);
          const row2Key = sdRoundedBox(px + 0.30, py, 0.26, 0.085, 0.05);
          const row2Val = sdRoundedBox(px - 0.28, py, 0.24, 0.085, 0.05);
          const row3Key = sdRoundedBox(px + 0.38, py - 0.38, 0.18, 0.085, 0.05);
          const row3Val = sdRoundedBox(px - 0.18, py - 0.38, 0.36, 0.085, 0.05);
          if (row1Key <= 0) { r = 59; g = 130; b = 246; }
          else if (row2Key <= 0 || row3Key <= 0) { r = 244; g = 244; b = 245; }
          else if (row1Val <= 0 || row2Val <= 0 || row3Val <= 0) { r = 161; g = 161; b = 170; }
          accR += r; accG += g; accB += b; accA += 1;
        }
      }
      if (accA > 0) {
        const idx = (y * size + x) * 4;
        rgba[idx] = Math.round(accR / accA);
        rgba[idx + 1] = Math.round(accG / accA);
        rgba[idx + 2] = Math.round(accB / accA);
        rgba[idx + 3] = Math.round((accA / (ss * ss)) * 255);
      }
    }
  }
  return encodePng(size, size, rgba);
}

class CdpClient {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.nextId = 1;
    this.pending = new Map();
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
        if (msg.error) j(new Error(msg.error.message));
        else r(msg.result);
      }
    });
  }
  send(method, params = {}) {
    const id = this.nextId++;
    return new Promise((r, j) => {
      this.pending.set(id, { resolve: r, reject: j });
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
      throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text);
    }
    return res.result?.value;
  }
  close() {
    try { this.ws?.close(); } catch { /* ignore */ }
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function fetchJson(url, method = 'GET') {
  const res = await fetch(url, { method });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return res.json();
}

async function main() {
  mkdirSync(OUT_DIR, { recursive: true });

  // 1. Write 128x128 & 300x300 store icons
  copyFileSync(resolve(DIST_DIR, 'icons/icon128.png'), join(OUT_DIR, 'store-icon-128x128.png'));
  writeFileSync(join(OUT_DIR, 'store-icon-300x300.png'), renderIconPng(300));
  console.log('✓ Wrote store-icon-128x128.png and store-icon-300x300.png');

  const chromeBin = findChromeBinary();
  const profileDir = mkdtempSync(join(tmpdir(), 'headerguard-assets-'));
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
  chrome.stderr.on('data', (chunk) => {
    const m = chunk.toString().match(/DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\//);
    if (m) debugPort = Number(m[1]);
  });
  const t0 = Date.now();
  while (!debugPort && Date.now() - t0 < 15000) await sleep(100);
  if (!debugPort) {
    chrome.kill('SIGKILL');
    throw new Error('Chrome DevTools did not start');
  }

  const clients = [];
  try {
    // Find HeaderGuard service worker
    let swTarget = null;
    let swCdp = null;
    for (let i = 0; i < 40 && !swTarget; i++) {
      const targets = await fetchJson(`http://127.0.0.1:${debugPort}/json/list`);
      for (const t of targets.filter((x) => x.type === 'service_worker' && x.url.startsWith('chrome-extension://'))) {
        try {
          const probe = new CdpClient(t.webSocketDebuggerUrl);
          await probe.connect();
          await probe.send('Runtime.enable');
          if ((await probe.eval(`chrome.runtime.getManifest().name`)) === 'HeaderGuard') {
            swTarget = t;
            swCdp = probe;
            clients.push(probe);
            break;
          }
          probe.close();
        } catch { /* ignore */ }
      }
      if (!swTarget) await sleep(150);
    }
    const extId = new URL(swTarget.url).host;

    // Seed clean realistic developer profiles strictly inside this isolated screenshot profile
    const showcaseState = {
      schemaVersion: 1,
      globalEnabled: true,
      selectedProfileId: 'prof_staging',
      profiles: [
        {
          id: 'prof_staging',
          name: 'Staging API',
          description: 'Routes staging traffic and attaches trace headers',
          color: '#2563eb',
          enabled: true,
          priority: 20,
          requestHeaders: [
            { id: 'h1', enabled: true, operation: 'set', name: 'X-Environment', value: 'staging' },
            { id: 'h2', enabled: true, operation: 'set', name: 'X-Tenant-ID', value: 'acme-west' },
            { id: 'h3', enabled: true, operation: 'set', name: 'X-Debug-Trace', value: '1' },
          ],
          responseHeaders: [
            { id: 'r1', enabled: true, operation: 'set', name: 'Access-Control-Allow-Origin', value: '*' },
          ],
          queryParams: [
            { id: 'q1', enabled: true, operation: 'set', key: 'preview', value: 'v2' },
          ],
          authPresets: [
            { id: 'a1', enabled: true, type: 'bearer', label: 'Bearer', token: 'stg_live_9f8a7b6c5d4e3f2a1b' },
          ],
          scope: {
            includeDomains: ['api.staging.acme.dev', 'localhost'],
            excludeDomains: ['assets.staging.acme.dev'],
            resourceTypes: ['main_frame', 'xmlhttprequest'],
          },
          createdAt: '2026-12-25T12:00:00.000Z',
          updatedAt: '2026-12-25T12:00:00.000Z',
        },
        {
          id: 'prof_cors',
          name: 'Local CORS',
          description: 'Permissive CORS headers for local frontend dev',
          color: '#0d9488',
          enabled: false,
          priority: 10,
          requestHeaders: [],
          responseHeaders: [
            { id: 'r2', enabled: true, operation: 'set', name: 'Access-Control-Allow-Origin', value: '*' },
            { id: 'r3', enabled: true, operation: 'set', name: 'Access-Control-Allow-Headers', value: 'Authorization, Content-Type' },
          ],
          queryParams: [],
          authPresets: [],
          scope: { includeDomains: ['localhost'], excludeDomains: [] },
          createdAt: '2026-12-25T12:00:00.000Z',
          updatedAt: '2026-12-25T12:00:00.000Z',
        },
      ],
    };

    await swCdp.eval(`chrome.storage.local.set({ headerguard_state: ${JSON.stringify(showcaseState)} })`);
    await sleep(500);

    async function openPage(url, width, height, scale = 1, scheme = 'light') {
      const target = await fetchJson(`http://127.0.0.1:${debugPort}/json/new?${encodeURIComponent(url)}`, 'PUT');
      const c = new CdpClient(target.webSocketDebuggerUrl);
      await c.connect();
      clients.push(c);
      await c.send('Page.enable');
      await c.send('Runtime.enable');
      await c.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile: false });
      await c.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] });
      await sleep(500);
      return c;
    }

    // 2. Capture crisp 2x Light & Dark Popup PNGs for Screenshot 01 composite
    const popupTab = await openPage(`chrome-extension://${extId}/popup.html`, 416, 460, 2, 'light');
    const popupLightB64 = (await popupTab.send('Page.captureScreenshot', { format: 'png' })).data;
    await popupTab.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });
    await sleep(250);
    const popupDarkB64 = (await popupTab.send('Page.captureScreenshot', { format: 'png' })).data;

    // 3. Screenshot 02: Settings — Rules & Scope (1280x800 Light, exact pixel size!)
    const optTab = await openPage(`chrome-extension://${extId}/options.html`, 1280, 800, 1, 'light');
    const s2 = (await optTab.send('Page.captureScreenshot', { format: 'png' })).data;
    writeFileSync(join(OUT_DIR, '02-rules-and-scope-1280x800.png'), Buffer.from(s2, 'base64'));

    // 4. Screenshot 03: Settings — Import / Export with realistic ModHeader JSON preview (1280x800 Light)
    await optTab.eval(`(() => {
      const tab = [...document.querySelectorAll('button.tab-btn')].find(b => b.textContent.includes('Import / Export'));
      tab.click();
    })()`);
    await sleep(250);
    await optTab.eval(`(() => {
      const sample = JSON.stringify([
        {
          title: 'QA Gateway',
          headers: [
            { enabled: true, name: 'X-API-Version', value: '2026-12' },
            { enabled: true, name: 'X-Tenant-ID', value: 'qa-sandbox' }
          ],
          respHeaders: [
            { enabled: true, name: 'Access-Control-Allow-Origin', value: '*' }
          ],
          filters: [{ enabled: true, type: 'url', value: '^https://api\\.qa\\.acme\\.dev/' }]
        }
      ], null, 2);
      const ta = document.querySelector('textarea');
      const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
      setter.call(ta, sample);
      ta.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await sleep(300);
    const s3 = (await optTab.send('Page.captureScreenshot', { format: 'png' })).data;
    writeFileSync(join(OUT_DIR, '03-import-export-1280x800.png'), Buffer.from(s3, 'base64'));

    // 5. Screenshot 04: Settings — Debug (cURL + Compiled MV3 DNR Rules, 1280x800 Dark)
    await optTab.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });
    await optTab.eval(`(() => {
      const tab = [...document.querySelectorAll('button.tab-btn')].find(b => b.textContent.includes('Debug'));
      tab.click();
    })()`);
    await sleep(250);
    await optTab.eval(`(() => {
      const inp = document.querySelector('input[type="url"]');
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(inp, 'https://api.staging.acme.dev/v1/orders');
      inp.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await sleep(300);
    const s4 = (await optTab.send('Page.captureScreenshot', { format: 'png' })).data;
    writeFileSync(join(OUT_DIR, '04-debug-curl-dnr-1280x800.png'), Buffer.from(s4, 'base64'));

    // 6. Screenshot 01: Clean editorial 1280x800 canvas framing real Light & Dark Popup renders
    const icon128B64 = readFileSync(join(OUT_DIR, 'store-icon-128x128.png')).toString('base64');
    const compositeHtml = `<!doctype html><html><head><meta charset="utf-8"><style>
      * { box-sizing: border-box; margin: 0; padding: 0; }
      body {
        width: 1280px; height: 800px; overflow: hidden;
        background: #f4f4f5; color: #18181b;
        font-family: -apple-system, BlinkMacSystemFont, 'SF Pro Display', 'Segoe UI', system-ui, sans-serif;
        display: flex; flex-direction: column; align-items: center; justify-content: center;
        padding: 48px 64px;
      }
      .top {
        width: 100%; max-width: 960px; display: flex; align-items: center; justify-content: space-between;
        margin-bottom: 36px;
      }
      .title-wrap { display: flex; align-items: center; gap: 14px; }
      .icon { width: 42px; height: 42px; border-radius: 9px; }
      h1 { font-size: 26px; font-weight: 650; letter-spacing: -0.02em; color: #18181b; }
      .sub { font-size: 14.5px; color: #52525b; margin-top: 2px; }
      .meta { font-size: 13px; color: #71717a; text-align: right; line-height: 1.5; }
      .frames { display: flex; gap: 44px; align-items: flex-start; justify-content: center; }
      .frame-col { display: flex; flex-direction: column; align-items: center; gap: 12px; }
      .shot {
        width: 416px; height: 460px; border-radius: 10px;
        border: 1px solid #d4d4d8;
        box-shadow: 0 12px 32px rgba(0, 0, 0, 0.08);
        display: block;
      }
      .shot.dark { border-color: #27272a; box-shadow: 0 14px 36px rgba(0, 0, 0, 0.22); }
      .cap { font-size: 12.5px; color: #52525b; font-weight: 500; }
    </style></head><body>
      <div class="top">
        <div class="title-wrap">
          <img class="icon" src="data:image/png;base64,${icon128B64}" />
          <div>
            <h1>HeaderGuard</h1>
            <div class="sub">Modify HTTP request/response headers, query params &amp; auth profiles in Chrome and Edge.</div>
          </div>
        </div>
        <div class="meta">Manifest V3 · Local only<br/>Zero ads · Zero telemetry</div>
      </div>
      <div class="frames">
        <div class="frame-col">
          <img class="shot" src="data:image/png;base64,${popupLightB64}" />
          <div class="cap">Light appearance</div>
        </div>
        <div class="frame-col">
          <img class="shot dark" src="data:image/png;base64,${popupDarkB64}" />
          <div class="cap">Dark appearance</div>
        </div>
      </div>
    </body></html>`;

    const compTab = await openPage('about:blank', 1280, 800, 1, 'light');
    await compTab.send('Page.setDocumentContent', {
      frameId: (await compTab.send('Page.getFrameTree')).frameTree.frame.id,
      html: compositeHtml,
    });
    await sleep(300);
    const s1 = (await compTab.send('Page.captureScreenshot', { format: 'png' })).data;
    writeFileSync(join(OUT_DIR, '01-popup-overview-1280x800.png'), Buffer.from(s1, 'base64'));

    // 7. Small Promo Tile (440x280) — clean minimal graphite tile
    const promoHtml = `<!doctype html><html><head><meta charset="utf-8"><style>
      * { box-sizing: border-box; margin: 0; padding: 0; }
      body {
        width: 440px; height: 280px; overflow: hidden;
        background: #18181b; color: #f4f4f5;
        font-family: -apple-system, BlinkMacSystemFont, 'SF Pro Display', 'Segoe UI', system-ui, sans-serif;
        display: flex; flex-direction: column; align-items: center; justify-content: center;
        gap: 14px; padding: 28px;
      }
      .icon { width: 68px; height: 68px; }
      h1 { font-size: 26px; font-weight: 650; letter-spacing: -0.02em; }
      p { font-size: 13.5px; color: #a1a1aa; text-align: center; line-height: 1.45; }
    </style></head><body>
      <img class="icon" src="data:image/png;base64,${icon128B64}" />
      <h1>HeaderGuard</h1>
      <p>HTTP headers &amp; auth profiles for Chrome and Edge.<br/>Manifest V3 · Local only · Zero ads.</p>
    </body></html>`;

    const promoTab = await openPage('about:blank', 440, 280, 1, 'dark');
    await promoTab.send('Page.setDocumentContent', {
      frameId: (await promoTab.send('Page.getFrameTree')).frameTree.frame.id,
      html: promoHtml,
    });
    await sleep(250);
    const promo = (await promoTab.send('Page.captureScreenshot', { format: 'png' })).data;
    writeFileSync(join(OUT_DIR, 'promo-small-440x280.png'), Buffer.from(promo, 'base64'));

    console.log(`✓ Generated all Chrome Web Store & Edge Add-ons visual assets in ${OUT_DIR}`);
  } finally {
    for (const c of clients) c.close();
    chrome.kill('SIGTERM');
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
