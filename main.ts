// One Image: The Cat Is Innocent — make.fun entry.
// Draws a single 1024x1024 PNG with a hand-rolled rasterizer and PNG
// encoder (node:zlib only, no dependencies, no network, no clock, no
// unseeded randomness). Gag: a ginger cat sits bolt upright, perfectly
// calm, beside a birthday cake with one huge bite taken out of it —
// pink frosting smeared on its whisker, one candle still smoking.
// The cat did nothing. Obviously.
import { deflateSync } from "node:zlib";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const W = 1024;
const H = 1024;

type RGB = [number, number, number];

// ---------- tiny software rasterizer (RGBA buffer) ----------
const buf = new Uint8Array(W * H * 4);

function px(x: number, y: number, c: RGB, a = 255): void {
  const ix = Math.round(x);
  const iy = Math.round(y);
  if (ix < 0 || ix >= W || iy < 0 || iy >= H) return;
  const o = (iy * W + ix) * 4;
  buf[o] = c[0];
  buf[o + 1] = c[1];
  buf[o + 2] = c[2];
  buf[o + 3] = a;
}

function disc(cx: number, cy: number, r: number, c: RGB): void {
  const r2 = r * r;
  const x0 = Math.max(0, Math.floor(cx - r));
  const x1 = Math.min(W - 1, Math.ceil(cx + r));
  const y0 = Math.max(0, Math.floor(cy - r));
  const y1 = Math.min(H - 1, Math.ceil(cy + r));
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const dx = x + 0.5 - cx;
      const dy = y + 0.5 - cy;
      if (dx * dx + dy * dy <= r2) px(x, y, c);
    }
  }
}

function ellipse(cx: number, cy: number, rx: number, ry: number, c: RGB): void {
  const x0 = Math.max(0, Math.floor(cx - rx));
  const x1 = Math.min(W - 1, Math.ceil(cx + rx));
  const y0 = Math.max(0, Math.floor(cy - ry));
  const y1 = Math.min(H - 1, Math.ceil(cy + ry));
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const dx = (x + 0.5 - cx) / rx;
      const dy = (y + 0.5 - cy) / ry;
      if (dx * dx + dy * dy <= 1) px(x, y, c);
    }
  }
}

function rect(x0: number, y0: number, x1: number, y1: number, c: RGB): void {
  const xa = Math.max(0, Math.floor(Math.min(x0, x1)));
  const xb = Math.min(W - 1, Math.ceil(Math.max(x0, x1)));
  const ya = Math.max(0, Math.floor(Math.min(y0, y1)));
  const yb = Math.min(H - 1, Math.ceil(Math.max(y0, y1)));
  for (let y = ya; y <= yb; y++) {
    for (let x = xa; x <= xb; x++) px(x, y, c);
  }
}

// Filled polygon (scanline, even-odd).
function poly(pts: Array<[number, number]>, c: RGB): void {
  let minY = Infinity;
  let maxY = -Infinity;
  for (const [, y] of pts) {
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  const y0 = Math.max(0, Math.floor(minY));
  const y1 = Math.min(H - 1, Math.ceil(maxY));
  for (let y = y0; y <= y1; y++) {
    const yc = y + 0.5;
    const xs: number[] = [];
    for (let i = 0; i < pts.length; i++) {
      const [x1, y1p] = pts[i];
      const [x2, y2p] = pts[(i + 1) % pts.length];
      if ((y1p <= yc && y2p > yc) || (y2p <= yc && y1p > yc)) {
        xs.push(x1 + ((yc - y1p) * (x2 - x1)) / (y2p - y1p));
      }
    }
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const xa = Math.max(0, Math.floor(xs[k]));
      const xb = Math.min(W - 1, Math.ceil(xs[k + 1]));
      for (let x = xa; x <= xb; x++) px(x, y, c);
    }
  }
}

// Thick line stamped with discs (round caps).
function line(x0: number, y0: number, x1: number, y1: number, w: number, c: RGB): void {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const len = Math.hypot(dx, dy);
  const steps = Math.max(1, Math.ceil(len));
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    disc(x0 + dx * t, y0 + dy * t, w / 2, c);
  }
}

// Arc of a circle (used for the mouth and the smoke curl).
function arc(cx: number, cy: number, r: number, a0: number, a1: number, w: number, c: RGB): void {
  const steps = Math.max(8, Math.ceil(Math.abs(a1 - a0) * r));
  for (let i = 0; i <= steps; i++) {
    const a = a0 + ((a1 - a0) * i) / steps;
    disc(cx + Math.cos(a) * r, cy + Math.sin(a) * r, w / 2, c);
  }
}

// ---------- PNG encoder (RGBA, filter 0, zlib level 9) ----------
const CRC_TABLE: Uint32Array = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  const crcData = new Uint8Array(4 + data.length);
  crcData.set(out.subarray(4, 8 + data.length), 0);
  dv.setUint32(8 + data.length, crc32(crcData));
  return out;
}

