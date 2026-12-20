import { useEffect, useRef, useState, type ChangeEvent, type KeyboardEvent, type PointerEvent } from "react";
import {
  Aperture,
  Camera,
  Download,
  Focus,
  ImagePlus,
  MoveHorizontal,
  RotateCcw,
  Sparkles,
  SunMedium,
} from "lucide-react";
import whiskers from "@/assets/samples/whiskers.jpg";
import skyline from "@/assets/samples/skyline.jpg";
import poppies from "@/assets/samples/petals.jpg";
import {
  DEFAULT_SETTINGS,
  restoreRgba,
  suggestSettings,
  type RestoreMode,
  type RestoreSettings,
} from "@/lib/unblur/engine";
import { loadImageSource, type LoadedPhoto } from "@/lib/unblur/load";
import { RangeSlider } from "@/components/ui/range-slider";

const SAMPLES = [
  { src: whiskers, name: "Whiskers", label: "Whiskers" },
  { src: skyline, name: "Skyline", label: "Skyline" },
  { src: poppies, name: "Poppies", label: "Poppies" },
] as const;

const MODES: { id: RestoreMode; label: string; hint: string; icon: typeof Focus }[] = [
  {
    id: "focus",
    label: "Soft focus",
    hint: "Undoes blur from a soft lens. Match the size to how mushy the photo looks.",
    icon: Focus,
  },
  {
    id: "shake",
    label: "Shake",
    hint: "Undoes a straight streak. Turn the direction until it lines up with the smear.",
    icon: MoveHorizontal,
  },
  {
    id: "crisp",
    label: "Crisp",
    hint: "Adds bite to a photo that is already close — fur, fabric, type, edges.",
    icon: Sparkles,
  },
];

type WorkerMessage =
  | { kind: "progress"; id: number; progress: number }
  | { kind: "done"; id: number; rgba: Uint8ClampedArray }
  | { kind: "error"; id: number; error: string };

