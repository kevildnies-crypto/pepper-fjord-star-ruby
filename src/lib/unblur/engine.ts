/** On-device photo restoration. Luma is processed; color comes back through YCbCr. */

export const MAX_EDGE = 1200;

export type RestoreMode = "focus" | "shake" | "crisp";

export type RestoreSettings = {
  mode: RestoreMode;
  /** Soft-focus radius in pixels. */
  radius: number;
  /** 0–1 blend toward the restored luma. */
  restore: number;
  /** 0–1 grain control. Higher smooths noise before sharpening. */
  quiet: number;
  /** Camera-streak length in pixels. */
  shake: number;
  /** Streak direction in degrees, 0 = horizontal. */
  angle: number;
  /** 0–1 broad local contrast. */
  pop: number;
};

export const DEFAULT_SETTINGS: RestoreSettings = {
  mode: "crisp",
  radius: 1.8,
  restore: 0.58,
  quiet: 0.26,
  shake: 14,
  angle: 0,
  pop: 0.24,
};

export type ProgressFn = (fraction: number) => void;

const RELAX = 1;

export function restoreRgba(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  settings: RestoreSettings,
  onProgress?: ProgressFn,
): Uint8ClampedArray {
  const n = width * height;
  if (rgba.length < n * 4) {
    throw new Error("Photo data does not match its size.");
  }

  const y = new Float32Array(n);
  const cb = new Float32Array(n);
  const cr = new Float32Array(n);
  for (let p = 0, i = 0; p < n; p++, i += 4) {
    const r = rgba[i]!;
    const g = rgba[i + 1]!;
    const b = rgba[i + 2]!;
    y[p] = 0.299 * r + 0.587 * g + 0.114 * b;
    cb[p] = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
    cr[p] = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
  }

  onProgress?.(0.08);
  const next = enhanceLuma(y, width, height, settings, onProgress);

  const out = new Uint8ClampedArray(rgba.length);
  for (let p = 0, i = 0; p < n; p++, i += 4) {
    const yy = next[p]!;
    const cB = cb[p]!;
    const cR = cr[p]!;
    out[i] = yy + 1.402 * (cR - 128);
    out[i + 1] = yy - 0.344136 * (cB - 128) - 0.714136 * (cR - 128);
    out[i + 2] = yy + 1.772 * (cB - 128);
    out[i + 3] = rgba[i + 3]!;
  }
  onProgress?.(1);
  return out;
}

export function suggestSettings(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
): RestoreSettings {
  const { variance } = blurScore(rgba, width, height);
  // Laplacian energy on a ~280px luma. Sharp detail sits well above ~160;
  // heavy softness falls under ~40. Thresholds checked against the sample photos.
  if (variance < 40) {
    return {
      ...DEFAULT_SETTINGS,
      mode: "focus",
      radius: 3.1,
      restore: 0.84,
      quiet: 0.32,
      pop: 0.16,
    };
  }
  if (variance < 95) {
    return {
      ...DEFAULT_SETTINGS,
      mode: "focus",
      radius: 2,
      restore: 0.76,
      quiet: 0.26,
      pop: 0.22,
    };
  }
  if (variance < 170) {
    return {
      ...DEFAULT_SETTINGS,
      mode: "focus",
      radius: 1.3,
      restore: 0.62,
      quiet: 0.2,
      pop: 0.28,
    };
  }
  return {
    ...DEFAULT_SETTINGS,
    mode: "crisp",
    restore: 0.6,
    quiet: 0.22,
    pop: 0.26,
  };
}

export function blurScore(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
): { variance: number; ratio: number } {
  const small = downsampleLuma(rgba, width, height, 280);
  const variance = laplacianVariance(small.y, small.w, small.h);
  const softer = gaussianBlur(small.y, small.w, small.h, 1.25);
  const after = laplacianVariance(softer, small.w, small.h);
  const ratio = after / (variance + 1e-6);
  return { variance, ratio };
}

/** Test/helper: blur an image with the same focus kernel the restorer inverts. */
export function blurRgbaGaussian(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  sigma: number,
): Uint8ClampedArray {
  return blurChannels(rgba, width, height, (ch) => gaussianBlur(ch, width, height, sigma));
}

