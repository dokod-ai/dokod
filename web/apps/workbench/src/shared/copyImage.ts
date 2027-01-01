async function drawToPng(
  drawable: CanvasImageSource,
  width: number,
  height: number,
): Promise<Blob | null> {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.drawImage(drawable, 0, 0, width, height);
  return new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
}

/** The page CSP blocks fetching data: and blob: URLs, and an SVG cannot become an ImageBitmap. */
async function decodePageUrlToPng(url: string): Promise<Blob | null> {
  const image = new Image();
  image.src = url;
  await image.decode();
  return drawToPng(image, image.naturalWidth, image.naturalHeight);
}

async function fetchImageAsPng(url: string): Promise<Blob | null> {
  const response = await fetch(url, { mode: "cors", credentials: "omit" });
  if (!response.ok) return null;
  const blob = await response.blob();
  if (blob.type === "image/png") return blob;
  const bitmap = await createImageBitmap(blob);
  try {
    return await drawToPng(bitmap, bitmap.width, bitmap.height);
  } finally {
    bitmap.close();
  }
}

async function readImageAsPng(url: string | (() => Promise<string>)): Promise<Blob> {
  const resolved = typeof url === "string" ? url : await url();
  const blob = /^(?:data|blob):/.test(resolved)
    ? await decodePageUrlToPng(resolved)
    : await fetchImageAsPng(resolved);
  if (!blob) throw new Error("The image cannot be read");
  return blob;
}

/**
 * False when this browser cannot copy images; rejects when the image cannot be read or written.
 * Call it directly from the click: Safari refuses a write that starts after the image has loaded,
 * so the write starts at once and the image follows as a promise.
 */
export async function copyImageUrlToClipboard(
  url: string | (() => Promise<string>),
): Promise<boolean> {
  if (
    typeof navigator === "undefined" ||
    !navigator.clipboard ||
    typeof ClipboardItem === "undefined"
  ) {
    return false;
  }
  await navigator.clipboard.write([new ClipboardItem({ "image/png": readImageAsPng(url) })]);
  return true;
}
