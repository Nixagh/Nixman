// Generates assets/app-icon.png (1024x1024) without external dependencies.
// Run with: node scripts/make-icon.mjs
import { deflateSync } from "node:zlib";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SIZE = 1024;
const SS = 3; // supersampling factor
const MARGIN = 26;
const RADIUS = 210;

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const output = process.argv[2] ?? resolve(root, "assets/app-icon.png");

const arrowStart = { x: 318, y: 706 };
const arrowTip = { x: 706, y: 318 };
const arrowHeadA = { x: 446, y: 318 };
const arrowHeadB = { x: 706, y: 578 };
const ARROW_HALF_WIDTH = 40;
const GLOW_HALF_WIDTH = 62;

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function mix(colorA, colorB, t) {
  return [
    lerp(colorA[0], colorB[0], t),
    lerp(colorA[1], colorB[1], t),
    lerp(colorA[2], colorB[2], t),
  ];
}

function roundedRectSdf(x, y) {
  const half = SIZE / 2;
  const cx = half;
  const cy = half;
  const innerHalf = half - MARGIN - RADIUS;
  const dx = Math.abs(x - cx) - innerHalf;
  const dy = Math.abs(y - cy) - innerHalf;
  const ax = Math.max(dx, 0);
  const ay = Math.max(dy, 0);
  return Math.hypot(ax, ay) + Math.min(Math.max(dx, dy), 0) - RADIUS;
}

function segmentDistance(px, py, a, b) {
  const abx = b.x - a.x;
  const aby = b.y - a.y;
  const apx = px - a.x;
  const apy = py - a.y;
  const lengthSq = abx * abx + aby * aby;
  const t = lengthSq === 0 ? 0 : Math.min(1, Math.max(0, (apx * abx + apy * aby) / lengthSq));
  return Math.hypot(apx - abx * t, apy - aby * t);
}

function arrowDistance(x, y) {
  return Math.min(
    segmentDistance(x, y, arrowStart, arrowTip),
    segmentDistance(x, y, arrowTip, arrowHeadA),
    segmentDistance(x, y, arrowTip, arrowHeadB),
  );
}

function sample(x, y) {
  if (roundedRectSdf(x, y) > 0) {
    return [0, 0, 0, 0];
  }

  const diagonal = (x + y) / (SIZE * 2);
  let color = mix([18, 23, 32], [9, 11, 15], diagonal);

  const glowDistance = Math.hypot(x - 430, y - 390);
  const glow = Math.max(0, 1 - glowDistance / 560);
  color = mix(color, [54, 103, 214], glow * glow * 0.22);

  const dist = arrowDistance(x, y);
  if (dist <= GLOW_HALF_WIDTH) {
    const strength = Math.max(0, 1 - dist / GLOW_HALF_WIDTH);
    color = mix(color, [79, 140, 255], strength * 0.35);
  }
  if (dist <= ARROW_HALF_WIDTH) {
    const t = Math.min(1, Math.max(0, (x - 300) / 420));
    color = mix([79, 140, 255], [158, 206, 255], t);
  }

  const border = Math.abs(roundedRectSdf(x, y));
  if (border < 7) {
    const strength = 1 - border / 7;
    color = mix(color, [58, 67, 78], strength * 0.85);
  }

  const topLight = Math.max(0, 1 - (x + y) / 900);
  color = mix(color, [255, 255, 255], topLight * 0.03);

  return [Math.round(color[0]), Math.round(color[1]), Math.round(color[2]), 255];
}

function render() {
  const raw = Buffer.alloc((SIZE * 4 + 1) * SIZE);
  const samples = SS * SS;

  for (let y = 0; y < SIZE; y += 1) {
    const rowStart = y * (SIZE * 4 + 1);
    raw[rowStart] = 0;
    for (let x = 0; x < SIZE; x += 1) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let sy = 0; sy < SS; sy += 1) {
        for (let sx = 0; sx < SS; sx += 1) {
          const px = x + (sx + 0.5) / SS;
          const py = y + (sy + 0.5) / SS;
          const [sr, sg, sb, sa] = sample(px, py);
          r += sr * sa;
          g += sg * sa;
          b += sb * sa;
          a += sa;
        }
      }
      const offset = rowStart + 1 + x * 4;
      if (a === 0) {
        raw[offset] = 0;
        raw[offset + 1] = 0;
        raw[offset + 2] = 0;
        raw[offset + 3] = 0;
      } else {
        raw[offset] = Math.round(r / a);
        raw[offset + 1] = Math.round(g / a);
        raw[offset + 2] = Math.round(b / a);
        raw[offset + 3] = Math.round(a / samples);
      }
    }
  }
  return raw;
}

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const typeBuffer = Buffer.from(type, "ascii");
  const crcBuffer = Buffer.alloc(4);
  crcBuffer.writeUInt32BE(crc32(Buffer.concat([typeBuffer, data])));
  return Buffer.concat([length, typeBuffer, data, crcBuffer]);
}

function encodePng(raw) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(SIZE, 0);
  header.writeUInt32BE(SIZE, 4);
  header[8] = 8; // bit depth
  header[9] = 6; // RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const raw = render();
mkdirSync(dirname(output), { recursive: true });
writeFileSync(output, encodePng(raw));
console.log(`Wrote ${output} (${SIZE}x${SIZE})`);