/** Test/helper: straight camera streak. */
export function blurRgbaMotion(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  length: number,
  angle: number,
): Uint8ClampedArray {
  return blurChannels(rgba, width, height, (ch) => motionBlur(ch, width, height, length, angle));
}

function blurChannels(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  blur: (channel: Float32Array) => Float32Array,
): Uint8ClampedArray {
  const n = width * height;
  const channels = [new Float32Array(n), new Float32Array(n), new Float32Array(n)];
  for (let p = 0, i = 0; p < n; p++, i += 4) {
    channels[0]![p] = rgba[i]!;
    channels[1]![p] = rgba[i + 1]!;
    channels[2]![p] = rgba[i + 2]!;
  }
  const blurred = channels.map((channel) => blur(channel));
  const out = new Uint8ClampedArray(rgba.length);
  for (let p = 0, i = 0; p < n; p++, i += 4) {
    out[i] = blurred[0]![p]!;
    out[i + 1] = blurred[1]![p]!;
    out[i + 2] = blurred[2]![p]!;
    out[i + 3] = rgba[i + 3] ?? 255;
  }
  return out;
}

function enhanceLuma(
  y: Float32Array,
  width: number,
  height: number,
  settings: RestoreSettings,
  onProgress?: ProgressFn,
): Float32Array {
  let next = y;
  if (settings.mode === "crisp") {
    next = crisp(y, width, height, settings);
    onProgress?.(0.72);
  } else if (settings.restore >= 0.02) {
    const blur =
      settings.mode === "shake"
        ? (buf: Float32Array) => motionBlur(buf, width, height, settings.shake, settings.angle)
        : (buf: Float32Array) => gaussianBlur(buf, width, height, Math.max(0.6, settings.radius));
    next = deconvolve(y, width, height, blur, settings, onProgress);
  }

  if (settings.pop >= 0.03) {
    next = localContrast(next, width, height, settings.pop);
  }
  return limitChange(y, next);
}

function crisp(
  y: Float32Array,
  width: number,
  height: number,
  settings: RestoreSettings,
): Float32Array {
  const source =
    settings.quiet > 0.04 ? gaussianBlur(y, width, height, 0.45 + settings.quiet * 1.15) : y;
  const soft = gaussianBlur(source, width, height, 1.05);
  const amount = 0.35 + settings.restore * 1.85;
  const out = new Float32Array(y.length);
  for (let i = 0; i < y.length; i++) {
    const base = source[i]!;
    out[i] = base + (base - soft[i]!) * amount;
  }
  return out;
}

function deconvolve(
  y: Float32Array,
  width: number,
  height: number,
  blur: (buf: Float32Array) => Float32Array,
  settings: RestoreSettings,
  onProgress?: ProgressFn,
): Float32Array {
  const observed =
    settings.quiet > 0.04 ? gaussianBlur(y, width, height, 0.35 + settings.quiet * 1.35) : y;
  const budget = iterationCount(settings);
  const heavy =
    Math.min(width, height) >= 360 &&
    (settings.mode === "shake" ? settings.shake >= 6 : settings.radius >= 1.2);
  const estimate = heavy
    ? coarseStart(observed, width, height, settings, budget, onProgress)
    : observed.slice();
  const fineCount = heavy ? Math.max(3, Math.round(budget * 0.45)) : budget;
  richardsonLucy(observed, blur, fineCount, estimate, (step, total) => {
    onProgress?.(0.45 + (0.4 * (step + 1)) / total);
  });

  const mix = settings.restore;
  const mixed = new Float32Array(y.length);
  for (let i = 0; i < y.length; i++) {
    mixed[i] = y[i]! + (estimate[i]! - y[i]!) * mix;
  }
  return mixed;
}

