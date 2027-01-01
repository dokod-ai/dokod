import { decodeTiff } from "./decode.ts";
self.onmessage = (event) => {
  try {
    const pages = decodeTiff(event.data);
    self.postMessage(
      { pages },
      { transfer: pages.map((page) => page.rgba.buffer) }
    );
  } catch (error) {
    self.postMessage({
      error: error instanceof Error ? error.message : "TIFF decoding failed."
    });
  }
};
