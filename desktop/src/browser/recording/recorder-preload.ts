import { ipcRenderer } from "electron";

import type { RecorderInput } from "./recording.ts";

/** Films a tab in a window that nobody sees, and hands the MP4 to the main process piece by piece. */
ipcRenderer.once("browser-recorder:start", async (_event, { sourceId, width, height, fps, bitsPerSecond }: RecorderInput) => {
  let sent: Promise<void> = Promise.resolve();
  const end = (error?: unknown) => void sent.then(() => ipcRenderer.send("browser-recorder:ended", error ? String(error) : undefined));
  try {
    const tab = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {
        // With one fixed size, a page that changes its own size gets bars and the file stays valid.
        mandatory: {
          chromeMediaSource: "tab", chromeMediaSourceId: sourceId,
          minWidth: width, maxWidth: width, minHeight: height, maxHeight: height, maxFrameRate: fps,
        },
      } as MediaTrackConstraints,
    });
    const video = Object.assign(document.createElement("video"), { muted: true, srcObject: tab });
    await video.play();
    // The tab gives no pictures while nothing moves in it, and the file would end with the last one.
    // So the recorder gets the current picture at a steady rate.
    const canvas = Object.assign(document.createElement("canvas"), { width, height });
    const context = canvas.getContext("2d", { alpha: false })!;
    const steady = canvas.captureStream(0);
    const [track] = steady.getVideoTracks() as CanvasCaptureMediaStreamTrack[];
    const draw = () => {
      context.drawImage(video, 0, 0, width, height);
      track!.requestFrame();
    };
    const recorder = new MediaRecorder(steady, {
      mimeType: "video/mp4;codecs=avc1.640028",
      videoBitsPerSecond: bitsPerSecond,
      // The file has a piece for each key frame, and by default those come more than ten seconds apart.
      videoKeyFrameIntervalDuration: 2000,
    } as MediaRecorderOptions);
    recorder.ondataavailable = ({ data }) => {
      sent = sent.then(async () => ipcRenderer.send("browser-recorder:data", new Uint8Array(await data.arrayBuffer())));
    };
    let timer = 0;
    const stop = () => {
      clearInterval(timer);
      if (recorder.state !== "inactive") recorder.stop();
    };
    let first = 0;
    // Comes when the first picture has arrived.
    recorder.onstart = () => ipcRenderer.send("browser-recorder:started", performance.now() - first);
    recorder.onerror = (event) => end((event as unknown as { error?: unknown }).error ?? "MediaRecorder failed");
    recorder.onstop = () => end();
    ipcRenderer.once("browser-recorder:stop", stop);
    // The tab closed or crashed.
    tab.getVideoTracks()[0]!.onended = stop;
    // In pieces, for the size limit, and so that a crash keeps what came before it.
    recorder.start(1000);
    first = performance.now();
    draw();
    timer = window.setInterval(draw, 1000 / fps);
  } catch (error) {
    end(error);
  }
});
