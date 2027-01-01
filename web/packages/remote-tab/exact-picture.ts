import type { BrowserViewCommand, BrowserViewEvent } from "@dokod/sdk";

type Part = Extract<BrowserViewEvent, { type: "exact_picture" }>;
type Request = Omit<Extract<BrowserViewCommand, { type: "exact_picture" }>, "type" | "tab_id">;

/** How often the video of a page is looked at, to tell whether that rests. */
const lookMs = 300;
/** So many looks alike make a page rest. Together they take longer than a caret takes to blink. */
const restingLooks = 3;
// One pixel of a look is about the mean of 8 x 8 of a usual page. That evens out what the encoder
// still improves, while a thin line or a row that lights up shows.
const lookWidth = 360;
const lookHeight = 225;
const visibleDifference = 4;

function createLook(): CanvasRenderingContext2D {
  const canvas = document.createElement("canvas");
  canvas.width = lookWidth;
  canvas.height = lookHeight;
  const look = canvas.getContext("2d", { willReadFrequently: true })!;
  look.imageSmoothingQuality = "medium"; // The default skips most pixels.
  return look;
}

/**
 * Lays the exact picture of a page that rests over its video, which always loses some color and
 * detail. Once the video shows a change, the picture goes.
 */
export class ExactPicture {
  readonly element = document.createElement("img");
  readonly #video: HTMLVideoElement;
  readonly #request: (request: Request) => Promise<void>;
  #look: CanvasRenderingContext2D | undefined;
  #timer: ReturnType<typeof setInterval> | undefined;
  #frame = 0;
  /** What the video showed when it last changed. */
  #seen: Uint8ClampedArray | undefined;
  #alike = 0;
  /** Numbers the pictures, so that no part of an earlier one gets into this one. */
  #seq = 0;
  /** The parts so far, in base64. */
  #data = "";

  constructor(video: HTMLVideoElement, request: (request: Request) => Promise<void>) {
    this.#video = video;
    this.#request = request;
    this.element.className = "remote-tab-exact";
    this.element.alt = "";
    this.element.hidden = true;
    this.element.onload = () => (this.element.hidden = false);
  }

  start(): void {
    this.#timer ??= setInterval(() => {
      if (this.#alike === restingLooks || document.visibilityState !== "visible" || !this.#video.checkVisibility()) return;
      if (this.#changed() || ++this.#alike < restingLooks) return;
      this.#watchFrames();
      this.#ask(0);
    }, lookMs);
  }

  /** Does nothing for a view that shows no video, whose browser may not have what this uses. */
  stop(): void {
    if (this.#timer === undefined) return;
    clearInterval(this.#timer);
    this.#timer = undefined;
    this.#startOver();
  }

  part({ seq, offset, size, data }: Part): void {
    if (seq !== this.#seq || offset !== this.#received) return;
    this.#data += data;
    if (this.#received < size) this.#ask(this.#received);
    else this.element.src = "data:image/png;base64," + this.#data;
  }

  /** Only the last part has padding. */
  get #received(): number {
    return (this.#data.length / 4) * 3;
  }

  #ask(offset: number): void {
    const seq = this.#seq;
    this.#request({ seq, offset }).catch(() => {
      if (seq === this.#seq) this.#startOver();
    });
  }

  #changed(): boolean {
    const look = (this.#look ??= createLook());
    look.drawImage(this.#video, 0, 0, lookWidth, lookHeight);
    const { data } = look.getImageData(0, 0, lookWidth, lookHeight), seen = this.#seen;
    if (seen && !data.some((value, index) => Math.abs(value - seen[index]!) > visibleDifference)) return false;
    this.#seen = data;
    this.#startOver();
    return true;
  }

  #startOver(): void {
    this.#video.cancelVideoFrameCallback(this.#frame);
    this.element.hidden = true;
    this.element.removeAttribute("src");
    this.#alike = 0;
    this.#seq++;
    this.#data = "";
  }

  #watchFrames(): void {
    this.#frame = this.#video.requestVideoFrameCallback(() => {
      if (!this.#changed()) this.#watchFrames();
    });
  }
}
