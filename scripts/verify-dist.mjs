/**
 * Post-build verification script for HeaderGuard MV3 dist/ output.
 * Validates manifest_version === 3, strict permissions, zero remote scripts,
 * and that every referenced entrypoint, HTML page, script, and icon exists in dist/.
 */
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const DIST = resolve(__dirname, '..', 'dist');
const MANIFEST_PATH = resolve(DIST, 'manifest.json');

function fail(msg) {
  console.error(`ERROR: ${msg}`);
  process.exit(1);
}

function assertFile(relPath, label) {
  const abs = resolve(DIST, relPath);
  if (!existsSync(abs)) {
    fail(`Missing ${label}: dist/${relPath}`);
  }
  const st = statSync(abs);
  if (!st.isFile() || st.size === 0) {
    fail(`Empty or non-file ${label}: dist/${relPath}`);
  }
  return abs;
}

if (!existsSync(MANIFEST_PATH)) {
  fail('dist/manifest.json does not exist.');
}

const manifest = JSON.parse(readFileSync(MANIFEST_PATH, 'utf8'));

if (manifest.manifest_version !== 3) {
  fail(`Expected manifest_version 3, got ${manifest.manifest_version}`);
}

if (manifest.default_locale !== 'en') {
  fail(`Expected default_locale "en", got ${manifest.default_locale}`);
}

const REQUIRED_LOCALES = ['en', 'ja', 'zh_CN', 'de', 'fr', 'es', 'pt_BR', 'ko'];
for (const locale of REQUIRED_LOCALES) {
  const messagesPath = assertFile(`_locales/${locale}/messages.json`, `${locale} locale messages`);
  let messages;
  try {
    messages = JSON.parse(readFileSync(messagesPath, 'utf8'));
  } catch {
    fail(`Invalid JSON in dist/_locales/${locale}/messages.json`);
  }
  for (const key of ['extName', 'extShortName', 'extDescription', 'extActionTitle']) {
    if (typeof messages[key]?.message !== 'string' || messages[key].message.length === 0) {
      fail(`Missing or empty "${key}" in dist/_locales/${locale}/messages.json`);
    }
  }
  if (messages.extDescription.message.length > 132) {
    fail(
      `extDescription in ${locale} exceeds 132 characters (${messages.extDescription.message.length})`
    );
  }
}

const requiredPerms = [
  'declarativeNetRequest',
  'declarativeNetRequestWithHostAccess',
  'storage',
  'activeTab',
];
for (const perm of requiredPerms) {
  if (!Array.isArray(manifest.permissions) || !manifest.permissions.includes(perm)) {
    fail(`Missing required permission "${perm}" in manifest.json`);
  }
}

if (!Array.isArray(manifest.host_permissions) || !manifest.host_permissions.includes('<all_urls>')) {
  fail('Missing required host_permissions ["<all_urls>"] in manifest.json');
}

// Check background service worker
if (!manifest.background?.service_worker) {
  fail('Missing background.service_worker in manifest.json');
}
assertFile(manifest.background.service_worker, 'background service worker');

// Check popup HTML and verify referenced local assets exist and no remote scripts exist
if (!manifest.action?.default_popup) {
  fail('Missing action.default_popup in manifest.json');
}
const popupPath = assertFile(manifest.action.default_popup, 'popup HTML');

// Check options page
const optionsRel = manifest.options_ui?.page || manifest.options_page;
if (!optionsRel) {
  fail('Missing options_ui.page in manifest.json');
}
const optionsPath = assertFile(optionsRel, 'options HTML');

// Check HTML asset links and ensure zero external URLs
for (const [label, htmlPath] of [
  ['popup.html', popupPath],
  ['options.html', optionsPath],
]) {
  const html = readFileSync(htmlPath, 'utf8');
  if (/https?:\/\//i.test(html)) {
    fail(`Remote URL found in built ${label}; extension must have zero remote scripts/resources.`);
  }
  const refs = [...html.matchAll(/(?:src|href)="\.\/([^"]+)"/g)].map((m) => m[1]);
  if (refs.length === 0) {
    fail(`No bundled assets referenced in ${label}`);
  }
  for (const ref of refs) {
    assertFile(ref, `asset referenced by ${label}`);
  }
}

// Check all declared icons (top-level and action.default_icon)
const iconPaths = new Set([
  ...Object.values(manifest.icons || {}),
  ...Object.values(manifest.action?.default_icon || {}),
]);
if (iconPaths.size === 0) {
  fail('No icons declared in manifest.json');
}
for (const iconRel of iconPaths) {
  const abs = assertFile(iconRel, 'icon PNG');
  const header = readFileSync(abs).subarray(0, 8);
  const pngMagic = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  if (!header.equals(pngMagic)) {
    fail(`Icon dist/${iconRel} is not a valid PNG file.`);
  }
}

console.log('✓ HeaderGuard MV3 dist/ verification passed:');
console.log(`  - manifest_version: ${manifest.manifest_version}`);
console.log(`  - service_worker:   dist/${manifest.background.service_worker}`);
console.log(`  - popup:            dist/${manifest.action.default_popup}`);
console.log(`  - options:          dist/${optionsRel}`);
console.log(`  - icons verified:   ${[...iconPaths].join(', ')}`);
console.log(`  - locales verified: ${REQUIRED_LOCALES.join(', ')}`);
