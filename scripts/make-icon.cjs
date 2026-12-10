// Renders build/icon.svg to PNGs with Playwright, then writes build/icon.icns (macOS), build/icon.ico (Windows) and build/icon.png.
// Run: node scripts/make-icon.cjs  (needs Playwright's Chromium)
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const svg = fs.readFileSync(path.join(__dirname, '..', 'build', 'icon.svg'), 'utf8');
// icns entries: type → pixel size (PNG payloads).
const TYPES = [['icp4', 16], ['icp5', 32], ['icp6', 64], ['ic07', 128], ['ic08', 256], ['ic09', 512], ['ic10', 1024]];
const ICO_SIZES = [16, 24, 32, 48, 64, 128, 256];

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  const pngs = {};
  for (const size of [...new Set([...TYPES.map((t) => t[1]), ...ICO_SIZES])]) {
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

  // .ico: 6-byte header, a 16-byte entry per image, then the PNG payloads (Vista+ reads PNG entries).
  const hdr = Buffer.alloc(6);
  hdr.writeUInt16LE(0, 0); hdr.writeUInt16LE(1, 2); hdr.writeUInt16LE(ICO_SIZES.length, 4);
  let offset = 6 + 16 * ICO_SIZES.length;
  const entries = ICO_SIZES.map((size) => {
    const e = Buffer.alloc(16);
    e.writeUInt8(size >= 256 ? 0 : size, 0); e.writeUInt8(size >= 256 ? 0 : size, 1);
    e.writeUInt16LE(1, 4); e.writeUInt16LE(32, 6);
    e.writeUInt32LE(pngs[size].length, 8); e.writeUInt32LE(offset, 12);
    offset += pngs[size].length;
    return e;
  });
  fs.writeFileSync(path.join(__dirname, '..', 'build', 'icon.ico'), Buffer.concat([hdr, ...entries, ...ICO_SIZES.map((s) => pngs[s])]));
  console.log('icon.icns + icon.ico + icon.png written');
})();