function coarseStart(
  observed: Float32Array,
  width: number,
  height: number,
  settings: RestoreSettings,
  budget: number,
  onProgress?: ProgressFn,
): Float32Array {
  if (Math.min(width, height) < 360) return observed.slice();
  const heavy = settings.mode === "shake" ? settings.shake >= 6 : settings.radius >= 1.2;
  if (!heavy) return observed.slice();

  const hw = width >> 1;
  const hh = height >> 1;
  if (hw < 24 || hh < 24) return observed.slice();
  const small = downsample2(observed, width, height);
  const coarseBlur =
    settings.mode === "shake"
      ? (buf: Float32Array) =>
          motionBlur(buf, hw, hh, Math.max(2, settings.shake * 0.5), settings.angle)
      : (buf: Float32Array) =>
          gaussianBlur(buf, hw, hh, Math.max(0.45, settings.radius * 0.5));
  const coarseIters = clampInt(Math.round(budget * 0.75), 4, 8);
  const estimate = small.slice();
  richardsonLucy(small, coarseBlur, coarseIters, estimate, (step, total) => {
    onProgress?.(0.12 + (0.28 * (step + 1)) / total);
  });
  return upsample2(estimate, hw, hh, width, height);
}

function richardsonLucy(
  observed: Float32Array,
  blur: (buf: Float32Array) => Float32Array,
  iterations: number,
  estimate: Float32Array,
  onStep?: (step: number, total: number) => void,
) {
  const ratio = new Float32Array(observed.length);
  const eps = 0.65;
  for (let k = 0; k < iterations; k++) {
    const reblur = blur(estimate);
    for (let i = 0; i < estimate.length; i++) {
      ratio[i] = observed[i]! / (reblur[i]! + eps);
    }
    const correction = blur(ratio);
    for (let i = 0; i < estimate.length; i++) {
      const boosted = estimate[i]! * correction[i]!;
      const stepped = estimate[i]! + (boosted - estimate[i]!) * RELAX;
      estimate[i] = stepped < 0 ? 0 : stepped > 255 ? 255 : stepped;
    }
    onStep?.(k, iterations);
  }
}

function downsample2(src: Float32Array, width: number, height: number): Float32Array {
  const dw = width >> 1;
  const dh = height >> 1;
  const out = new Float32Array(dw * dh);
  for (let y = 0; y < dh; y++) {
    const row = y * dw;
    const sy = y * 2 * width;
    for (let x = 0; x < dw; x++) {
      const i = sy + x * 2;
      out[row + x] = (src[i]! + src[i + 1]! + src[i + width]! + src[i + width + 1]!) * 0.25;
    }
  }
  return out;
}

function upsample2(
  src: Float32Array,
  sw: number,
  sh: number,
  dw: number,
  dh: number,
): Float32Array {
  const out = new Float32Array(dw * dh);
  for (let y = 0; y < dh; y++) {
    const fy = ((y + 0.5) * sh) / dh - 0.5;
    const y0 = fy <= 0 ? 0 : Math.min(sh - 1, fy | 0);
    const y1 = Math.min(sh - 1, y0 + 1);
    const ty = fy <= 0 ? 0 : fy - y0;
    const row0 = y0 * sw;
    const row1 = y1 * sw;
    const dest = y * dw;
    for (let x = 0; x < dw; x++) {
      const fx = ((x + 0.5) * sw) / dw - 0.5;
      const x0 = fx <= 0 ? 0 : Math.min(sw - 1, fx | 0);
      const x1 = Math.min(sw - 1, x0 + 1);
      const tx = fx <= 0 ? 0 : fx - x0;
      const a = src[row0 + x0]! * (1 - tx) + src[row0 + x1]! * tx;
      const b = src[row1 + x0]! * (1 - tx) + src[row1 + x1]! * tx;
      out[dest + x] = a * (1 - ty) + b * ty;
    }
  }
  return out;
}

function iterationCount(settings: RestoreSettings): number {
  if (settings.mode === "shake") {
    const base = 4 + settings.shake / 6;
    return clampInt(Math.round(base * (1 - settings.quiet * 0.2)), 4, 10);
  }
  const base = 4 + Math.max(0.6, settings.radius) * 2.4;
  return clampInt(Math.round(base * (1 - settings.quiet * 0.15)), 4, 14);
}

