import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const outDir = path.join(process.cwd(), 'icons');
fs.mkdirSync(outDir, { recursive: true });

// Precompute CRC32 table
const crcTable = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  }
  crcTable[n] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makeChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodePNG(width, height, rgba) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    sig,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', idat),
    makeChunk('IEND', Buffer.alloc(0)),
  ]);
}

function renderLabIcon(size, maskable = false) {
  const buf = Buffer.alloc(size * size * 4);
  const bg = [5, 8, 10, 255];      // #05080a
  const panel = [11, 19, 23, 255]; // #0b1317
  const line = [28, 48, 56, 255];  // #1c3038
  const green = [77, 255, 154, 255]; // #4dff9a
  const amber = [255, 178, 31, 255]; // #ffb21f
  const cyan = [61, 217, 255, 255];  // #3dd9ff

  const pad = maskable ? 0.16 : 0.08;
  const p0 = Math.round(size * pad);
  const p1 = Math.round(size * (1 - pad));
  const innerW = p1 - p0;
  const stroke = Math.max(2, Math.round(size * 0.025));

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let col = bg;

      // Subtle background grid
      if (x % Math.max(12, Math.round(size / 12)) === 0 || y % Math.max(12, Math.round(size / 12)) === 0) {
        col = [10, 22, 22, 255];
      }

      // Inner control frame
      if (x >= p0 && x < p1 && y >= p0 && y < p1) {
        col = panel;

        // Hazard top strip inside frame
        const hazH = Math.max(6, Math.round(innerW * 0.085));
        if (y >= p0 && y < p0 + hazH) {
          const stripe = Math.floor((x + y) / Math.max(6, Math.round(size * 0.045))) % 2;
          col = stripe === 0 ? amber : [17, 17, 17, 255];
        }

        // Outer hairline border
        const onBorder =
          x < p0 + stroke ||
          x >= p1 - stroke ||
          y < p0 + stroke ||
          y >= p1 - stroke;
        if (onBorder) {
          col = line;
        }

        // Geometric "L" + production frame emblem centered in safe area
        const nx = (x - p0) / innerW;
        const ny = (y - p0) / innerW;

        // Corner reticle brackets in emerald green
        const bLen = 0.16;
        const bTh = 0.032;
        const inReticle =
          (nx > 0.14 && nx < 0.14 + bLen && ny > 0.22 && ny < 0.22 + bTh) ||
          (nx > 0.14 && nx < 0.14 + bTh && ny > 0.22 && ny < 0.22 + bLen) ||
          (nx > 0.86 - bLen && nx < 0.86 && ny > 0.84 - bTh && ny < 0.84) ||
          (nx > 0.86 - bTh && nx < 0.86 && ny > 0.84 - bLen && ny < 0.84);
        if (inReticle) col = green;

        // Bold "L" glyph (The Lab)
        const inL =
          (nx >= 0.26 && nx <= 0.37 && ny >= 0.30 && ny <= 0.76) ||
          (nx >= 0.26 && nx <= 0.62 && ny >= 0.66 && ny <= 0.76);
        if (inL) col = green;

        // 4 sector progress bars on right side
        const barX0 = 0.48;
        const bars = [
          { y0: 0.31, y1: 0.37, x1: 0.76, c: green },
          { y0: 0.41, y1: 0.47, x1: 0.72, c: cyan },
          { y0: 0.51, y1: 0.57, x1: 0.68, c: amber },
        ];
        for (const b of bars) {
          if (nx >= barX0 && nx <= b.x1 && ny >= b.y0 && ny <= b.y1) {
            col = b.c;
          }
        }
      }

      const idx = (y * size + x) * 4;
      buf[idx] = col[0];
      buf[idx + 1] = col[1];
      buf[idx + 2] = col[2];
      buf[idx + 3] = col[3];
    }
  }
  return encodePNG(size, size, buf);
}

const specs = [
  { name: 'pwa-192x192.png', size: 192, maskable: false },
  { name: 'pwa-512x512.png', size: 512, maskable: false },
  { name: 'pwa-maskable-512x512.png', size: 512, maskable: true },
  { name: 'apple-touch-icon.png', size: 180, maskable: false },
];

for (const spec of specs) {
  const png = renderLabIcon(spec.size, spec.maskable);
  fs.writeFileSync(path.join(outDir, spec.name), png);
}

console.log(`Generated ${specs.length} PWA PNG icons in icons/.`);
