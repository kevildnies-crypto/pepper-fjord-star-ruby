import { r as __toESM } from "../_runtime.mjs";
import { o as require_jsx_runtime, s as require_react } from "../_libs/@radix-ui/react-collection+[...].mjs";
import { a as MoveHorizontal, c as Download, i as RotateCcw, l as Camera, n as SunMedium, o as ImagePlus, r as Sparkles, s as Focus, u as Aperture } from "../_libs/lucide-react.mjs";
import { i as SliderTrack, n as SliderRange, r as SliderThumb, t as Slider } from "../_libs/@radix-ui/react-slider+[...].mjs";
// node_modules/.nitro/vite/services/ssr/assets/routes-DlV7cYDD.js
var import_react = /* @__PURE__ */ __toESM(require_react());
var import_jsx_runtime = require_jsx_runtime();
var whiskers_default = "/assets/whiskers-Bxwi0VP-.jpg";
var skyline_default = "/assets/skyline-DeKd65qe.jpg";
var petals_default = "/assets/petals-DXvqQzc5.jpg";
/** On-device photo restoration. Luma is processed; color comes back through YCbCr. */
var MAX_EDGE = 1200;
var DEFAULT_SETTINGS = {
	mode: "crisp",
	radius: 1.8,
	restore: .58,
	quiet: .26,
	shake: 14,
	angle: 0,
	pop: .24
};
var RELAX = 1;
function restoreRgba(rgba, width, height, settings, onProgress) {
	const n = width * height;
	if (rgba.length < n * 4) throw new Error("Photo data does not match its size.");
	const y = new Float32Array(n);
	const cb = new Float32Array(n);
	const cr = new Float32Array(n);
	for (let p = 0, i = 0; p < n; p++, i += 4) {
		const r = rgba[i];
		const g = rgba[i + 1];
		const b = rgba[i + 2];
		y[p] = .299 * r + .587 * g + .114 * b;
		cb[p] = 128 - .168736 * r - .331264 * g + .5 * b;
		cr[p] = 128 + .5 * r - .418688 * g - .081312 * b;
	}
	onProgress?.(.08);
	const next = enhanceLuma(y, width, height, settings, onProgress);
	const out = new Uint8ClampedArray(rgba.length);
	for (let p = 0, i = 0; p < n; p++, i += 4) {
		const yy = next[p];
		const cB = cb[p];
		const cR = cr[p];
		out[i] = yy + 1.402 * (cR - 128);
		out[i + 1] = yy - .344136 * (cB - 128) - .714136 * (cR - 128);
		out[i + 2] = yy + 1.772 * (cB - 128);
		out[i + 3] = rgba[i + 3];
	}
	onProgress?.(1);
	return out;
}
function suggestSettings(rgba, width, height) {
	const { variance } = blurScore(rgba, width, height);
	if (variance < 40) return {
		...DEFAULT_SETTINGS,
		mode: "focus",
		radius: 3.1,
		restore: .84,
		quiet: .32,
		pop: .16
	};
	if (variance < 95) return {
		...DEFAULT_SETTINGS,
		mode: "focus",
		radius: 2,
		restore: .76,
		quiet: .26,
		pop: .22
	};
	if (variance < 170) return {
		...DEFAULT_SETTINGS,
		mode: "focus",
		radius: 1.3,
		restore: .62,
		quiet: .2,
		pop: .28
	};
	return {
		...DEFAULT_SETTINGS,
		mode: "crisp",
		restore: .6,
		quiet: .22,
		pop: .26
	};
}
function blurScore(rgba, width, height) {
	const small = downsampleLuma(rgba, width, height, 280);
	const variance = laplacianVariance(small.y, small.w, small.h);
	return {
		variance,
		ratio: laplacianVariance(gaussianBlur(small.y, small.w, small.h, 1.25), small.w, small.h) / (variance + 1e-6)
	};
}
function enhanceLuma(y, width, height, settings, onProgress) {
	let next = y;
	if (settings.mode === "crisp") {
		next = crisp(y, width, height, settings);
		onProgress?.(.72);
	} else if (settings.restore >= .02) next = deconvolve(y, width, height, settings.mode === "shake" ? (buf) => motionBlur(buf, width, height, settings.shake, settings.angle) : (buf) => gaussianBlur(buf, width, height, Math.max(.6, settings.radius)), settings, onProgress);
	if (settings.pop >= .03) next = localContrast(next, width, height, settings.pop);
	return limitChange(y, next);
}
function crisp(y, width, height, settings) {
	const source = settings.quiet > .04 ? gaussianBlur(y, width, height, .45 + settings.quiet * 1.15) : y;
	const soft = gaussianBlur(source, width, height, 1.05);
	const amount = .35 + settings.restore * 1.85;
	const out = new Float32Array(y.length);
	for (let i = 0; i < y.length; i++) {
		const base = source[i];
		out[i] = base + (base - soft[i]) * amount;
	}
	return out;
}
function deconvolve(y, width, height, blur, settings, onProgress) {
	const observed = settings.quiet > .04 ? gaussianBlur(y, width, height, .35 + settings.quiet * 1.35) : y;
	const budget = iterationCount(settings);
	const heavy = Math.min(width, height) >= 360 && (settings.mode === "shake" ? settings.shake >= 6 : settings.radius >= 1.2);
	const estimate = heavy ? coarseStart(observed, width, height, settings, budget, onProgress) : observed.slice();
	richardsonLucy(observed, blur, heavy ? Math.max(3, Math.round(budget * .45)) : budget, estimate, (step, total) => {
		onProgress?.(.45 + .4 * (step + 1) / total);
	});
	const mix = settings.restore;
	const mixed = new Float32Array(y.length);
	for (let i = 0; i < y.length; i++) mixed[i] = y[i] + (estimate[i] - y[i]) * mix;
	return mixed;
}
function coarseStart(observed, width, height, settings, budget, onProgress) {
	if (Math.min(width, height) < 360) return observed.slice();
	if (!(settings.mode === "shake" ? settings.shake >= 6 : settings.radius >= 1.2)) return observed.slice();
	const hw = width >> 1;
	const hh = height >> 1;
	if (hw < 24 || hh < 24) return observed.slice();
	const small = downsample2(observed, width, height);
	const coarseBlur = settings.mode === "shake" ? (buf) => motionBlur(buf, hw, hh, Math.max(2, settings.shake * .5), settings.angle) : (buf) => gaussianBlur(buf, hw, hh, Math.max(.45, settings.radius * .5));
	const coarseIters = clampInt(Math.round(budget * .75), 4, 8);
	const estimate = small.slice();
	richardsonLucy(small, coarseBlur, coarseIters, estimate, (step, total) => {
		onProgress?.(.12 + .28 * (step + 1) / total);
	});
	return upsample2(estimate, hw, hh, width, height);
}
function richardsonLucy(observed, blur, iterations, estimate, onStep) {
	const ratio = new Float32Array(observed.length);
	const eps = .65;
	for (let k = 0; k < iterations; k++) {
		const reblur = blur(estimate);
		for (let i = 0; i < estimate.length; i++) ratio[i] = observed[i] / (reblur[i] + eps);
		const correction = blur(ratio);
		for (let i = 0; i < estimate.length; i++) {
			const boosted = estimate[i] * correction[i];
			const stepped = estimate[i] + (boosted - estimate[i]) * RELAX;
			estimate[i] = stepped < 0 ? 0 : stepped > 255 ? 255 : stepped;
		}
		onStep?.(k, iterations);
	}
}
function downsample2(src, width, height) {
	const dw = width >> 1;
	const dh = height >> 1;
	const out = new Float32Array(dw * dh);
	for (let y = 0; y < dh; y++) {
		const row = y * dw;
		const sy = y * 2 * width;
		for (let x = 0; x < dw; x++) {
			const i = sy + x * 2;
			out[row + x] = (src[i] + src[i + 1] + src[i + width] + src[i + width + 1]) * .25;
		}
	}
	return out;
}
function upsample2(src, sw, sh, dw, dh) {
	const out = new Float32Array(dw * dh);
	for (let y = 0; y < dh; y++) {
		const fy = (y + .5) * sh / dh - .5;
		const y0 = fy <= 0 ? 0 : Math.min(sh - 1, fy | 0);
		const y1 = Math.min(sh - 1, y0 + 1);
		const ty = fy <= 0 ? 0 : fy - y0;
		const row0 = y0 * sw;
		const row1 = y1 * sw;
		const dest = y * dw;
		for (let x = 0; x < dw; x++) {
			const fx = (x + .5) * sw / dw - .5;
			const x0 = fx <= 0 ? 0 : Math.min(sw - 1, fx | 0);
			const x1 = Math.min(sw - 1, x0 + 1);
			const tx = fx <= 0 ? 0 : fx - x0;
			const a = src[row0 + x0] * (1 - tx) + src[row0 + x1] * tx;
			const b = src[row1 + x0] * (1 - tx) + src[row1 + x1] * tx;
			out[dest + x] = a * (1 - ty) + b * ty;
		}
	}
	return out;
}
function iterationCount(settings) {
	if (settings.mode === "shake") {
		const base = 4 + settings.shake / 6;
		return clampInt(Math.round(base * (1 - settings.quiet * .2)), 4, 10);
	}
	const base = 4 + Math.max(.6, settings.radius) * 2.4;
	return clampInt(Math.round(base * (1 - settings.quiet * .15)), 4, 14);
}
function localContrast(y, width, height, amount) {
	const base = boxBlur2D(y, width, height, clampInt(Math.round(6 + amount * 16), 2, 28));
	const gain = .45 + amount * 1.05;
	const out = new Float32Array(y.length);
	for (let i = 0; i < y.length; i++) {
		const v = y[i] + (y[i] - base[i]) * gain;
		out[i] = v < 0 ? 0 : v > 255 ? 255 : v;
	}
	return out;
}
function limitChange(base, next) {
	const n = base.length;
	let maxAbs = 0;
	for (let i = 0; i < n; i++) {
		const d = Math.abs(next[i] - base[i]);
		if (d > maxAbs) maxAbs = d;
	}
	if (maxAbs < 1.5) return clampBuffer(next);
	const hist = /* @__PURE__ */ new Uint32Array(256);
	for (let i = 0; i < n; i++) {
		const d = Math.abs(next[i] - base[i]);
		hist[Math.min(255, d / maxAbs * 255) | 0]++;
	}
	const cutoff = Math.floor(n * .992);
	let seen = 0;
	let limitBin = 255;
	for (let b = 0; b < 256; b++) {
		seen += hist[b];
		if (seen >= cutoff) {
			limitBin = b;
			break;
		}
	}
	const cap = Math.max(12, limitBin / 255 * maxAbs * 1.45);
	const out = new Float32Array(n);
	for (let i = 0; i < n; i++) {
		let d = next[i] - base[i];
		if (d > cap) d = cap;
		else if (d < -cap) d = -cap;
		const v = base[i] + d;
		out[i] = v < 0 ? 0 : v > 255 ? 255 : v;
	}
	return out;
}
function clampBuffer(buf) {
	const out = new Float32Array(buf.length);
	for (let i = 0; i < buf.length; i++) {
		const v = buf[i];
		out[i] = v < 0 ? 0 : v > 255 ? 255 : v;
	}
	return out;
}
function gaussianBlur(src, width, height, sigma) {
	const s = Math.max(.2, sigma);
	if (s <= 2.15) return exactGaussian(src, width, height, s);
	return fastGaussian(src, width, height, s);
}
var exactKernels = /* @__PURE__ */ new Map();
function exactGaussian(src, width, height, sigma) {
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
		for (let i = 0; i < kernel.length; i++) kernel[i] = kernel[i] / sum;
		exactKernels.set(key, kernel);
	}
	return convolve(convolve(src, width, height, kernel, "h"), width, height, kernel, "v");
}
function convolve(src, width, height, kernel, axis) {
	if (axis === "v") return transpose(convolve(transpose(src, width, height), height, width, kernel, "h"), height, width);
	const radius = kernel.length - 1 >> 1;
	const dst = new Float32Array(src.length);
	const xMid = Math.max(radius, 0);
	const xEnd = Math.max(xMid, width - radius);
	for (let y = 0; y < height; y++) {
		const row = y * width;
		for (let x = 0; x < xMid && x < width; x++) dst[row + x] = dotClamp(src, row, x, width, kernel, radius);
		for (let x = xMid; x < xEnd; x++) {
			let acc = 0;
			const base = row + x;
			for (let k = -radius; k <= radius; k++) acc += src[base + k] * kernel[k + radius];
			dst[base] = acc;
		}
		for (let x = xEnd; x < width; x++) dst[row + x] = dotClamp(src, row, x, width, kernel, radius);
	}
	return dst;
}
function dotClamp(src, row, x, width, kernel, radius) {
	let acc = 0;
	for (let k = -radius; k <= radius; k++) {
		let xx = x + k;
		if (xx < 0) xx = 0;
		else if (xx >= width) xx = width - 1;
		acc += src[row + xx] * kernel[k + radius];
	}
	return acc;
}
function transpose(src, width, height) {
	const out = new Float32Array(src.length);
	for (let y = 0; y < height; y++) {
		const row = y * width;
		for (let x = 0; x < width; x++) out[x * height + y] = src[row + x];
	}
	return out;
}
var boxPlans = /* @__PURE__ */ new Map();
function fastGaussian(src, width, height, sigma) {
	const key = Math.round(sigma * 20);
	let plan = boxPlans.get(key);
	if (!plan) {
		plan = boxesForGaussian(key / 20, 3);
		boxPlans.set(key, plan);
	}
	let cur = src;
	for (const size of plan) {
		const radius = size - 1 >> 1;
		if (radius < 1) continue;
		cur = boxBlur2D(cur, width, height, radius);
	}
	return cur === src ? src.slice() : cur;
}
/** Three-box Gaussian approximation (Kutskir). Widths are odd. */
function boxesForGaussian(sigma, n) {
	const wIdeal = Math.sqrt(12 * sigma * sigma / n + 1);
	let wl = Math.floor(wIdeal);
	if (wl % 2 === 0) wl -= 1;
	if (wl < 1) wl = 1;
	const wu = wl + 2;
	const mIdeal = (12 * sigma * sigma - n * wl * wl - 4 * n * wl - 3 * n) / (-4 * wl - 4);
	const m = clampInt(Math.round(mIdeal), 0, n);
	const sizes = [];
	for (let i = 0; i < n; i++) sizes.push(i < m ? wl : wu);
	return sizes;
}
function boxBlur2D(src, width, height, radius) {
	return blur1D(blur1D(src, width, height, radius, "h"), width, height, radius, "v");
}
function blur1D(src, width, height, radius, axis) {
	if (radius < 1) return src.slice();
	if (axis === "v") return transpose(blur1D(transpose(src, width, height), height, width, radius, "h"), height, width);
	const dst = new Float32Array(src.length);
	const inv = 1 / (radius * 2 + 1);
	for (let y = 0; y < height; y++) {
		const row = y * width;
		let acc = 0;
		for (let i = -radius; i <= radius; i++) {
			const x = i < 0 ? 0 : i >= width ? width - 1 : i;
			acc += src[row + x];
		}
		let x = 0;
		for (; x < radius && x < width; x++) {
			dst[row + x] = acc * inv;
			acc += src[row + Math.min(width - 1, x + radius + 1)];
			acc -= src[row + Math.max(0, x - radius)];
		}
		const midEnd = width - radius - 1;
		for (; x < midEnd; x++) {
			dst[row + x] = acc * inv;
			acc += src[row + x + radius + 1];
			acc -= src[row + x - radius];
		}
		for (; x < width; x++) {
			dst[row + x] = acc * inv;
			if (x === width - 1) break;
			acc += src[row + Math.min(width - 1, x + radius + 1)];
			acc -= src[row + (x - radius)];
		}
	}
	return dst;
}
function motionBlur(src, width, height, length, angleDeg) {
	const len = Math.max(1, length);
	if (len < 1.75) return src.slice();
	const angle = (angleDeg % 180 + 180) % 180;
	const radius = Math.max(1, Math.round((len - 1) / 2));
	if (angle <= 7 || angle >= 173) return blur1D(src, width, height, radius, "h");
	if (angle >= 83 && angle <= 97) return blur1D(src, width, height, radius, "v");
	return lineBlur(src, width, height, len, angle * Math.PI / 180);
}
function lineBlur(src, width, height, length, theta) {
	const steps = Math.max(2, Math.round(length));
	const span = length - 1;
	const dx = Math.cos(theta) * span / (steps - 1);
	const dy = Math.sin(theta) * span / (steps - 1);
	const ox = -dx * (steps - 1) / 2;
	const oy = -dy * (steps - 1) / 2;
	const ddx = new Int16Array(steps);
	const ddy = new Int16Array(steps);
	let margin = 1;
	for (let s = 0; s < steps; s++) {
		ddx[s] = Math.round(ox + dx * s);
		ddy[s] = Math.round(oy + dy * s);
		margin = Math.max(margin, Math.abs(ddx[s]), Math.abs(ddy[s]));
	}
	const out = new Float32Array(src.length);
	const inv = 1 / steps;
	const interior = margin * 2 < width && margin * 2 < height;
	if (interior) for (let y = margin; y < height - margin; y++) {
		const row = y * width;
		for (let x = margin; x < width - margin; x++) {
			const i = row + x;
			let acc = 0;
			for (let s = 0; s < steps; s++) acc += src[i + ddy[s] * width + ddx[s]];
			out[i] = acc * inv;
		}
	}
	const yStart = interior ? 0 : 0;
	const visit = (y, x) => {
		let acc = 0;
		for (let s = 0; s < steps; s++) {
			let xx = x + ddx[s];
			let yy = y + ddy[s];
			if (xx < 0) xx = 0;
			else if (xx >= width) xx = width - 1;
			if (yy < 0) yy = 0;
			else if (yy >= height) yy = height - 1;
			acc += src[yy * width + xx];
		}
		out[y * width + x] = acc * inv;
	};
	if (!interior) {
		for (let y = yStart; y < height; y++) for (let x = 0; x < width; x++) visit(y, x);
		return out;
	}
	for (let y = 0; y < height; y++) if (y < margin || y >= height - margin) for (let x = 0; x < width; x++) visit(y, x);
	else {
		for (let x = 0; x < margin; x++) visit(y, x);
		for (let x = width - margin; x < width; x++) visit(y, x);
	}
	return out;
}
function downsampleLuma(rgba, width, height, maxEdge) {
	const scale = Math.min(1, maxEdge / Math.max(width, height));
	const w = Math.max(2, Math.round(width * scale));
	const h = Math.max(2, Math.round(height * scale));
	const y = new Float32Array(w * h);
	for (let yy = 0; yy < h; yy++) {
		const sy = Math.min(height - 1, (yy + .5) * height / h) | 0;
		for (let xx = 0; xx < w; xx++) {
			const sx = Math.min(width - 1, (xx + .5) * width / w) | 0;
			const i = (sy * width + sx) * 4;
			y[yy * w + xx] = .299 * rgba[i] + .587 * rgba[i + 1] + .114 * rgba[i + 2];
		}
	}
	return {
		y,
		w,
		h
	};
}
function laplacianVariance(y, width, height) {
	let sum = 0;
	let sum2 = 0;
	let n = 0;
	for (let yy = 1; yy < height - 1; yy++) for (let xx = 1; xx < width - 1; xx++) {
		const i = yy * width + xx;
		const lap = 4 * y[i] - y[i - 1] - y[i + 1] - y[i - width] - y[i + width];
		sum += lap;
		sum2 += lap * lap;
		n++;
	}
	if (n === 0) return 0;
	const mean = sum / n;
	return sum2 / n - mean * mean;
}
function clampInt(value, min, max) {
	return Math.min(max, Math.max(min, value));
}
async function loadImageSource(source, name) {
	const blob = typeof source === "string" ? await fetchBlob(source) : source;
	let bitmap;
	try {
		bitmap = await createImageBitmap(blob, { imageOrientation: "from-image" });
	} catch {
		throw new Error("This photo format didn't open. Try a JPEG or PNG.");
	}
	try {
		const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height));
		const width = Math.max(1, Math.round(bitmap.width * scale));
		const height = Math.max(1, Math.round(bitmap.height * scale));
		const canvas = document.createElement("canvas");
		canvas.width = width;
		canvas.height = height;
		const ctx = canvas.getContext("2d", { willReadFrequently: true });
		if (!ctx) throw new Error("Could not read that photo.");
		ctx.imageSmoothingEnabled = true;
		ctx.imageSmoothingQuality = "high";
		ctx.drawImage(bitmap, 0, 0, width, height);
		return {
			name,
			width,
			height,
			rgba: ctx.getImageData(0, 0, width, height).data
		};
	} finally {
		bitmap.close();
	}
}
async function fetchBlob(url) {
	const res = await fetch(url);
	if (!res.ok) throw new Error("Could not open that photo.");
	return res.blob();
}
function RangeSlider({ label, value, min, max, step, display, onChange, accessory }) {
	return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
		className: "flex flex-col gap-1",
		children: [/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
			className: "flex items-center justify-between gap-3",
			children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", {
				className: "text-sm text-fg",
				children: label
			}), /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", {
				className: "flex items-center gap-2 text-sm tabular-nums text-muted",
				children: [accessory, display]
			})]
		}), /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(Slider, {
			className: "relative flex h-11 touch-none items-center select-none",
			value: [value],
			min,
			max,
			step,
			onValueChange: (next) => {
				const incoming = next[0];
				if (incoming != null) onChange(incoming);
			},
			"aria-label": label,
			children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)(SliderTrack, {
				className: "relative h-1.5 grow rounded-full bg-border",
				children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)(SliderRange, { className: "absolute h-full rounded-full bg-primary" })
			}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)(SliderThumb, { className: "block size-7 rounded-full border-2 border-bg bg-fg" })]
		})]
	});
}
var SAMPLES = [
	{
		src: whiskers_default,
		name: "Whiskers",
		label: "Whiskers"
	},
	{
		src: skyline_default,
		name: "Skyline",
		label: "Skyline"
	},
	{
		src: petals_default,
		name: "Poppies",
		label: "Poppies"
	}
];
var MODES = [
	{
		id: "focus",
		label: "Soft focus",
		hint: "Undoes blur from a soft lens. Match the size to how mushy the photo looks.",
		icon: Focus
	},
	{
		id: "shake",
		label: "Shake",
		hint: "Undoes a straight streak. Turn the direction until it lines up with the smear.",
		icon: MoveHorizontal
	},
	{
		id: "crisp",
		label: "Crisp",
		hint: "Adds bite to a photo that is already close — fur, fabric, type, edges.",
		icon: Sparkles
	}
];
function Studio() {
	const [photo, setPhoto] = (0, import_react.useState)(null);
	const [settings, setSettings] = (0, import_react.useState)(DEFAULT_SETTINGS);
	const [opening, setOpening] = (0, import_react.useState)(false);
	const [busy, setBusy] = (0, import_react.useState)(false);
	const [progress, setProgress] = (0, import_react.useState)(0);
	const [error, setError] = (0, import_react.useState)(null);
	const [hasResult, setHasResult] = (0, import_react.useState)(false);
	const [split, setSplit] = (0, import_react.useState)(.58);
	const [dragOver, setDragOver] = (0, import_react.useState)(false);
	const [loupe, setLoupe] = (0, import_react.useState)(false);
	const [loupePos, setLoupePos] = (0, import_react.useState)(null);
	const fileRef = (0, import_react.useRef)(null);
	const cameraRef = (0, import_react.useRef)(null);
	const frameRef = (0, import_react.useRef)(null);
	const stageRef = (0, import_react.useRef)(null);
	const viewRef = (0, import_react.useRef)(null);
	const loupeRef = (0, import_react.useRef)(null);
	const srcRef = (0, import_react.useRef)(null);
	const outRef = (0, import_react.useRef)(null);
	const splitRef = (0, import_react.useRef)(.58);
	const photoRef = (0, import_react.useRef)(null);
	const jobRef = (0, import_react.useRef)(0);
	const workerRef = (0, import_react.useRef)(null);
	const workerBroken = (0, import_react.useRef)(false);
	const dragging = (0, import_react.useRef)(false);
	const openRef = (0, import_react.useRef)(() => {});
	photoRef.current = photo;
	(0, import_react.useEffect)(() => {
		let dead = false;
		let worker = null;
		import("./worker-client-BtT9pMHM.mjs").then((mod) => {
			if (dead) return;
			worker = mod.createUnblurWorker();
			workerRef.current = worker;
			worker.onmessage = (event) => {
				const msg = event.data;
				if (!msg || msg.id !== jobRef.current) return;
				if (msg.kind === "progress") {
					setProgress(msg.progress);
					return;
				}
				if (msg.kind === "error") {
					setError(msg.error);
					setBusy(false);
					return;
				}
				paintResult(msg.rgba);
			};
			worker.onerror = () => {
				workerBroken.current = true;
			};
		}).catch(() => {
			workerBroken.current = true;
		});
		return () => {
			dead = true;
			worker?.terminate();
			workerRef.current = null;
		};
	}, []);
	(0, import_react.useEffect)(() => {
		const over = (event) => {
			if (!event.dataTransfer?.types.includes("Files")) return;
			event.preventDefault();
			setDragOver(true);
		};
		const leave = (event) => {
			if (event.relatedTarget == null) setDragOver(false);
		};
		const drop = (event) => {
			if (!event.dataTransfer?.types.includes("Files")) return;
			event.preventDefault();
			setDragOver(false);
			const file = event.dataTransfer.files[0];
			if (file) openRef.current(file, file.name);
		};
		window.addEventListener("dragover", over);
		window.addEventListener("dragleave", leave);
		window.addEventListener("drop", drop);
		return () => {
			window.removeEventListener("dragover", over);
			window.removeEventListener("dragleave", leave);
			window.removeEventListener("drop", drop);
		};
	}, []);
	(0, import_react.useEffect)(() => {
		if (!photo) return;
		const id = ++jobRef.current;
		setBusy(true);
		setProgress(.05);
		setError(null);
		const timer = window.setTimeout(() => {
			const current = photoRef.current;
			if (!current || jobRef.current !== id) return;
			const worker = workerRef.current;
			if (!worker || workerBroken.current) {
				try {
					const rgba = restoreRgba(current.rgba, current.width, current.height, settings, (fraction) => {
						if (jobRef.current === id) setProgress(fraction);
					});
					if (jobRef.current !== id) return;
					paintResult(rgba);
				} catch (err) {
					if (jobRef.current !== id) return;
					setBusy(false);
					setError(err instanceof Error ? err.message : "Could not restore this photo.");
				}
				return;
			}
			const copy = new Uint8ClampedArray(current.rgba);
			worker.postMessage({
				id,
				rgba: copy,
				width: current.width,
				height: current.height,
				settings
			}, [copy.buffer]);
		}, 80);
		return () => window.clearTimeout(timer);
	}, [photo, settings]);
	(0, import_react.useEffect)(() => {
		if (!photo) return;
		const frame = frameRef.current;
		if (!frame) return;
		const observer = new ResizeObserver(() => paint());
		observer.observe(frame);
		paint();
		return () => observer.disconnect();
	}, [
		photo,
		split,
		hasResult
	]);
	function paintResult(rgba) {
		const current = photoRef.current;
		if (!current) return;
		const canvas = outRef.current ?? document.createElement("canvas");
		outRef.current = canvas;
		canvas.width = current.width;
		canvas.height = current.height;
		const ctx = canvas.getContext("2d");
		if (!ctx) return;
		ctx.putImageData(new ImageData(new Uint8ClampedArray(rgba), current.width, current.height), 0, 0);
		setHasResult(true);
		setBusy(false);
		setProgress(1);
		paint();
	}
	function paint() {
		const view = viewRef.current;
		const frame = frameRef.current;
		const current = photoRef.current;
		const src = srcRef.current;
		if (!view || !frame || !current || !src) return;
		const maxW = frame.clientWidth;
		if (maxW < 8) return;
		const maxH = Math.max(220, Math.round(window.innerHeight * (window.innerWidth >= 1024 ? .68 : .46)));
		const aspect = current.height / current.width;
		let cssW = maxW;
		let cssH = cssW * aspect;
		if (cssH > maxH) {
			cssH = maxH;
			cssW = cssH / aspect;
		}
		const dpr = Math.min(2, window.devicePixelRatio || 1);
		const bw = Math.max(1, Math.round(cssW * dpr));
		const bh = Math.max(1, Math.round(cssH * dpr));
		if (view.width !== bw || view.height !== bh) {
			view.width = bw;
			view.height = bh;
		}
		view.style.width = `${cssW}px`;
		view.style.height = `${cssH}px`;
		const ctx = view.getContext("2d");
		if (!ctx) return;
		ctx.imageSmoothingEnabled = true;
		ctx.imageSmoothingQuality = "high";
		const splitX = Math.round(bw * splitRef.current);
		ctx.clearRect(0, 0, bw, bh);
		ctx.drawImage(src, 0, 0, bw, bh);
		const after = outRef.current;
		if (after && splitX < bw) {
			ctx.save();
			ctx.beginPath();
			ctx.rect(splitX, 0, bw - splitX, bh);
			ctx.clip();
			ctx.drawImage(after, 0, 0, bw, bh);
			ctx.restore();
		}
	}
	function mountOriginal(next) {
		const canvas = srcRef.current ?? document.createElement("canvas");
		srcRef.current = canvas;
		canvas.width = next.width;
		canvas.height = next.height;
		canvas.getContext("2d")?.putImageData(new ImageData(new Uint8ClampedArray(next.rgba), next.width, next.height), 0, 0);
		outRef.current = null;
	}
	async function openSource(source, name) {
		setOpening(true);
		setError(null);
		try {
			const loaded = await loadImageSource(source, name);
			mountOriginal(loaded);
			setHasResult(false);
			setLoupePos(null);
			splitRef.current = .58;
			setSplit(.58);
			setSettings(suggestSettings(loaded.rgba, loaded.width, loaded.height));
			setPhoto(loaded);
		} catch (err) {
			setError(err instanceof Error ? err.message : "Could not open that photo.");
		} finally {
			setOpening(false);
		}
	}
	openRef.current = (source, name) => {
		openSource(source, name);
	};
	function onFile(event) {
		const file = event.target.files?.[0];
		event.target.value = "";
		if (file) openSource(file, file.name);
	}
	function setSplitTo(value) {
		const next = Math.min(.98, Math.max(.02, value));
		splitRef.current = next;
		setSplit(next);
	}
	function pointFromEvent(event) {
		const rect = viewRef.current?.getBoundingClientRect();
		if (!rect || rect.width < 1) return null;
		return {
			x: event.clientX - rect.left,
			y: event.clientY - rect.top,
			rx: (event.clientX - rect.left) / rect.width,
			ry: (event.clientY - rect.top) / rect.height
		};
	}
	function updateLoupe(rx, ry, x, y) {
		if (!loupe || rx < 0 || ry < 0 || rx > 1 || ry > 1) return;
		const source = outRef.current ?? srcRef.current;
		const loupeCanvas = loupeRef.current;
		if (!source || !loupeCanvas) return;
		setLoupePos({
			x,
			y
		});
		const ctx = loupeCanvas.getContext("2d");
		if (!ctx) return;
		const zoom = 2.6;
		const size = loupeCanvas.width;
		const sw = size / zoom;
		ctx.imageSmoothingEnabled = false;
		ctx.drawImage(source, rx * source.width - sw / 2, ry * source.height - sw / 2, sw, sw, 0, 0, size, size);
	}
	function onPointerDown(event) {
		dragging.current = true;
		event.currentTarget.setPointerCapture(event.pointerId);
		const point = pointFromEvent(event);
		if (!point) return;
		setSplitTo(point.rx);
		updateLoupe(point.rx, point.ry, point.x, point.y);
	}
	function onPointerMove(event) {
		const point = pointFromEvent(event);
		if (!point) return;
		if (dragging.current) setSplitTo(point.rx);
		if (loupe) updateLoupe(point.rx, point.ry, point.x, point.y);
	}
	function onPointerUp() {
		dragging.current = false;
	}
	function onKeyDown(event) {
		if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
		event.preventDefault();
		setSplitTo(splitRef.current + (event.key === "ArrowLeft" ? -.04 : .04));
	}
	function patch(partial) {
		setSettings((current) => ({
			...current,
			...partial
		}));
	}
	function save() {
		const source = (hasResult ? outRef.current : srcRef.current) ?? null;
		if (!source || !photo) return;
		const flat = document.createElement("canvas");
		flat.width = source.width;
		flat.height = source.height;
		const ctx = flat.getContext("2d");
		if (!ctx) return;
		ctx.fillStyle = "#100e0c";
		ctx.fillRect(0, 0, flat.width, flat.height);
		ctx.drawImage(source, 0, 0);
		flat.toBlob((blob) => {
			if (!blob) return;
			const url = URL.createObjectURL(blob);
			const link = document.createElement("a");
			const base = photo.name.replace(/\.[^.]+$/, "") || "photo";
			link.href = url;
			link.download = `${base}-unblur.jpg`;
			link.click();
			window.setTimeout(() => URL.revokeObjectURL(url), 4e3);
		}, "image/jpeg", .92);
	}
	const mode = MODES.find((item) => item.id === settings.mode) ?? MODES[2];
	const showBefore = split > .12;
	const showAfter = split < .88;
	return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("main", {
		className: "mx-auto flex min-h-dvh w-full max-w-6xl flex-col gap-5 px-4 pt-5 pb-28 lg:px-8 lg:pt-8",
		children: [
			/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("header", {
				className: "flex items-end justify-between gap-3",
				children: [/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
					className: "text-xs font-medium tracking-widest text-muted uppercase",
					children: "On this device"
				}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("h1", {
					className: "font-display text-4xl leading-none text-fg italic text-balance",
					children: "Unblur"
				})] }), photo ? /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("button", {
					type: "button",
					className: "inline-flex h-11 items-center gap-2 rounded-md border border-border px-3 text-sm text-fg",
					onClick: () => {
						setPhoto(null);
						setHasResult(false);
						setError(null);
						outRef.current = null;
						srcRef.current = null;
					},
					children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)(ImagePlus, {
						className: "size-4",
						"aria-hidden": "true"
					}), "New photo"]
				}) : null]
			}),
			/* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
				className: "max-w-xl text-sm text-pretty text-muted",
				children: "Pull soft focus and camera shake back into a photo. The picture never leaves this device."
			}),
			/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
				className: "grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_22rem]",
				children: [/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("section", {
					className: "min-w-0",
					"aria-busy": busy || opening,
					children: [
						/* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", {
							ref: frameRef,
							className: "flex min-h-64 items-center justify-center rounded-lg border border-border bg-surface",
							children: photo ? /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
								ref: stageRef,
								className: "relative touch-none",
								onPointerDown,
								onPointerMove,
								onPointerUp,
								onPointerCancel: onPointerUp,
								onKeyDown,
								tabIndex: 0,
								role: "slider",
								"aria-valuemin": 2,
								"aria-valuemax": 98,
								"aria-valuenow": Math.round(split * 100),
								"aria-label": "Before and after. Drag, or use the left and right arrow keys.",
								children: [
									/* @__PURE__ */ (0, import_jsx_runtime.jsx)("canvas", {
										ref: viewRef,
										className: "block rounded-md"
									}),
									showBefore ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", {
										className: "pointer-events-none absolute top-3 left-3 rounded-sm bg-bg/80 px-2 py-1 text-xs tracking-wide text-fg uppercase",
										children: "Before"
									}) : null,
									showAfter ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", {
										className: "pointer-events-none absolute top-3 right-3 rounded-sm bg-bg/80 px-2 py-1 text-xs tracking-wide text-primary uppercase",
										children: "After"
									}) : null,
									/* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", {
										className: "pointer-events-none absolute inset-y-0 z-10 w-px bg-fg",
										style: { left: `${split * 100}%` }
									}),
									/* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", {
										className: "pointer-events-none absolute top-1/2 z-10 flex size-11 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-border bg-bg text-fg",
										style: { left: `${split * 100}%` },
										children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)(MoveHorizontal, {
											className: "size-5",
											"aria-hidden": "true"
										})
									}),
									busy ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", {
										className: "absolute inset-x-0 bottom-0 h-1 overflow-hidden bg-border",
										children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", {
											className: "h-full origin-left bg-primary",
											style: { transform: `scaleX(${Math.max(.08, Math.min(1, progress))})` }
										})
									}) : null,
									/* @__PURE__ */ (0, import_jsx_runtime.jsx)("canvas", {
										ref: loupeRef,
										width: 132,
										height: 132,
										className: "pointer-events-none absolute z-20 size-28 rounded-full border-2 border-primary " + (loupe && loupePos ? "" : "hidden"),
										style: loupePos ? {
											left: loupePos.x,
											top: loupePos.y,
											transform: "translate(-50%, -50%)"
										} : void 0
									})
								]
							}) : /* @__PURE__ */ (0, import_jsx_runtime.jsx)(EmptyStage, {
								opening,
								onChoose: () => fileRef.current?.click(),
								onCamera: () => cameraRef.current?.click(),
								onSample: (sample) => void openSource(sample.src, sample.name)
							})
						}),
						photo ? /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
							className: "mt-3 flex flex-wrap items-center justify-between gap-2 text-sm text-muted",
							children: [/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("p", {
								className: "min-w-0 truncate",
								children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", {
									className: "text-fg",
									children: photo.name
								}), /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", {
									className: "tabular-nums",
									children: [
										" ",
										"· ",
										photo.width,
										" × ",
										photo.height
									]
								})]
							}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
								"aria-live": "polite",
								children: busy ? "Restoring detail…" : "Drag to compare"
							})]
						}) : null,
						error ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
							role: "alert",
							className: "mt-3 text-sm text-primary",
							children: error
						}) : null
					]
				}), /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("aside", {
					className: "flex flex-col gap-4 rounded-lg border border-border bg-surface p-4",
					children: [
						/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("h2", {
							className: "text-sm font-medium text-fg",
							children: "Tools"
						}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
							className: "mt-1 text-sm text-pretty text-muted",
							children: mode.hint
						})] }),
						/* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", {
							className: "grid grid-cols-3 gap-1 rounded-md bg-bg p-1",
							role: "group",
							"aria-label": "Restoration tool",
							children: MODES.map((item) => {
								const Icon = item.icon;
								const active = settings.mode === item.id;
								return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("button", {
									type: "button",
									"aria-pressed": active,
									disabled: !photo,
									onClick: () => patch({ mode: item.id }),
									className: "flex h-14 flex-col items-center justify-center gap-0.5 rounded-md text-xs " + (active ? "bg-surface text-fg" : "text-muted"),
									children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)(Icon, {
										className: active ? "size-4 text-primary" : "size-4",
										"aria-hidden": "true"
									}), item.label]
								}, item.id);
							})
						}),
						settings.mode === "focus" ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)(RangeSlider, {
							label: "Blur size",
							min: .6,
							max: 6,
							step: .1,
							value: settings.radius,
							display: `${settings.radius.toFixed(1)} px`,
							onChange: (radius) => patch({ radius })
						}) : null,
						settings.mode === "shake" ? /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(import_jsx_runtime.Fragment, { children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)(RangeSlider, {
							label: "Streak length",
							min: 3,
							max: 36,
							step: 1,
							value: settings.shake,
							display: `${Math.round(settings.shake)} px`,
							onChange: (shake) => patch({ shake })
						}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)(RangeSlider, {
							label: "Direction",
							min: 0,
							max: 180,
							step: 1,
							value: settings.angle,
							display: `${Math.round(settings.angle)}°`,
							onChange: (angle) => patch({ angle }),
							accessory: /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", {
								className: "inline-flex size-7 items-center justify-center",
								children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", {
									className: "block h-px w-4 bg-primary",
									style: { transform: `rotate(${settings.angle}deg)` }
								})
							})
						})] }) : null,
						/* @__PURE__ */ (0, import_jsx_runtime.jsx)(RangeSlider, {
							label: "Restore",
							min: 0,
							max: 1,
							step: .01,
							value: settings.restore,
							display: `${Math.round(settings.restore * 100)}`,
							onChange: (restore) => patch({ restore })
						}),
						/* @__PURE__ */ (0, import_jsx_runtime.jsx)(RangeSlider, {
							label: "Calm grain",
							min: 0,
							max: 1,
							step: .01,
							value: settings.quiet,
							display: `${Math.round(settings.quiet * 100)}`,
							onChange: (quiet) => patch({ quiet })
						}),
						/* @__PURE__ */ (0, import_jsx_runtime.jsx)(RangeSlider, {
							label: "Pop",
							min: 0,
							max: 1,
							step: .01,
							value: settings.pop,
							display: `${Math.round(settings.pop * 100)}`,
							onChange: (pop) => patch({ pop })
						}),
						/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
							className: "grid grid-cols-2 gap-2",
							children: [/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("button", {
								type: "button",
								disabled: !photo || opening,
								onClick: () => {
									if (!photo) return;
									setSettings(suggestSettings(photo.rgba, photo.width, photo.height));
								},
								className: "inline-flex h-11 items-center justify-center gap-2 rounded-md border border-border text-sm text-fg disabled:opacity-40",
								children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)(Sparkles, {
									className: "size-4 text-primary",
									"aria-hidden": "true"
								}), "Suggest"]
							}), /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("button", {
								type: "button",
								disabled: !photo,
								onClick: () => setSettings(DEFAULT_SETTINGS),
								className: "inline-flex h-11 items-center justify-center gap-2 rounded-md border border-border text-sm text-fg disabled:opacity-40",
								children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)(RotateCcw, {
									className: "size-4",
									"aria-hidden": "true"
								}), "Reset"]
							})]
						}),
						/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("button", {
							type: "button",
							"aria-pressed": loupe,
							disabled: !photo,
							onClick: () => setLoupe((value) => !value),
							className: "inline-flex h-11 items-center justify-center gap-2 rounded-md border text-sm disabled:opacity-40 " + (loupe ? "border-primary text-primary" : "border-border text-fg"),
							children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)(SunMedium, {
								className: "size-4",
								"aria-hidden": "true"
							}), loupe ? "Loupe on" : "Loupe"]
						}),
						/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("button", {
							type: "button",
							disabled: !photo || opening,
							onClick: save,
							className: "inline-flex h-12 items-center justify-center gap-2 rounded-md bg-primary text-base font-medium text-bg disabled:opacity-40",
							children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)(Download, {
								className: "size-5",
								"aria-hidden": "true"
							}), "Save photo"]
						}),
						/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("p", {
							className: "text-xs text-pretty text-muted",
							children: [
								"JPEG, long edge kept at ",
								photo ? Math.max(photo.width, photo.height) : "1,200",
								" px or under. Heavy blur can only come partway back — nudge the sliders while you watch the seam."
							]
						})
					]
				})]
			}),
			/* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", {
				ref: fileRef,
				className: "sr-only",
				type: "file",
				accept: "image/*",
				onChange: onFile
			}),
			/* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", {
				ref: cameraRef,
				className: "sr-only",
				type: "file",
				accept: "image/*",
				capture: "environment",
				onChange: onFile
			}),
			dragOver ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", {
				className: "pointer-events-none fixed inset-0 z-30 flex items-center justify-center bg-bg/85 p-6",
				children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", {
					className: "flex h-44 w-full max-w-md items-center justify-center rounded-lg border-2 border-dashed border-primary font-display text-3xl text-fg italic",
					children: "Drop to unblur"
				})
			}) : null
		]
	});
}
function EmptyStage({ opening, onChoose, onCamera, onSample }) {
	return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
		className: "flex w-full flex-col items-center gap-5 px-4 py-8 text-center",
		children: [
			/* @__PURE__ */ (0, import_jsx_runtime.jsx)(Aperture, {
				className: "size-10 text-primary",
				strokeWidth: 1.5,
				"aria-hidden": "true"
			}),
			/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("h2", {
				className: "font-display text-3xl text-balance text-fg italic",
				children: "Drop a soft photo"
			}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
				className: "mt-2 text-sm text-pretty text-muted",
				children: "JPEG, PNG, or a shot from the camera."
			})] }),
			/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
				className: "flex w-full max-w-sm flex-col gap-2 sm:flex-row sm:justify-center",
				children: [/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("button", {
					type: "button",
					onClick: onChoose,
					disabled: opening,
					className: "inline-flex h-12 flex-1 items-center justify-center gap-2 rounded-md bg-primary px-4 font-medium text-bg disabled:opacity-40",
					children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)(ImagePlus, {
						className: "size-5",
						"aria-hidden": "true"
					}), opening ? "Opening…" : "Choose photo"]
				}), /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("button", {
					type: "button",
					onClick: onCamera,
					disabled: opening,
					className: "inline-flex h-12 flex-1 items-center justify-center gap-2 rounded-md border border-border px-4 text-fg disabled:opacity-40",
					children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)(Camera, {
						className: "size-5",
						"aria-hidden": "true"
					}), "Camera"]
				})]
			}),
			/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
				className: "w-full max-w-md",
				children: [
					/* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
						className: "mb-3 text-xs tracking-widest text-muted uppercase",
						children: "Or try a sample"
					}),
					/* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", {
						className: "grid grid-cols-3 gap-2",
						children: SAMPLES.map((sample) => /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("button", {
							type: "button",
							onClick: () => onSample(sample),
							disabled: opening,
							className: "group text-left disabled:opacity-40",
							children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("img", {
								src: sample.src,
								alt: "",
								className: "aspect-4/3 w-full rounded-md object-cover"
							}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", {
								className: "mt-1.5 block text-xs text-muted group-hover:text-fg",
								children: sample.label
							})]
						}, sample.name))
					}),
					/* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
						className: "mt-3 text-xs text-muted",
						children: "Samples from Unsplash."
					})
				]
			})
		]
	});
}
function Home() {
	return /* @__PURE__ */ (0, import_jsx_runtime.jsx)(Studio, {});
}
export { Home as component };