export function Studio() {
  const [photo, setPhoto] = useState<LoadedPhoto | null>(null);
  const [settings, setSettings] = useState<RestoreSettings>(DEFAULT_SETTINGS);
  const [opening, setOpening] = useState(false);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [hasResult, setHasResult] = useState(false);
  const [split, setSplit] = useState(0.58);
  const [dragOver, setDragOver] = useState(false);
  const [loupe, setLoupe] = useState(false);
  const [loupePos, setLoupePos] = useState<{ x: number; y: number } | null>(null);

  const fileRef = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<HTMLCanvasElement>(null);
  const loupeRef = useRef<HTMLCanvasElement>(null);
  const srcRef = useRef<HTMLCanvasElement | null>(null);
  const outRef = useRef<HTMLCanvasElement | null>(null);
  const splitRef = useRef(0.58);
  const photoRef = useRef<LoadedPhoto | null>(null);
  const jobRef = useRef(0);
  const workerRef = useRef<Worker | null>(null);
  const workerBroken = useRef(false);
  const dragging = useRef(false);
  const openRef = useRef<(source: Blob | string, name: string) => void>(() => {});

  photoRef.current = photo;

  useEffect(() => {
    let dead = false;
    let worker: Worker | null = null;
    void import("@/lib/unblur/worker-client")
      .then((mod) => {
        if (dead) return;
        worker = mod.createUnblurWorker();
        workerRef.current = worker;
        worker.onmessage = (event: MessageEvent<WorkerMessage>) => {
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
      })
      .catch(() => {
        workerBroken.current = true;
      });
    return () => {
      dead = true;
      worker?.terminate();
      workerRef.current = null;
    };
  }, []);

  useEffect(() => {
    const over = (event: DragEvent) => {
      if (!event.dataTransfer?.types.includes("Files")) return;
      event.preventDefault();
      setDragOver(true);
    };
    const leave = (event: DragEvent) => {
      if (event.relatedTarget == null) setDragOver(false);
    };
    const drop = (event: DragEvent) => {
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

  useEffect(() => {
    if (!photo) return;
    const id = ++jobRef.current;
    setBusy(true);
    setProgress(0.05);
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
      worker.postMessage(
        { id, rgba: copy, width: current.width, height: current.height, settings },
        [copy.buffer],
      );
    }, 80);
    return () => window.clearTimeout(timer);
    // paintResult is stable enough via refs; settings and photo retrigger the job.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [photo, settings]);

  useEffect(() => {
    if (!photo) return;
    const frame = frameRef.current;
    if (!frame) return;
    const observer = new ResizeObserver(() => paint());
    observer.observe(frame);
    paint();
    return () => observer.disconnect();
  }, [photo, split, hasResult]);

  function paintResult(rgba: Uint8ClampedArray) {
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
    const maxH = Math.max(220, Math.round(window.innerHeight * (window.innerWidth >= 1024 ? 0.68 : 0.46)));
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

  function mountOriginal(next: LoadedPhoto) {
    const canvas = srcRef.current ?? document.createElement("canvas");
    srcRef.current = canvas;
    canvas.width = next.width;
    canvas.height = next.height;
    const ctx = canvas.getContext("2d");
    ctx?.putImageData(new ImageData(new Uint8ClampedArray(next.rgba), next.width, next.height), 0, 0);
    outRef.current = null;
  }

  async function openSource(source: Blob | string, name: string) {
    setOpening(true);
    setError(null);
    try {
      const loaded = await loadImageSource(source, name);
      mountOriginal(loaded);
      setHasResult(false);
      setLoupePos(null);
      splitRef.current = 0.58;
      setSplit(0.58);
      setSettings(suggestSettings(loaded.rgba, loaded.width, loaded.height));
      setPhoto(loaded);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not open that photo.");
    } finally {
      setOpening(false);
    }
  }

  openRef.current = (source, name) => {
    void openSource(source, name);
  };

  function onFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (file) void openSource(file, file.name);
  }

  function setSplitTo(value: number) {
    const next = Math.min(0.98, Math.max(0.02, value));
    splitRef.current = next;
    setSplit(next);
  }

  function pointFromEvent(event: PointerEvent) {
    const rect = viewRef.current?.getBoundingClientRect();
    if (!rect || rect.width < 1) return null;
    return {
      x: event.clientX - rect.left,
      y: event.clientY - rect.top,
      rx: (event.clientX - rect.left) / rect.width,
      ry: (event.clientY - rect.top) / rect.height,
    };
  }

  function updateLoupe(rx: number, ry: number, x: number, y: number) {
    if (!loupe || rx < 0 || ry < 0 || rx > 1 || ry > 1) return;
    const source = outRef.current ?? srcRef.current;
    const loupeCanvas = loupeRef.current;
    if (!source || !loupeCanvas) return;
    setLoupePos({ x, y });
    const ctx = loupeCanvas.getContext("2d");
    if (!ctx) return;
    const zoom = 2.6;
    const size = loupeCanvas.width;
    const sw = size / zoom;
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(source, rx * source.width - sw / 2, ry * source.height - sw / 2, sw, sw, 0, 0, size, size);
  }

  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    dragging.current = true;
    event.currentTarget.setPointerCapture(event.pointerId);
    const point = pointFromEvent(event);
    if (!point) return;
    setSplitTo(point.rx);
    updateLoupe(point.rx, point.ry, point.x, point.y);
  }

  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    const point = pointFromEvent(event);
    if (!point) return;
    if (dragging.current) setSplitTo(point.rx);
    if (loupe) updateLoupe(point.rx, point.ry, point.x, point.y);
  }

  function onPointerUp() {
    dragging.current = false;
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    setSplitTo(splitRef.current + (event.key === "ArrowLeft" ? -0.04 : 0.04));
  }

  function patch(partial: Partial<RestoreSettings>) {
    setSettings((current) => ({ ...current, ...partial }));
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
    flat.toBlob(
      (blob) => {
        if (!blob) return;
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        const base = photo.name.replace(/\.[^.]+$/, "") || "photo";
        link.href = url;
        link.download = `${base}-unblur.jpg`;
        link.click();
        window.setTimeout(() => URL.revokeObjectURL(url), 4000);
      },
      "image/jpeg",
      0.92,
    );
  }

  const mode = MODES.find((item) => item.id === settings.mode) ?? MODES[2]!;
  const showBefore = split > 0.12;
  const showAfter = split < 0.88;

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-6xl flex-col gap-5 px-4 pt-5 pb-28 lg:px-8 lg:pt-8">
      <header className="flex items-end justify-between gap-3">
        <div>
          <p className="text-xs font-medium tracking-widest text-muted uppercase">On this device</p>
          <h1 className="font-display text-4xl leading-none text-fg italic text-balance">Unblur</h1>
        </div>
        {photo ? (
          <button
            type="button"
            className="inline-flex h-11 items-center gap-2 rounded-md border border-border px-3 text-sm text-fg"
            onClick={() => {
              setPhoto(null);
              setHasResult(false);
              setError(null);
              outRef.current = null;
              srcRef.current = null;
            }}
          >
            <ImagePlus className="size-4" aria-hidden="true" />
            New photo
          </button>
        ) : null}
      </header>
      <p className="max-w-xl text-sm text-pretty text-muted">
        Pull soft focus and camera shake back into a photo. The picture never leaves this device.
      </p>

      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <section className="min-w-0" aria-busy={busy || opening}>
          <div
            ref={frameRef}
            className="flex min-h-64 items-center justify-center rounded-lg border border-border bg-surface"
          >
            {photo ? (
              <div
                ref={stageRef}
                className="relative touch-none"
                onPointerDown={onPointerDown}
                onPointerMove={onPointerMove}
                onPointerUp={onPointerUp}
                onPointerCancel={onPointerUp}
                onKeyDown={onKeyDown}
                tabIndex={0}
                role="slider"
                aria-valuemin={2}
                aria-valuemax={98}
                aria-valuenow={Math.round(split * 100)}
                aria-label="Before and after. Drag, or use the left and right arrow keys."
              >
                <canvas ref={viewRef} className="block rounded-md" />
                {showBefore ? (
                  <span className="pointer-events-none absolute top-3 left-3 rounded-sm bg-bg/80 px-2 py-1 text-xs tracking-wide text-fg uppercase">
                    Before
                  </span>
                ) : null}
                {showAfter ? (
                  <span className="pointer-events-none absolute top-3 right-3 rounded-sm bg-bg/80 px-2 py-1 text-xs tracking-wide text-primary uppercase">
                    After
                  </span>
                ) : null}
                <div
                  className="pointer-events-none absolute inset-y-0 z-10 w-px bg-fg"
                  style={{ left: `${split * 100}%` }}
                />
                <div
                  className="pointer-events-none absolute top-1/2 z-10 flex size-11 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-border bg-bg text-fg"
                  style={{ left: `${split * 100}%` }}
                >
                  <MoveHorizontal className="size-5" aria-hidden="true" />
                </div>
                {busy ? (
                  <div className="absolute inset-x-0 bottom-0 h-1 overflow-hidden bg-border">
                    <div
                      className="h-full origin-left bg-primary"
                      style={{ transform: `scaleX(${Math.max(0.08, Math.min(1, progress))})` }}
                    />
                  </div>
                ) : null}
                <canvas
                  ref={loupeRef}
                  width={132}
                  height={132}
                  className={
                    "pointer-events-none absolute z-20 size-28 rounded-full border-2 border-primary " +
                    (loupe && loupePos ? "" : "hidden")
                  }
                  style={
                    loupePos
                      ? { left: loupePos.x, top: loupePos.y, transform: "translate(-50%, -50%)" }
                      : undefined
                  }
                />
              </div>
            ) : (
              <EmptyStage
                opening={opening}
                onChoose={() => fileRef.current?.click()}
                onCamera={() => cameraRef.current?.click()}
                onSample={(sample) => void openSource(sample.src, sample.name)}
              />
            )}
          </div>
          {photo ? (
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-sm text-muted">
              <p className="min-w-0 truncate">
                <span className="text-fg">{photo.name}</span>
                <span className="tabular-nums">
                  {" "}
                  · {photo.width} × {photo.height}
                </span>
              </p>
              <p aria-live="polite">{busy ? "Restoring detail…" : "Drag to compare"}</p>
            </div>
          ) : null}
          {error ? (
            <p role="alert" className="mt-3 text-sm text-primary">
              {error}
            </p>
          ) : null}
        </section>

        <aside className="flex flex-col gap-4 rounded-lg border border-border bg-surface p-4">
          <div>
            <h2 className="text-sm font-medium text-fg">Tools</h2>
            <p className="mt-1 text-sm text-pretty text-muted">{mode.hint}</p>
          </div>
          <div className="grid grid-cols-3 gap-1 rounded-md bg-bg p-1" role="group" aria-label="Restoration tool">
            {MODES.map((item) => {
              const Icon = item.icon;
              const active = settings.mode === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-pressed={active}
                  disabled={!photo}
                  onClick={() => patch({ mode: item.id })}
                  className={
                    "flex h-14 flex-col items-center justify-center gap-0.5 rounded-md text-xs " +
                    (active ? "bg-surface text-fg" : "text-muted")
                  }
                >
                  <Icon className={active ? "size-4 text-primary" : "size-4"} aria-hidden="true" />
                  {item.label}
                </button>
              );
            })}
          </div>

          {settings.mode === "focus" ? (
            <RangeSlider
              label="Blur size"
              min={0.6}
              max={6}
              step={0.1}
              value={settings.radius}
              display={`${settings.radius.toFixed(1)} px`}
              onChange={(radius) => patch({ radius })}
            />
          ) : null}
          {settings.mode === "shake" ? (
            <>
              <RangeSlider
                label="Streak length"
                min={3}
                max={36}
                step={1}
                value={settings.shake}
                display={`${Math.round(settings.shake)} px`}
                onChange={(shake) => patch({ shake })}
              />
              <RangeSlider
                label="Direction"
                min={0}
                max={180}
                step={1}
                value={settings.angle}
                display={`${Math.round(settings.angle)}°`}
                onChange={(angle) => patch({ angle })}
                accessory={
                  <span className="inline-flex size-7 items-center justify-center">
                    <span
                      className="block h-px w-4 bg-primary"
                      style={{ transform: `rotate(${settings.angle}deg)` }}
                    />
                  </span>
                }
              />
            </>
          ) : null}
          <RangeSlider
            label="Restore"
            min={0}
            max={1}
            step={0.01}
            value={settings.restore}
            display={`${Math.round(settings.restore * 100)}`}
            onChange={(restore) => patch({ restore })}
          />
          <RangeSlider
            label="Calm grain"
            min={0}
            max={1}
            step={0.01}
            value={settings.quiet}
            display={`${Math.round(settings.quiet * 100)}`}
            onChange={(quiet) => patch({ quiet })}
          />
          <RangeSlider
            label="Pop"
            min={0}
            max={1}
            step={0.01}
            value={settings.pop}
            display={`${Math.round(settings.pop * 100)}`}
            onChange={(pop) => patch({ pop })}
          />

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={!photo || opening}
              onClick={() => {
                if (!photo) return;
                setSettings(suggestSettings(photo.rgba, photo.width, photo.height));
              }}
              className="inline-flex h-11 items-center justify-center gap-2 rounded-md border border-border text-sm text-fg disabled:opacity-40"
            >
              <Sparkles className="size-4 text-primary" aria-hidden="true" />
              Suggest
            </button>
            <button
              type="button"
              disabled={!photo}
              onClick={() => setSettings(DEFAULT_SETTINGS)}
              className="inline-flex h-11 items-center justify-center gap-2 rounded-md border border-border text-sm text-fg disabled:opacity-40"
            >
              <RotateCcw className="size-4" aria-hidden="true" />
              Reset
            </button>
          </div>
          <button
            type="button"
            aria-pressed={loupe}
            disabled={!photo}
            onClick={() => setLoupe((value) => !value)}
            className={
              "inline-flex h-11 items-center justify-center gap-2 rounded-md border text-sm disabled:opacity-40 " +
              (loupe ? "border-primary text-primary" : "border-border text-fg")
            }
          >
            <SunMedium className="size-4" aria-hidden="true" />
            {loupe ? "Loupe on" : "Loupe"}
          </button>
          <button
            type="button"
            disabled={!photo || opening}
            onClick={save}
            className="inline-flex h-12 items-center justify-center gap-2 rounded-md bg-primary text-base font-medium text-bg disabled:opacity-40"
          >
            <Download className="size-5" aria-hidden="true" />
            Save photo
          </button>
          <p className="text-xs text-pretty text-muted">
            JPEG, long edge kept at {photo ? Math.max(photo.width, photo.height) : "1,200"} px or under.
            Heavy blur can only come partway back — nudge the sliders while you watch the seam.
          </p>
        </aside>
      </div>

      <input ref={fileRef} className="sr-only" type="file" accept="image/*" onChange={onFile} />
      <input
        ref={cameraRef}
        className="sr-only"
        type="file"
        accept="image/*"
        capture="environment"
        onChange={onFile}
      />

      {dragOver ? (
        <div className="pointer-events-none fixed inset-0 z-30 flex items-center justify-center bg-bg/85 p-6">
          <div className="flex h-44 w-full max-w-md items-center justify-center rounded-lg border-2 border-dashed border-primary font-display text-3xl text-fg italic">
            Drop to unblur
          </div>
        </div>
      ) : null}
    </main>
  );
}