function encodePng(): Uint8Array {
  const raw = new Uint8Array(H * (1 + W * 4));
  for (let y = 0; y < H; y++) {
    raw[y * (1 + W * 4)] = 0; // filter: none
    raw.set(buf.subarray(y * W * 4, (y + 1) * W * 4), y * (1 + W * 4) + 1);
  }
  const ihdr = new Uint8Array(13);
  const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, W);
  dv.setUint32(4, H);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const idat = deflateSync(raw, { level: 9 });
  const sig = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const parts = [sig, chunk("IHDR", ihdr), chunk("IDAT", idat), chunk("IEND", new Uint8Array(0))];
  const total = parts.reduce((s, p) => s + p.length, 0);
  const out = new Uint8Array(total);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

// ---------- palette ----------
const WALL: RGB = [251, 224, 178];
const FLOOR: RGB = [214, 138, 62];
const RUG: RGB = [178, 62, 48];
const RUG_IN: RGB = [205, 84, 60];
const OUTLINE: RGB = [74, 38, 18];
const GINGER: RGB = [240, 138, 36];
const GINGER_DARK: RGB = [214, 110, 20];
const CREAM: RGB = [251, 232, 200];
const PINK: RGB = [245, 163, 163];
const NOSE: RGB = [232, 110, 130];
const EYE_WHITE: RGB = [255, 255, 255];
const PUPIL: RGB = [46, 26, 14];
const FROST: RGB = [255, 246, 224];
const FROST_PINK: RGB = [247, 141, 167];
const CAKE: RGB = [247, 141, 167];
const CAKE_DARK: RGB = [222, 104, 138];
const CRUMB: RGB = [122, 74, 38];
const PLATE: RGB = [255, 255, 255];
const SMOKE: RGB = [120, 110, 105];
const CANDLE: RGB = [255, 255, 255];

// ---------- scene: wall, floor, rug ----------
function drawScene(): void {
  rect(0, 0, W, 760, WALL);
  rect(0, 760, W, H, FLOOR);
  rect(0, 748, W, 760, [190, 110, 45]); // baseboard
  // soft sun patch on the wall, upper left
  disc(180, 150, 130, [252, 233, 196]);
  disc(180, 150, 95, [253, 238, 210]);
  // rug under cat + cake
  ellipse(540, 905, 470, 105, RUG);
  ellipse(540, 905, 420, 82, RUG_IN);
}

// ---------- the cat: huge, upright, far too calm ----------
function drawCat(): void {
  // tail curled around the right side of the body
  line(660, 880, 730, 900, 46, GINGER_DARK);
  line(730, 900, 760, 850, 46, GINGER_DARK);
  line(660, 880, 730, 900, 34, GINGER);
  line(730, 900, 760, 850, 34, GINGER);
  disc(760, 845, 24, GINGER);
  // tail stripes
  line(700, 872, 716, 906, 10, GINGER_DARK);
  line(736, 884, 748, 918, 10, GINGER_DARK);

  // body: sitting upright, big rounded mass
  ellipse(430, 800, 268, 200, OUTLINE);
  ellipse(430, 800, 258, 190, GINGER);
  // cream chest / belly
  ellipse(430, 830, 150, 150, CREAM);
  // body stripes (subtle, low on the sides)
  line(210, 760, 260, 800, 12, GINGER_DARK);
  line(600, 760, 550, 800, 12, GINGER_DARK);

  // ears (behind head) — tall and upright so they read at thumbnail
  poly([[150, 235], [272, 58], [382, 232]], OUTLINE);
  poly([[162, 222], [274, 76], [366, 220]], GINGER);
  poly([[212, 205], [276, 118], [332, 208]], PINK);
  poly([[660, 235], [538, 58], [428, 232]], OUTLINE);
  poly([[648, 222], [536, 76], [444, 220]], GINGER);
  poly([[598, 205], [534, 118], [478, 208]], PINK);

  // head: 580 px wide = 57% of the frame (Pola 85 face floor)
  disc(430, 400, 296, OUTLINE);
  disc(430, 400, 288, GINGER);
  // forehead stripes
  line(380, 140, 372, 190, 14, GINGER_DARK);
  line(430, 132, 430, 186, 14, GINGER_DARK);
  line(480, 140, 488, 190, 14, GINGER_DARK);
  // cheek ruffs
  ellipse(180, 470, 62, 46, GINGER);
  ellipse(680, 470, 62, 46, GINGER);

  // eyes: wide, round, staring just past the viewer (too innocent)
  disc(330, 392, 56, EYE_WHITE);
  disc(530, 392, 56, EYE_WHITE);
  disc(330, 392, 52, OUTLINE);
  disc(530, 392, 52, OUTLINE);
  disc(330, 392, 46, EYE_WHITE);
  disc(530, 392, 46, EYE_WHITE);
  disc(342, 396, 24, PUPIL);
  disc(542, 396, 24, PUPIL);
  disc(334, 384, 9, EYE_WHITE);
  disc(534, 384, 9, EYE_WHITE);
  // raised "who, me?" brow lines
  line(282, 318, 372, 306, 8, OUTLINE);
  line(578, 318, 488, 306, 8, OUTLINE);

  // nose + tiny mouth
  poly([[406, 486], [454, 486], [430, 516]], NOSE);
  arc(430, 512, 26, Math.PI * 0.15, Math.PI * 0.85, 7, OUTLINE);

  // whiskers
  line(180, 500, 300, 512, 5, OUTLINE);
  line(182, 536, 302, 528, 5, OUTLINE);
  line(680, 500, 560, 512, 5, OUTLINE);
  line(678, 536, 558, 528, 5, OUTLINE);

  // THE GIVEAWAY ON THE CAT: pink frosting smeared on its left whisker
  // and a dab on the cheek — the bite's fingerprints.
  disc(566, 524, 22, FROST);
  disc(584, 512, 14, FROST_PINK);
  disc(552, 538, 10, FROST_PINK);
  disc(250, 560, 12, FROST_PINK);

  // front paws, pressed together primly at the base of the chest
  ellipse(372, 930, 62, 42, OUTLINE);
  ellipse(488, 930, 62, 42, OUTLINE);
  ellipse(372, 930, 54, 34, CREAM);
  ellipse(488, 930, 54, 34, CREAM);
  line(352, 918, 352, 946, 5, GINGER_DARK);
  line(372, 916, 372, 948, 5, GINGER_DARK);
  line(392, 918, 392, 946, 5, GINGER_DARK);
  line(468, 918, 468, 946, 5, GINGER_DARK);
  line(488, 916, 488, 948, 5, GINGER_DARK);
  line(508, 918, 508, 946, 5, GINGER_DARK);
}

