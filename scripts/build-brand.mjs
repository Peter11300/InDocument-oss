// Run with node scripts/build-brand.mjs. All exports share the same iD geometry.
import sharp from 'sharp';
import { writeFile } from 'node:fs/promises';

const navy = '#152f48';
const blue = '#105aa4';
const white = '#ffffff';
const sky = '#74d6ff';
const dir = new URL('../public/brand/', import.meta.url);
const save = (name, data) => writeFile(new URL(name, dir), data);

function symbol(ink, accent) {
  return `<path fill="${accent}" d="M10 14h9v9h-9zm0 13h9v23h-9z"/>
  <path fill="${ink}" fill-rule="evenodd" d="M24 14h12a18 18 0 0 1 0 36H24zM28 33l8 8 14-16-4-3-10 11-4-4z"/>`;
}

function tile(maskable = false) {
  const mark = symbol(white, sky);
  return `<rect width="64" height="64" rx="${maskable ? 0 : 13}" fill="${blue}"/>
  ${maskable ? `<g transform="translate(6.4 6.4) scale(.8)">${mark}</g>` : mark}`;
}

async function svg(name, content, width = 64, height = width, view = `0 0 ${width} ${height}`) {
  const data = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="${view}" width="${width}" height="${height}">
  ${content}
</svg>
`);
  await save(name + '.svg', data);
  return data;
}

async function png(name, source, width) {
  const data = await sharp(source, { density: 288 }).resize(width).png().toBuffer();
  await save(name + '.png', data);
  return data;
}

const mark = await svg('logo-mark', tile());
// Keep the historical URL for cached pages. Only the wordmark changes on dark surfaces.
await svg('logo-mark-light', tile());
await svg('logo-mark-mono', symbol(navy, navy));
const app = await svg('app-icon', tile(), 512, 512, '0 0 64 64');
const mask = await svg('app-icon-maskable', tile(true), 512, 512, '0 0 64 64');
await png('maskable-512', mask, 512);
await png('apple-touch-icon', mask, 180);
for (const size of [192, 512]) await png('android-chrome-' + size, app, size);

const family = 'Segoe UI, Arial, Microsoft JhengHei, sans-serif';
for (const light of [false, true]) {
  const name = light ? 'logo-horizontal-light' : 'logo-horizontal';
  const lockup = await svg(name, `<g transform="translate(4 8) scale(.75)">${tile()}</g>
  <text x="65" y="43" font-family="${family}" font-size="34" font-weight="700" letter-spacing="-1" fill="${light ? white : navy}">InDocument</text>`, 280, 64);
  await png(name, lockup, 280);
  await png(name + '-2x', lockup, 560);
}

const share = await svg('og-image', `<rect width="1200" height="630" fill="${navy}"/>
  <g transform="translate(110 196) scale(3.6)">${tile()}</g>
  <g font-family="${family}" fill="white">
    <text x="404" y="306" font-size="106" font-weight="700" letter-spacing="-3">InDocument</text>
    <text x="410" y="394" font-size="46" font-weight="600" fill="#d5eaff">進貨單據與應付帳款管理</text>
  </g>`, 1200, 630);
await png('og-image', share, 1200);

// ICO directory followed by three PNG frames.
const sizes = [16, 32, 48];
const header = Buffer.alloc(6 + sizes.length * 16);
header.writeUInt16LE(1, 2);
header.writeUInt16LE(sizes.length, 4);
const parts = [header];
let offset = header.length;
for (const [i, size] of sizes.entries()) {
  const frame = await png('favicon-' + size, mark, size);
  const entry = 6 + i * 16;
  header[entry] = header[entry + 1] = size;
  header.writeUInt16LE(1, entry + 4);
  header.writeUInt16LE(32, entry + 6);
  header.writeUInt32LE(frame.length, entry + 8);
  header.writeUInt32LE(offset, entry + 12);
  parts.push(frame);
  offset += frame.length;
}
await save('../favicon.ico', Buffer.concat(parts));
