import type { AvatarImages } from "../../ports/avatarPorts";
import type { CropArea } from "../../contract";

async function decode(url: string, signal: AbortSignal): Promise<HTMLImageElement> {
  const image = new Image();
  const abort = () => { image.src = ""; };
  signal.throwIfAborted();
  signal.addEventListener("abort", abort, { once: true });
  try { image.src = url; await image.decode(); signal.throwIfAborted(); return image; }
  finally { signal.removeEventListener("abort", abort); }
}

export function createBrowserAvatarImages(): AvatarImages {
  return {
    async read(file, signal) {
      const url = URL.createObjectURL(file);
      try {
        const image = await decode(url, signal);
        const width = image.naturalWidth, height = image.naturalHeight;
        image.src = "";
        if (!width || !height || width * height > 40_000_000) throw new Error("Invalid image dimensions");
        return { url, width, height };
      } catch (error) { URL.revokeObjectURL(url); throw error; }
    },
    async crop(source, area: CropArea, signal) {
      if (![area.x, area.y, area.width, area.height].every(Number.isFinite) || area.x < 0 || area.y < 0 || area.width <= 0 || area.height <= 0 || area.x + area.width > source.width + 1 || area.y + area.height > source.height + 1) throw new Error("Invalid crop area");
      const image = await decode(source.url, signal);
      try {
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = 512;
        const context = canvas.getContext("2d");
        if (!context) throw new Error("Avatar canvas unavailable");
        context.drawImage(image, area.x, area.y, area.width, area.height, 0, 0, 512, 512);
        const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob(value => value ? resolve(value) : reject(new Error("Avatar encoding failed")), "image/png"));
        signal.throwIfAborted();
        return blob;
      } finally { image.src = ""; }
    },
    release(source) { URL.revokeObjectURL(source.url); },
  };
}
