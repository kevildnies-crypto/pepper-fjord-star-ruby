import { restoreRgba, type RestoreSettings } from "./engine";

type Job = {
  id: number;
  rgba: Uint8ClampedArray;
  width: number;
  height: number;
  settings: RestoreSettings;
};

const scope = globalThis as unknown as {
  onmessage: ((event: MessageEvent<Job>) => void) | null;
  postMessage: (message: unknown, transfer?: Transferable[]) => void;
};

let latest: Job | null = null;
let busy = false;

scope.onmessage = (event) => {
  latest = event.data;
  drain();
};

function drain() {
  if (busy || !latest) return;
  const job = latest;
  latest = null;
  busy = true;
  try {
    const rgba = restoreRgba(job.rgba, job.width, job.height, job.settings, (progress) => {
      scope.postMessage({ kind: "progress", id: job.id, progress });
    });
    scope.postMessage({ kind: "done", id: job.id, rgba }, [rgba.buffer]);
  } catch (err) {
    scope.postMessage({
      kind: "error",
      id: job.id,
      error: err instanceof Error ? err.message : "Could not restore this photo.",
    });
  } finally {
    busy = false;
    drain();
  }
}
