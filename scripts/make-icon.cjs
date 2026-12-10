// Renders build/icon.svg to PNGs with Playwright, then writes build/icon.icns (macOS) and build/icon.png.
// Run: node scripts/make-icon.cjs  (needs Playwright's Chromium)
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const svg = fs.readFileSync(path.join(__dirname, '..', 'build', 'icon.svg'), 'utf8');
// icns entries: type → pixel size (PNG payloads).
const TYPES = [['icp4', 16], ['icp5', 32], ['icp6', 64], ['ic07', 128], ['ic08', 256], ['ic09', 512], ['ic10', 1024]];

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  const pngs = {};
  for (const [, size] of TYPES) {
    await page.setViewportSize({ width: size, height: size });
    await page.setContent(`<html><body style="margin:0;background:transparent">${svg.replace('<svg ', `<svg width="${size}" height="${size}" `)}</body></html>`);
    pngs[size] = await page.screenshot({ omitBackground: true, clip: { x: 0, y: 0, width: size, height: size } });
  }
  await browser.close();

  const chunks = TYPES.map(([type, size]) => {
    const head = Buffer.alloc(8);
    head.write(type, 0, 'ascii');
    head.writeUInt32BE(pngs[size].length + 8, 4);
    return Buffer.concat([head, pngs[size]]);
  });
  const body = Buffer.concat(chunks);
  const head = Buffer.alloc(8);
  head.write('icns', 0, 'ascii');
  head.writeUInt32BE(body.length + 8, 4);
  fs.writeFileSync(path.join(__dirname, '..', 'build', 'icon.icns'), Buffer.concat([head, body]));
  fs.writeFileSync(path.join(__dirname, '..', 'build', 'icon.png'), pngs[1024]);
  console.log('icon.icns + icon.png written');
})();