function localContrast(
  y: Float32Array,
  width: number,
  height: number,
  amount: number,
): Float32Array {
  const radius = clampInt(Math.round(6 + amount * 16), 2, 28);
  const base = boxBlur2D(y, width, height, radius);
  const gain = 0.45 + amount * 1.05;
  const out = new Float32Array(y.length);
  for (let i = 0; i < y.length; i++) {
    const v = y[i]! + (y[i]! - base[i]!) * gain;
    out[i] = v < 0 ? 0 : v > 255 ? 255 : v;
  }
  return out;
}

function limitChange(base: Float32Array, next: Float32Array): Float32Array {
  const n = base.length;
  let maxAbs = 0;
  for (let i = 0; i < n; i++) {
    const d = Math.abs(next[i]! - base[i]!);
    if (d > maxAbs) maxAbs = d;
  }
  if (maxAbs < 1.5) {
    return clampBuffer(next);
  }

  const hist = new Uint32Array(256);
  for (let i = 0; i < n; i++) {
    const d = Math.abs(next[i]! - base[i]!);
    hist[Math.min(255, (d / maxAbs) * 255) | 0]!++;
  }
  const cutoff = Math.floor(n * 0.992);
  let seen = 0;
  let limitBin = 255;
  for (let b = 0; b < 256; b++) {
    seen += hist[b]!;
    if (seen >= cutoff) {
      limitBin = b;
      break;
    }
  }
  const cap = Math.max(12, (limitBin / 255) * maxAbs * 1.45);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let d = next[i]! - base[i]!;
    if (d > cap) d = cap;
    else if (d < -cap) d = -cap;
    const v = base[i]! + d;
    out[i] = v < 0 ? 0 : v > 255 ? 255 : v;
  }
  return out;
}

function clampBuffer(buf: Float32Array): Float32Array {
  const out = new Float32Array(buf.length);
  for (let i = 0; i < buf.length; i++) {
    const v = buf[i]!;
    out[i] = v < 0 ? 0 : v > 255 ? 255 : v;
  }
  return out;
}

function gaussianBlur(src: Float32Array, width: number, height: number, sigma: number): Float32Array {
  const s = Math.max(0.2, sigma);
  if (s <= 2.15) return exactGaussian(src, width, height, s);
  return fastGaussian(src, width, height, s);
}

const exactKernels = new Map<number, Float32Array>();

function exactGaussian(
  src: Float32Array,
  width: number,
  height: number,
  sigma: number,
): Float32Array {
  const key = Math.round(sigma * 50);
  let kernel = exactKernels.get(key);
  if (!kernel) {
    const s = key / 50;
    const radius = Math.min(16, Math.max(1, Math.ceil(s * 3)));
    kernel = new Float32Array(radius * 2 + 1);
    const denom = 2 * s * s;
    let sum = 0;
    for (let i = -radius; i <= radius; i++) {
      const v = Math.exp(-(i * i) / denom);
      kernel[i + radius] = v;
      sum += v;
    }
    for (let i = 0; i < kernel.length; i++) kernel[i] = kernel[i]! / sum;
    exactKernels.set(key, kernel);
  }
  const horizontal = convolve(src, width, height, kernel, "h");
  return convolve(horizontal, width, height, kernel, "v");
}

function convolve(
  src: Float32Array,
  width: number,
  height: number,
  kernel: Float32Array,
  axis: "h" | "v",
): Float32Array {
  if (axis === "v") {
    const transposed = transpose(src, width, height);
    const blurred = convolve(transposed, height, width, kernel, "h");
    return transpose(blurred, height, width);
  }
  const radius = (kernel.length - 1) >> 1;
  const dst = new Float32Array(src.length);
  const xMid = Math.max(radius, 0);
  const xEnd = Math.max(xMid, width - radius);
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < xMid && x < width; x++) dst[row + x] = dotClamp(src, row, x, width, kernel, radius);
    for (let x = xMid; x < xEnd; x++) {
      let acc = 0;
      const base = row + x;
      for (let k = -radius; k <= radius; k++) acc += src[base + k]! * kernel[k + radius]!;
      dst[base] = acc;
    }
    for (let x = xEnd; x < width; x++) dst[row + x] = dotClamp(src, row, x, width, kernel, radius);
  }
  return dst;
}

