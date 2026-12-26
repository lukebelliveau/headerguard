# HeaderGuard

A clean, zero-ad, zero-telemetry **Manifest V3** browser extension for Google Chrome and Microsoft Edge that modifies HTTP request headers, response headers, URL query parameters, and auth credentials using Chrome's native `declarativeNetRequest` engine.

- **Microsoft Edge Add-ons:** `https://microsoftedge.microsoft.com/addons/detail/iinmhpkdpncmladbjkiloeodgdplfobb`
- **Homepage:** `https://lukebelliveau.github.io/headerguard/`
- **Privacy Policy:** `https://lukebelliveau.github.io/headerguard/privacy.html`

## Features
- **Profiles & tab-aware scoping:** Toggle profiles on/off, see whether the active profile matches your current tab, and scope to a single host or all sites in one click.
- **Request headers, response headers & query parameters:** `set`, `append`, and `remove` operations with RFC 7230 validation, CRLF injection blocking, RE2 regex checks, and explicit `main_frame` + subresource matching.
- **Auth presets:** Bearer tokens, UTF-8 safe Basic Auth, and API keys.
- **Conflict detection:** Warns when multiple active profiles modify the same header or query parameter on overlapping scopes.
- **ModHeader migration:** 1-click import of legacy ModHeader JSON exports.
- **Safe exports:** Passphrase-encrypted AES-GCM team bundles (`.enc.json`), secret-redacted plaintext JSON, and shell-escaped `curl` / `fetch()` snippets.
- **Native MV3 i18n:** Localized in English, Japanese, Simplified Chinese, German, French, Spanish, Brazilian Portuguese, and Korean.

## Build & Verify Locally

```bash
npm install
npm test          # 37 Vitest unit tests
npm run build     # Generates icons, type-checks, builds MV3 extension into dist/
```

Run the real-Chromium end-to-end test (launches Chrome for Testing with `dist/` loaded and verifies live wire-level header injection over HTTP):

```bash
node scripts/e2e-chromium.mjs
```

## Load Unpacked in Chrome, Brave, or Edge
1. Open `chrome://extensions` (`brave://extensions` or `edge://extensions`).
2. Enable **Developer mode**.
3. Click **Load unpacked** and select `dist/`.

## License
MIT