// ---------- the evidence: birthday cake, one huge bite taken ----------
function drawCake(): void {
  // shadow under the plate
  ellipse(855, 880, 155, 30, [150, 80, 30]);
  // plate
  ellipse(855, 870, 152, 36, OUTLINE);
  ellipse(855, 868, 144, 30, PLATE);
  ellipse(855, 864, 144, 26, [235, 235, 235]);

  // cake body (bigger now: the bite is the whole joke, it must read)
  rect(760, 660, 950, 864, OUTLINE);
  rect(766, 666, 944, 858, CAKE);
  // cake side shading + sprinkles
  rect(766, 666, 786, 858, CAKE_DARK);
  disc(820, 750, 7, FROST);
  disc(860, 800, 7, FROST);
  disc(900, 730, 7, FROST);
  disc(840, 710, 6, [255, 220, 60]);
  disc(890, 820, 6, [255, 220, 60]);

  // frosting top
  ellipse(855, 666, 95, 32, OUTLINE);
  ellipse(855, 664, 89, 26, FROST);
  // frosting drips down the front
  disc(786, 682, 12, FROST);
  disc(820, 688, 14, FROST);
  disc(872, 684, 12, FROST);
  disc(920, 680, 11, FROST);

  // THE BITE: a huge semicircular chunk missing from the cake's right
  // side — brown sponge crescent lining a wall-coloured notch carved
  // out of the pink. One bite, unmistakable, no second clue.
  // (Order matters: brown first, wall disc carves the notch through it,
  // leaving a sponge crescent on the bite's inner edge.)
  disc(906, 748, 48, CRUMB);
  disc(906, 748, 36, [150, 92, 48]);
  disc(965, 748, 52, WALL);
  arc(906, 748, 48, Math.PI * 0.5, Math.PI * 1.5, 6, OUTLINE);
  disc(902, 726, 6, CRUMB);
  disc(904, 770, 5, CRUMB);

  // crumbs on the plate — the bite's debris
  disc(782, 854, 8, CRUMB);
  disc(806, 860, 6, CRUMB);
  disc(700, 920, 7, CRUMB);

  // candle: leaning, striped, flame OUT — only a thin smoke curl left
  // (candle base sits in the frosting at the left of the cake top)
  const cx = 812;
  const cy = 616;
  line(cx - 4, cy + 44, cx + 18, cy - 34, 22, OUTLINE);
  line(cx - 4, cy + 44, cx + 18, cy - 34, 16, CANDLE);
  // pink stripes on the candle
  line(cx - 2, cy + 26, cx + 6, cy + 6, 16, FROST_PINK);
  line(cx + 4, cy - 2, cx + 12, cy - 22, 16, FROST_PINK);
  // wick
  line(cx + 18, cy - 34, cx + 24, cy - 48, 5, PUPIL);
  // smoke: a fading dotted curl rising from the wick
  disc(840, 546, 12, SMOKE);
  disc(854, 516, 10, SMOKE);
  disc(846, 486, 9, SMOKE);
  disc(858, 458, 7, SMOKE);
  disc(850, 434, 5, SMOKE);
}

// ---------- main ----------
function main(): void {
  drawScene();
  drawCat();
  drawCake();
  const png = encodePng();
  const outDir = process.env.MAKEFUN_OUTPUT_DIR || "/output";
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, "entry.png"), png);
}

main();