function dotClamp(
  src: Float32Array,
  row: number,
  x: number,
  width: number,
  kernel: Float32Array,
  radius: number,
): number {
  let acc = 0;
  for (let k = -radius; k <= radius; k++) {
    let xx = x + k;
    if (xx < 0) xx = 0;
    else if (xx >= width) xx = width - 1;
    acc += src[row + xx]! * kernel[k + radius]!;
  }
  return acc;
}

function transpose(src: Float32Array, width: number, height: number): Float32Array {
  const out = new Float32Array(src.length);
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) out[x * height + y] = src[row + x]!;
  }
  return out;
}

const boxPlans = new Map<number, number[]>();

function fastGaussian(
  src: Float32Array,
  width: number,
  height: number,
  sigma: number,
): Float32Array {
  const key = Math.round(sigma * 20);
  let plan = boxPlans.get(key);
  if (!plan) {
    plan = boxesForGaussian(key / 20, 3);
    boxPlans.set(key, plan);
  }
  let cur = src;
  for (const size of plan) {
    const radius = (size - 1) >> 1;
    if (radius < 1) continue;
    cur = boxBlur2D(cur, width, height, radius);
  }
  return cur === src ? src.slice() : cur;
}

/** Three-box Gaussian approximation (Kutskir). Widths are odd. */
function boxesForGaussian(sigma: number, n: number): number[] {
  const wIdeal = Math.sqrt((12 * sigma * sigma) / n + 1);
  let wl = Math.floor(wIdeal);
  if (wl % 2 === 0) wl -= 1;
  if (wl < 1) wl = 1;
  const wu = wl + 2;
  const mIdeal =
    (12 * sigma * sigma - n * wl * wl - 4 * n * wl - 3 * n) / (-4 * wl - 4);
  const m = clampInt(Math.round(mIdeal), 0, n);
  const sizes: number[] = [];
  for (let i = 0; i < n; i++) sizes.push(i < m ? wl : wu);
  return sizes;
}

function boxBlur2D(
  src: Float32Array,
  width: number,
  height: number,
  radius: number,
): Float32Array {
  return blur1D(blur1D(src, width, height, radius, "h"), width, height, radius, "v");
}

function blur1D(
  src: Float32Array,
  width: number,
  height: number,
  radius: number,
  axis: "h" | "v",
): Float32Array {
  if (radius < 1) return src.slice();
  if (axis === "v") {
    const transposed = transpose(src, width, height);
    const blurred = blur1D(transposed, height, width, radius, "h");
    return transpose(blurred, height, width);
  }
  const dst = new Float32Array(src.length);
  const win = radius * 2 + 1;
  const inv = 1 / win;
  for (let y = 0; y < height; y++) {
    const row = y * width;
    let acc = 0;
    for (let i = -radius; i <= radius; i++) {
      const x = i < 0 ? 0 : i >= width ? width - 1 : i;
      acc += src[row + x]!;
    }
    let x = 0;
    for (; x < radius && x < width; x++) {
      dst[row + x] = acc * inv;
      acc += src[row + Math.min(width - 1, x + radius + 1)]!;
      acc -= src[row + Math.max(0, x - radius)]!;
    }
    const midEnd = width - radius - 1;
    for (; x < midEnd; x++) {
      dst[row + x] = acc * inv;
      acc += src[row + x + radius + 1]!;
      acc -= src[row + x - radius]!;
    }
    for (; x < width; x++) {
      dst[row + x] = acc * inv;
      if (x === width - 1) break;
      acc += src[row + Math.min(width - 1, x + radius + 1)]!;
      acc -= src[row + (x - radius)]!;
    }
  }
  return dst;
}

function motionBlur(
  src: Float32Array,
  width: number,
  height: number,
  length: number,
  angleDeg: number,
): Float32Array {
  const len = Math.max(1, length);
  if (len < 1.75) return src.slice();
  const angle = ((angleDeg % 180) + 180) % 180;
  const radius = Math.max(1, Math.round((len - 1) / 2));
  if (angle <= 7 || angle >= 173) return blur1D(src, width, height, radius, "h");
  if (angle >= 83 && angle <= 97) return blur1D(src, width, height, radius, "v");
  return lineBlur(src, width, height, len, (angle * Math.PI) / 180);
}

