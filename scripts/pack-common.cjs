// Shared by pack-mac.cjs and pack-win.cjs.
const fs = require('fs');
const path = require('path');

/** Source and tooling never go in the app: it runs from dist/ and electron/ only. */
const IGNORE = [/^\/node_modules/, /^\/src/, /^\/release/, /^\/scripts/, /^\/build/, /^\/cloud/, /^\/index\.html$/,
  /^\/vite\.config/, /^\/tsconfig/, /^\/README/, /^\/docs/];

/** Chromium UI languages to keep (menus, dialogs): Simplified Chinese, Traditional Chinese, English. */
const KEEP = new Set(['zh-CN', 'zh_CN', 'zh-TW', 'zh_TW', 'en-US', 'en', 'en_US', 'Base']);

/**
 * Delete other locale files / folders in `dir`. `langOf` maps an entry name to its language code,
 * or null for an entry that is not a locale (left alone).
 */
function trimLocales(dir, langOf) {
  if (!fs.existsSync(dir)) return 0;
  let n = 0;
  for (const f of fs.readdirSync(dir)) {
    const lang = langOf(f);
    if (lang === null || KEEP.has(lang)) continue;
    fs.rmSync(path.join(dir, f), { recursive: true, force: true });
    n++;
  }
  return n;
}

module.exports = { IGNORE, trimLocales };
