import { MAX_EDGE } from "./engine";

export type LoadedPhoto = {
  name: string;
  width: number;
  height: number;
  rgba: Uint8ClampedArray;
};

export async function loadImageSource(source: Blob | string, name: string): Promise<LoadedPhoto> {
  const blob = typeof source === "string" ? await fetchBlob(source) : source;
  let bitmap: ImageBitmap;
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
    const image = ctx.getImageData(0, 0, width, height);
    return { name, width, height, rgba: image.data };
  } finally {
    bitmap.close();
  }
}

async function fetchBlob(url: string): Promise<Blob> {
  const res = await fetch(url);
  if (!res.ok) throw new Error("Could not open that photo.");
  return res.blob();
}
