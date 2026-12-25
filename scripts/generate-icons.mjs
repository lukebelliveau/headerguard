/**
 * Zero-dependency programmatic PNG icon generator for HeaderGuard.
 * Minimal graphite squircle with crisp horizontal HTTP header key/value bars.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

const __dirname = dirname(fileURLToPath(import.meta.url));
const OUT_DIR = resolve(__dirname, '..', 'public', 'icons');
const SIZES = [16, 32, 48, 128];

const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC_TABLE[n] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makeChunk(type, data) {
  const typeBytes = Buffer.from(type, 'ascii');
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBytes, data])), 0);
  return Buffer.concat([len, typeBytes, data, crcBuf]);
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

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function blendPixel(buf, idx, r, g, b, a) {
  if (a <= 0) return;
  const alpha = clamp(a, 0, 1);
  const dstA = buf[idx + 3] / 255;
  const outA = alpha + dstA * (1 - alpha);
  if (outA <= 0) return;
  buf[idx] = Math.round((r * alpha + buf[idx] * dstA * (1 - alpha)) / outA);
  buf[idx + 1] = Math.round((g * alpha + buf[idx + 1] * dstA * (1 - alpha)) / outA);
  buf[idx + 2] = Math.round((b * alpha + buf[idx + 2] * dstA * (1 - alpha)) / outA);
  buf[idx + 3] = Math.round(outA * 255);
}

function sdRoundedBox(px, py, bx, by, r) {
  const qx = Math.abs(px) - bx + r;
  const qy = Math.abs(py) - by + r;
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
}

function renderIcon(size) {
  const rgba = Buffer.alloc(size * size * 4);
  const ss = 4;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let accR = 0;
      let accG = 0;
      let accB = 0;
      let accA = 0;

      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const px = ((x + (sx + 0.5) / ss) / size) * 2 - 1;
          const py = ((y + (sy + 0.5) / ss) / size) * 2 - 1;

          const bgDist = sdRoundedBox(px, py, 0.92, 0.92, 0.32);
          if (bgDist > 0) continue;

          // Neutral dark graphite (#18181b) with subtle 1px hairline rim (#3f3f46)
          let r = 24;
          let g = 24;
          let b = 27;
          if (bgDist > -0.06) {
            r = 63;
            g = 63;
            b = 70;
          }

          // Three crisp HTTP "Key : Value" horizontal bars
          const row1Key = sdRoundedBox(px + 0.34, py + 0.38, 0.22, 0.085, 0.05);
          const row1Val = sdRoundedBox(px - 0.24, py + 0.38, 0.30, 0.085, 0.05);

          const row2Key = sdRoundedBox(px + 0.30, py, 0.26, 0.085, 0.05);
          const row2Val = sdRoundedBox(px - 0.28, py, 0.24, 0.085, 0.05);

          const row3Key = sdRoundedBox(px + 0.38, py - 0.38, 0.18, 0.085, 0.05);
          const row3Val = sdRoundedBox(px - 0.18, py - 0.38, 0.36, 0.085, 0.05);

          if (row1Key <= 0) {
            // Calm blue key accent (#3b82f6)
            r = 59;
            g = 130;
            b = 246;
          } else if (row2Key <= 0 || row3Key <= 0) {
            // Crisp off-white (#f4f4f5)
            r = 244;
            g = 244;
            b = 245;
          } else if (row1Val <= 0 || row2Val <= 0 || row3Val <= 0) {
            // Muted zinc value bar (#a1a1aa)
            r = 161;
            g = 161;
            b = 170;
          }

          accR += r;
          accG += g;
          accB += b;
          accA += 1;
        }
      }

      const samples = ss * ss;
      const idx = (y * size + x) * 4;
      if (accA > 0) {
        blendPixel(rgba, idx, accR / accA, accG / accA, accB / accA, accA / samples);
      }
    }
  }

  return encodePng(size, size, rgba);
}

mkdirSync(OUT_DIR, { recursive: true });
for (const size of SIZES) {
  const png = renderIcon(size);
  const outPath = resolve(OUT_DIR, `icon${size}.png`);
  writeFileSync(outPath, png);
  console.log(`Generated ${outPath} (${png.length} bytes)`);
}