function EmptyStage({
  opening,
  onChoose,
  onCamera,
  onSample,
}: {
  opening: boolean;
  onChoose: () => void;
  onCamera: () => void;
  onSample: (sample: (typeof SAMPLES)[number]) => void;
}) {
  return (
    <div className="flex w-full flex-col items-center gap-5 px-4 py-8 text-center">
      <Aperture className="size-10 text-primary" strokeWidth={1.5} aria-hidden="true" />
      <div>
        <h2 className="font-display text-3xl text-balance text-fg italic">Drop a soft photo</h2>
        <p className="mt-2 text-sm text-pretty text-muted">JPEG, PNG, or a shot from the camera.</p>
      </div>
      <div className="flex w-full max-w-sm flex-col gap-2 sm:flex-row sm:justify-center">
        <button
          type="button"
          onClick={onChoose}
          disabled={opening}
          className="inline-flex h-12 flex-1 items-center justify-center gap-2 rounded-md bg-primary px-4 font-medium text-bg disabled:opacity-40"
        >
          <ImagePlus className="size-5" aria-hidden="true" />
          {opening ? "Opening…" : "Choose photo"}
        </button>
        <button
          type="button"
          onClick={onCamera}
          disabled={opening}
          className="inline-flex h-12 flex-1 items-center justify-center gap-2 rounded-md border border-border px-4 text-fg disabled:opacity-40"
        >
          <Camera className="size-5" aria-hidden="true" />
          Camera
        </button>
      </div>
      <div className="w-full max-w-md">
        <p className="mb-3 text-xs tracking-widest text-muted uppercase">Or try a sample</p>
        <div className="grid grid-cols-3 gap-2">
          {SAMPLES.map((sample) => (
            <button
              key={sample.name}
              type="button"
              onClick={() => onSample(sample)}
              disabled={opening}
              className="group text-left disabled:opacity-40"
            >
              <img
                src={sample.src}
                alt=""
                className="aspect-4/3 w-full rounded-md object-cover"
              />
              <span className="mt-1.5 block text-xs text-muted group-hover:text-fg">{sample.label}</span>
            </button>
          ))}
        </div>
        <p className="mt-3 text-xs text-muted">Samples from Unsplash.</p>
      </div>
    </div>
  );
}
