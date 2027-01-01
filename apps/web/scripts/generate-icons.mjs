// Generate real PNG/ICO favicons at build time (no binary blobs in git,
// no extra deps). Design: black rounded square, white+mint twin-blade V,
// matching favicon.svg. Google Search wants a square raster favicon
// larger than 48x48 (96x96 = 2x48 also satisfies the old multiple-of-48
// rule; SVG is not in Google's supported format list, so the homepage
// declares ICO/PNG only). Apple touch icons must be PNG, not SVG.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const dist = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist');
fs.mkdirSync(dist, { recursive: true });

const BLACK = [5, 5, 6, 255];
const WHITE = [255, 255, 255, 255];
const MINT = [0, 229, 160, 255];
const CLEAR = [0, 0, 0, 0];

// Polygons in a 64x64 design space (same geometry as favicon.svg).
const LEFT = [[13, 14], [27.2, 14], [32, 34.5], [28.6, 43.5]];
const RIGHT = [[51, 14], [39.5, 14], [32, 34.5], [35.4, 43.5]];
const DIAMOND = [[32, 39.2], [34.6, 43.5], [32, 47.8], [29.4, 43.5]];

function inPolygon(x, y, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

function pixelAt(u, v, scale) {
  // u,v in 0..64 design space; scale<1 pads the mark (maskable safe zone).
  const x = 32 + (u - 32) / scale;
  const y = 32 + (v - 32) / scale;
  // Rounded-square background (full-bleed for maskable: scale<1 keeps bg).
  const r = 12;
  const dx = Math.max(Math.abs(u - 32) - (32 - r), 0);
  const dy = Math.max(Math.abs(v - 32) - (32 - r), 0);
  const inBg = scale < 1 ? true : dx * dx + dy * dy <= r * r;
  if (!inBg) return CLEAR;
  if (inPolygon(x, y, DIAMOND)) return MINT;
  if (inPolygon(x, y, LEFT)) return WHITE;
  if (inPolygon(x, y, RIGHT)) return MINT;
  return BLACK;
}

function render(size, scale = 1) {
  const SS = 4; // supersample for clean edges
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let row = 0; row < size; row++) {
    raw[row * (size * 4 + 1)] = 0; // filter: none
    for (let col = 0; col < size; col++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const u = ((col + (sx + 0.5) / SS) / size) * 64;
          const v = ((row + (sy + 0.5) / SS) / size) * 64;
          const [pr, pg, pb, pa] = pixelAt(u, v, scale);
          r += pr * pa; g += pg * pa; b += pb * pa; a += pa;
        }
      }
      const o = row * (size * 4 + 1) + 1 + col * 4;
      const n = SS * SS;
      raw[o] = a ? Math.round(r / a) : 0;
      raw[o + 1] = a ? Math.round(g / a) : 0;
      raw[o + 2] = a ? Math.round(b / a) : 0;
      raw[o + 3] = Math.round(a / n);
    }
  }
  return raw;
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const byte of buf) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
function png(size, scale = 1) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(render(size, scale), { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}
function ico(sizes) {
  const images = sizes.map((s) => png(s));
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2); // icon
  header.writeUInt16LE(sizes.length, 4);
  let offset = 6 + sizes.length * 16;
  const entries = sizes.map((s, i) => {
    const e = Buffer.alloc(16);
    e[0] = s >= 256 ? 0 : s;
    e[1] = s >= 256 ? 0 : s;
    e.writeUInt16LE(1, 4); // planes
    e.writeUInt16LE(32, 6); // bpp
    e.writeUInt32LE(images[i].length, 8);
    e.writeUInt32LE(offset, 12);
    offset += images[i].length;
    return e;
  });
  return Buffer.concat([header, ...entries, ...images]);
}

const files = {
  'favicon.ico': ico([16, 32, 48]),
  'favicon-16x16.png': png(16),
  'favicon-32x32.png': png(32),
  'favicon-48x48.png': png(48),
  'favicon-96x96.png': png(96),
  'apple-touch-icon.png': png(180),
  'icon-192.png': png(192),
  'icon-512.png': png(512),
  'icon-maskable-512.png': png(512, 0.78),
};
for (const [name, data] of Object.entries(files)) {
  fs.writeFileSync(path.join(dist, name), data);
  console.log(`icon ${name} ${data.length} bytes`);
}