function lineBlur(
  src: Float32Array,
  width: number,
  height: number,
  length: number,
  theta: number,
): Float32Array {
  const steps = Math.max(2, Math.round(length));
  const span = length - 1;
  const dx = (Math.cos(theta) * span) / (steps - 1);
  const dy = (Math.sin(theta) * span) / (steps - 1);
  const ox = (-dx * (steps - 1)) / 2;
  const oy = (-dy * (steps - 1)) / 2;
  const ddx = new Int16Array(steps);
  const ddy = new Int16Array(steps);
  let margin = 1;
  for (let s = 0; s < steps; s++) {
    ddx[s] = Math.round(ox + dx * s);
    ddy[s] = Math.round(oy + dy * s);
    margin = Math.max(margin, Math.abs(ddx[s]!), Math.abs(ddy[s]!));
  }

  const out = new Float32Array(src.length);
  const inv = 1 / steps;
  const interior = margin * 2 < width && margin * 2 < height;

  if (interior) {
    for (let y = margin; y < height - margin; y++) {
      const row = y * width;
      for (let x = margin; x < width - margin; x++) {
        const i = row + x;
        let acc = 0;
        for (let s = 0; s < steps; s++) acc += src[i + ddy[s]! * width + ddx[s]!]!;
        out[i] = acc * inv;
      }
    }
  }

  const yStart = interior ? 0 : 0;
  const visit = (y: number, x: number) => {
    let acc = 0;
    for (let s = 0; s < steps; s++) {
      let xx = x + ddx[s]!;
      let yy = y + ddy[s]!;
      if (xx < 0) xx = 0;
      else if (xx >= width) xx = width - 1;
      if (yy < 0) yy = 0;
      else if (yy >= height) yy = height - 1;
      acc += src[yy * width + xx]!;
    }
    out[y * width + x] = acc * inv;
  };

  if (!interior) {
    for (let y = yStart; y < height; y++) for (let x = 0; x < width; x++) visit(y, x);
    return out;
  }

  for (let y = 0; y < height; y++) {
    const edgeRow = y < margin || y >= height - margin;
    if (edgeRow) {
      for (let x = 0; x < width; x++) visit(y, x);
    } else {
      for (let x = 0; x < margin; x++) visit(y, x);
      for (let x = width - margin; x < width; x++) visit(y, x);
    }
  }
  return out;
}

function downsampleLuma(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  maxEdge: number,
): { y: Float32Array; w: number; h: number } {
  const scale = Math.min(1, maxEdge / Math.max(width, height));
  const w = Math.max(2, Math.round(width * scale));
  const h = Math.max(2, Math.round(height * scale));
  const y = new Float32Array(w * h);
  for (let yy = 0; yy < h; yy++) {
    const sy = Math.min(height - 1, ((yy + 0.5) * height) / h) | 0;
    for (let xx = 0; xx < w; xx++) {
      const sx = Math.min(width - 1, ((xx + 0.5) * width) / w) | 0;
      const i = (sy * width + sx) * 4;
      y[yy * w + xx] =
        0.299 * rgba[i]! + 0.587 * rgba[i + 1]! + 0.114 * rgba[i + 2]!;
    }
  }
  return { y, w, h };
}

function laplacianVariance(y: Float32Array, width: number, height: number): number {
  let sum = 0;
  let sum2 = 0;
  let n = 0;
  for (let yy = 1; yy < height - 1; yy++) {
    for (let xx = 1; xx < width - 1; xx++) {
      const i = yy * width + xx;
      const lap = 4 * y[i]! - y[i - 1]! - y[i + 1]! - y[i - width]! - y[i + width]!;
      sum += lap;
      sum2 += lap * lap;
      n++;
    }
  }
  if (n === 0) return 0;
  const mean = sum / n;
  return sum2 / n - mean * mean;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function clampInt(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
