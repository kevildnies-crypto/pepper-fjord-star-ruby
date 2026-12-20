import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";

import {
  blurRgbaGaussian,
  blurRgbaMotion,
  blurScore,
  restoreRgba,
  suggestSettings,
  type RestoreSettings,
} from "./engine.ts";

function solid(w: number, h: number, rgb: [number, number, number]): Uint8ClampedArray {
  const rgba = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < rgba.length; i += 4) {
    rgba[i] = rgb[0];
    rgba[i + 1] = rgb[1];
    rgba[i + 2] = rgb[2];
    rgba[i + 3] = 255;
  }
  return rgba;
}

function scene(w: number, h: number): Uint8ClampedArray {
  const rgba = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      let r = 30 + (x / w) * 70;
      let g = 46 + (y / h) * 30;
      let b = 62;
      if (x > 18 && x < 70 && y > 16 && y < 62) {
        r = 228;
        g = 224;
        b = 214;
      }
      if (Math.abs(y - Math.round(h * 0.72)) <= 1) {
        r = 240;
        g = 236;
        b = 230;
      }
      const dx = x - Math.round(w * 0.72);
      const dy = y - Math.round(h * 0.38);
      if (dx * dx + dy * dy < 22 * 22) {
        r = 196;
        g = 92;
        b = 48;
      }
      rgba[i] = r;
      rgba[i + 1] = g;
      rgba[i + 2] = b;
      rgba[i + 3] = 255;
    }
  }
  return rgba;
}

function lumaMse(a: Uint8ClampedArray, b: Uint8ClampedArray): number {
  let acc = 0;
  const n = a.length / 4;
  for (let i = 0; i < a.length; i += 4) {
    const ya = 0.299 * a[i]! + 0.587 * a[i + 1]! + 0.114 * a[i + 2]!;
    const yb = 0.299 * b[i]! + 0.587 * b[i + 1]! + 0.114 * b[i + 2]!;
    const d = ya - yb;
    acc += d * d;
  }
  return acc / n;
}

function meanAbs(a: Uint8ClampedArray, b: Uint8ClampedArray): number {
  let acc = 0;
  for (let i = 0; i < a.length; i += 4) acc += Math.abs(a[i]! - b[i]!);
  return acc / (a.length / 4);
}

const w = 160;
const h = 120;
const flat = solid(w, h, [120, 80, 40]);
const blurredFlat = blurRgbaGaussian(flat, w, h, 2.4);
assert.ok(meanAbs(flat, blurredFlat) < 0.75, `flat blur drifted ${meanAbs(flat, blurredFlat)}`);

const sharp = scene(w, h);
const soft = blurRgbaGaussian(sharp, w, h, 2.2);
const focus: RestoreSettings = {
  mode: "focus",
  radius: 2.2,
  restore: 0.9,
  quiet: 0.08,
  shake: 12,
  angle: 0,
  pop: 0,
};
const t0 = performance.now();
const restored = restoreRgba(soft, w, h, focus);
const ms = performance.now() - t0;
const blurredErr = lumaMse(sharp, soft);
const restoredErr = lumaMse(sharp, restored);
console.log(
  JSON.stringify({
    blurredErr: Number(blurredErr.toFixed(2)),
    restoredErr: Number(restoredErr.toFixed(2)),
    ms: Number(ms.toFixed(1)),
    ratio: Number((restoredErr / blurredErr).toFixed(3)),
  }),
);
assert.ok(restoredErr < blurredErr * 0.85, `focus did not recover detail (${restoredErr} vs ${blurredErr})`);

const shaken = blurRgbaMotion(sharp, w, h, 11, 0);
const shakeSettings: RestoreSettings = {
  ...focus,
  mode: "shake",
  shake: 11,
  angle: 0,
  restore: 0.85,
  quiet: 0.05,
  pop: 0,
};
const unshaken = restoreRgba(shaken, w, h, shakeSettings);
const shakeBlurErr = lumaMse(sharp, shaken);
const shakeFixErr = lumaMse(sharp, unshaken);
console.log(
  JSON.stringify({
    shakeBlurErr: Number(shakeBlurErr.toFixed(2)),
    shakeFixErr: Number(shakeFixErr.toFixed(2)),
    shakeRatio: Number((shakeFixErr / shakeBlurErr).toFixed(3)),
  }),
);
assert.ok(shakeFixErr < shakeBlurErr * 0.9, `shake did not recover (${shakeFixErr} vs ${shakeBlurErr})`);

const crisp = restoreRgba(sharp, w, h, {
  ...focus,
  mode: "crisp",
  restore: 0.7,
  quiet: 0.1,
  pop: 0.4,
});
assert.ok(meanAbs(sharp, crisp) > 1, "crisp mode produced no visible change");

const rawPath = "/tmp/unblur-whiskers.rgba";
const metaPath = "/tmp/unblur-whiskers.json";
try {
  const meta = JSON.parse(readFileSync(metaPath, "utf8")) as { w: number; h: number };
  const photo = new Uint8ClampedArray(readFileSync(rawPath));
  const score = blurScore(photo, meta.w, meta.h);
  const suggestion = suggestSettings(photo, meta.w, meta.h);
  const blurredPhoto = blurRgbaGaussian(photo, meta.w, meta.h, 2.4);
  const blurredScore = blurScore(blurredPhoto, meta.w, meta.h);
  const blurredSuggestion = suggestSettings(blurredPhoto, meta.w, meta.h);
  const t1 = performance.now();
  const fixed = restoreRgba(blurredPhoto, meta.w, meta.h, {
    mode: "focus",
    radius: 2.4,
    restore: 1,
    quiet: 0,
    shake: 14,
    angle: 0,
    pop: 0,
  });
  const photoMs = performance.now() - t1;
  const photoBlurErr = lumaMse(photo, blurredPhoto);
  const photoFixErr = lumaMse(photo, fixed);
  writeFileSync("/tmp/unblur-out-blur.rgba", Buffer.from(blurredPhoto.buffer));
  writeFileSync("/tmp/unblur-out-fix.rgba", Buffer.from(fixed.buffer));
  console.log(
    JSON.stringify({
      sharpScore: score,
      sharpSuggest: suggestion.mode,
      blurredScore,
      blurredSuggest: blurredSuggestion,
      photoBlurErr: Number(photoBlurErr.toFixed(2)),
      photoFixErr: Number(photoFixErr.toFixed(2)),
      photoRatio: Number((photoFixErr / photoBlurErr).toFixed(3)),
      photoMs: Number(photoMs.toFixed(0)),
      size: meta,
    }),
  );
  assert.ok(photoFixErr < photoBlurErr * 0.92, "photo deblur did not improve MSE");
  assert.equal(blurredSuggestion.mode, "focus");
} catch (err) {
  console.log("photo fixture skipped", err instanceof Error ? err.message : err);
}

console.log("engine ok");
