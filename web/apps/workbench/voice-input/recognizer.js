// Voice input recognizer: a classic Web Worker that turns microphone audio into text on the
// user's own device; audio never leaves the browser. The page runs it as a blob worker after the
// sherpa-onnx runtime's two scripts, which define `SherpaOnnx` and the recognizers, and hands it
// the runtime's WebAssembly module and one language package as bytes. The desktop shell installs
// both and gives them to the page; nothing here is fetched by URL. The Workbench talks to it
// through the messages below (see src/shared/voiceInput/voiceInputEngine.ts).
//
//   in   { type: "load", package: { id, kind, modelType, files: [{ role, name }] },
//          wasm: Uint8Array, files: Uint8Array[],    (one entry per package file, same order)
//          punctuation?: Uint8Array }                (the punctuation model, for a package that needs it)
//        { type: "audio", session, sampleRate, samples: Float32Array }
//        { type: "finish", session }
//        { type: "cancel", session }
//   out  { type: "ready" }
//        { type: "load-failed" }
//        { type: "partial", session, text }
//        { type: "transcript", session, text }
//        { type: "failed", session }
//
// `kind` is "streaming" (the model answers while the user speaks and emits partial results) or
// "offline" (the model answers once the utterance has ended, so the first text is the transcript).
"use strict";

const FEATURE_SAMPLE_RATE = 16000;
// The encoder emits its last frames only after it has seen this much trailing audio.
const TAIL_SECONDS = 0.6;
/**
 * Most models read naturally with their own casing and punctuation. These spell words in capitals
 * or without punctuation, so their text is folded to lower case like a plain keyboard sentence.
 */
const LOWERCASE_PACKAGES = new Set([
  "zh-en-streaming",
  "vi-zipformer-offline",
  "vi-offline", // Desktop clients that ship an older catalog still offer it.
  "ru-streaming",
  "ru-offline",
]);

let loading = null;
/** `{ kind, packageId, whisper, lowercase, online, offline, punctuator }` once a package is loaded. */
let recognizer = null;
/** The one utterance in flight: audio waits in `chunks` until the model can take it. */
let active = null;
let pumping = false;

function onlineModelConfig(modelType) {
  const config = {
    transducer: { encoder: "", decoder: "", joiner: "" },
    paraformer: { encoder: "", decoder: "" },
    zipformer2Ctc: { model: "" },
    nemoCtc: { model: "" },
    toneCtc: { model: "" },
    tokens: "/tokens",
    numThreads: 1,
    provider: "cpu",
    debug: 0,
    modelType: "",
    modelingUnit: "cjkchar",
    bpeVocab: "",
  };
  if (modelType === "transducer") {
    config.transducer = { encoder: "/encoder", decoder: "/decoder", joiner: "/joiner" };
  } else if (modelType === "paraformer") {
    config.paraformer = { encoder: "/encoder", decoder: "/decoder" };
  } else if (modelType === "zipformer2Ctc") {
    config.zipformer2Ctc = { model: "/model" };
  } else if (modelType === "toneCtc") {
    config.toneCtc = { model: "/model" };
  } else if (modelType === "nemoCtc") {
    config.nemoCtc = { model: "/model" };
  } else {
    throw new Error(`unsupported streaming model type: ${modelType}`);
  }
  return config;
}

function offlineModelConfig(modelType) {
  const config = {
    featConfig: { sampleRate: FEATURE_SAMPLE_RATE, featureDim: 80 },
    modelConfig: {
      transducer: { encoder: "", decoder: "", joiner: "" },
      paraformer: { model: "" },
      zipformerCtc: { model: "" },
      wenetCtc: { model: "" },
      nemoCtc: { model: "" },
      whisper: {
        encoder: "",
        decoder: "",
        language: "",
        task: "transcribe",
        tailPaddings: 1000,
        enableTokenTimestamps: 0,
        enableSegmentTimestamps: 0,
      },
      senseVoice: { model: "", language: "auto", useInverseTextNormalization: 1 },
      canary: { encoder: "", decoder: "", srcLang: "en", tgtLang: "en", usePnc: 1 },
      tokens: "/tokens",
      numThreads: 1,
      provider: "cpu",
      debug: 0,
      modelType: "",
      modelingUnit: "",
      bpeVocab: "",
    },
    decodingMethod: "greedy_search",
    maxActivePaths: 4,
    hotwordsFile: "",
    hotwordsScore: 1.5,
    blankPenalty: 0,
    ruleFsts: "",
    ruleFars: "",
  };
  const model = config.modelConfig;
  if (modelType === "transducer") {
    model.transducer = { encoder: "/encoder", decoder: "/decoder", joiner: "/joiner" };
  } else if (modelType === "paraformer") {
    model.paraformer = { model: "/model" };
  } else if (modelType === "zipformerCtc") {
    model.zipformerCtc = { model: "/model" };
  } else if (modelType === "wenetCtc") {
    model.wenetCtc = { model: "/model" };
  } else if (modelType === "nemoCtc") {
    model.nemoCtc = { model: "/model" };
  } else if (modelType === "senseVoice") {
    model.senseVoice = { model: "/model", language: "auto", useInverseTextNormalization: 1 };
  } else if (modelType === "whisper") {
    model.whisper = { ...model.whisper, encoder: "/encoder", decoder: "/decoder" };
  } else if (modelType === "canary") {
    model.canary = { encoder: "/encoder", decoder: "/decoder", srcLang: "en", tgtLang: "en", usePnc: 1 };
  } else {
    throw new Error(`unsupported offline model type: ${modelType}`);
  }
  return config;
}

/**
 * The punctuation model, for packages whose own vocabulary has no punctuation marks. Answers the
 * text it is given with marks written into it; null when the runtime cannot load or run the model.
 * Recognition goes on without it.
 */
function createPunctuator(runtime, model) {
  let handle = 0;
  const attempt = (run) => {
    try {
      return run();
    } catch {
      handle = 0;
      return null;
    }
  };
  runtime.FS.writeFile("/punctuation", model, { canOwn: true });
  const text = (value) => {
    const size = runtime.lengthBytesUTF8(value) + 1;
    const pointer = runtime._malloc(size);
    runtime.stringToUTF8(value, pointer, size);
    return pointer;
  };
  // SherpaOnnxOfflinePunctuationConfig: { ct_transformer, num_threads, debug, provider }.
  const path = text("/punctuation");
  const provider = text("cpu");
  const config = runtime._malloc(16);
  [path, 1, 0, provider].forEach((value, index) => runtime.setValue(config + index * 4, value, "i32"));
  handle = attempt(() => runtime._SherpaOnnxCreateOfflinePunctuation(config));
  for (const pointer of [path, provider, config]) runtime._free(pointer);
  runtime.FS.unlink("/punctuation");
  if (!handle) return null;
  return (spoken) => {
    if (!handle) return null;
    return attempt(() => {
      const input = text(spoken);
      const output = runtime._SherpaOfflinePunctuationAddPunct(handle, input);
      runtime._free(input);
      const written = runtime.UTF8ToString(output);
      runtime._SherpaOfflinePunctuationFreeText(output);
      return written;
    });
  };
}

async function load(pkg, wasm, buffers, punctuation) {
  if (pkg.kind !== "streaming" && pkg.kind !== "offline") throw new Error(`unknown package kind: ${pkg.kind}`);
  if (typeof SherpaOnnx !== "function") throw new Error("the sherpa-onnx runtime is missing");
  const files = pkg.files;
  if (!(wasm instanceof Uint8Array) || !Array.isArray(buffers) || buffers.length !== files.length) {
    throw new Error("the package bytes do not match its files");
  }
  const runtime = await SherpaOnnx({ wasmBinary: wasm, print() {}, printErr() {} });
  for (const [index, file] of files.entries()) {
    runtime.FS.writeFile(`/${file.role}`, buffers[index], { canOwn: true });
  }
  const created =
    pkg.kind === "streaming"
      ? createOnlineRecognizer(runtime, {
          featConfig: { sampleRate: FEATURE_SAMPLE_RATE, featureDim: 80 },
          modelConfig: onlineModelConfig(pkg.modelType),
          decodingMethod: "greedy_search",
          maxActivePaths: 4,
          enableEndpoint: 0,
          rule1MinTrailingSilence: 2.4,
          rule2MinTrailingSilence: 1.2,
          rule3MinUtteranceLength: 20,
          hotwordsFile: "",
          hotwordsScore: 1.5,
          ctcFstDecoderConfig: { graph: "", maxActive: 3000 },
          ruleFsts: "",
          ruleFars: "",
        })
      : new OfflineRecognizer(offlineModelConfig(pkg.modelType), runtime);
  if (!created.handle) throw new Error("recognizer was not created");
  // The runtime holds its own copy of the model now.
  for (const file of files) runtime.FS.unlink(`/${file.role}`);
  recognizer = {
    kind: pkg.kind,
    packageId: pkg.id,
    whisper: pkg.modelType === "whisper",
    lowercase: LOWERCASE_PACKAGES.has(pkg.id),
    online: pkg.kind === "streaming" ? created : null,
    offline: pkg.kind === "offline" ? created : null,
    punctuator: punctuation ? createPunctuator(runtime, punctuation) : null,
  };
}

/** Starts loading the package named by a `load` message; a repeated load of the same one is a no-op. */
function requestLoad({ package: pkg, wasm, files, punctuation }) {
  if (recognizer) {
    if (recognizer.packageId === pkg.id) self.postMessage({ type: "ready" });
    return;
  }
  if (loading) return;
  loading = load(pkg, wasm, files, punctuation).then(
    () => {
      loading = null;
      self.postMessage({ type: "ready" });
      void pump();
    },
    (error) => {
      loading = null;
      console.error("[voice-input] load failed", error);
      self.postMessage({ type: "load-failed" });
    },
  );
}

function newUtterance(session) {
  return {
    session,
    chunks: [],
    stream: null,
    sampleRate: FEATURE_SAMPLE_RATE,
    finishing: false,
    /** The words last recognized, and for how many seconds of audio they have not changed. */
    heard: "",
    quiet: 0,
    partial: "",
    partialAt: 0,
    /** Where the marks go in the words last given to the punctuation model. */
    punctuated: null,
    // Offline utterances keep their samples until the end, when they are decoded in one go.
    samples: [],
    length: 0,
  };
}

function release(utterance) {
  utterance.stream?.free();
  utterance.stream = null;
  utterance.chunks.length = 0;
  utterance.samples.length = 0;
  if (active === utterance) active = null;
}

/** What the recognizer has heard so far. */
function heardText(utterance, result) {
  const text = String(result?.text ?? "").trim();
  return recognizer.lowercase ? text.toLowerCase() : text;
}

/** Marks the punctuation model writes. */
const MODEL_MARK = /[，。？、]/u;
/** Marks between words; not the ones inside a number or an address. */
const SENTENCE_MARK = /[，。？！、；：…]|[,.?!;:](?=[,.?!;:]*(?:\s|$|\p{Script=Han}))/gu;
const NARROW_MARKS = { "，": ",", "、": ",", "。": ".", "？": "?" };

/**
 * After how many letters the model puts which mark, or null when its answer is not these words.
 * The model respaces Latin words and takes numbers and addresses apart, so only the places of
 * its marks are used and never its spelling. Marks already in the text would be doubled by it.
 */
function findMarks(text) {
  const spoken = text.replace(SENTENCE_MARK, " ").trim();
  const letters = [...spoken.replace(/\s+/gu, "")];
  const answer = letters.length > 0 ? recognizer.punctuator(spoken) : "";
  if (answer === null) return null;
  const marks = new Map();
  let count = 0;
  for (const char of answer) {
    if (/\s/u.test(char)) continue;
    if (MODEL_MARK.test(char)) {
      if (count > 0 && !marks.has(count)) marks.set(count, char);
    } else if (char.toLowerCase() === letters[count]?.toLowerCase()) {
      count += 1;
    } else {
      return null;
    }
  }
  return count === letters.length ? marks : null;
}

/**
 * Writes the model's marks into the recognized words, which otherwise stay as they are. The mark
 * after the last word is written only once the sentence is over: the model always ends its answer
 * with one, also in the middle of a sentence.
 */
function punctuate(utterance, text, ended) {
  if (!recognizer.punctuator || !text) return text;
  if (utterance.punctuated?.text !== text) utterance.punctuated = { text, marks: findMarks(text) };
  const { marks } = utterance.punctuated;
  if (!marks) return text;
  const own = new Set(Array.from(text.matchAll(SENTENCE_MARK), (match) => match.index));
  let written = "";
  /** Since the last mark; a mark between Latin words is a narrow one. */
  let clause = "";
  let count = 0;
  let index = 0;
  for (const char of text) {
    const at = index;
    index += char.length;
    if (own.has(at)) {
      written += char;
      clause = "";
      continue;
    }
    // A wide mark brings its own space.
    if (/\s/u.test(char)) {
      if (!MODEL_MARK.test(written.at(-1) ?? "")) written += char;
      continue;
    }
    written += char;
    clause += char;
    count += 1;
    const mark = marks.get(count);
    if (!mark) continue;
    const rest = text.slice(index);
    const next = rest.search(/\S/u);
    if (next < 0 ? !ended : own.has(index + next)) continue;
    const wide = UNSPACED.test(clause) || (next >= 0 && UNSPACED.test(rest[next]));
    written += wide ? mark : NARROW_MARKS[mark];
    if (!wide && next === 0) written += " ";
    clause = "";
  }
  return written;
}

function decodeOnline(utterance) {
  const { online } = recognizer;
  while (online.isReady(utterance.stream)) online.decode(utterance.stream);
}

/**
 * Tells the page what has been heard so far, so the draft fills in while the user is still
 * talking. Partial results rewrite themselves as more audio arrives, so the page replaces the
 * previous guess rather than appending to it. The interval keeps a fast model from flooding the
 * page with updates it cannot draw.
 */
const PARTIAL_INTERVAL_MS = 120;
/** Hearing nothing new for this long ends the sentence, as far as the user can tell by now. */
const SENTENCE_PAUSE_SECONDS = 0.6;
function publishPartial(utterance, seconds, now) {
  const heard = heardText(utterance, recognizer.online.getResult(utterance.stream));
  utterance.quiet = heard === utterance.heard ? utterance.quiet + seconds : 0;
  utterance.heard = heard;
  if (now - utterance.partialAt < PARTIAL_INTERVAL_MS) return;
  const text = punctuate(utterance, heard, utterance.quiet >= SENTENCE_PAUSE_SECONDS);
  if (text === utterance.partial) return;
  utterance.partialAt = now;
  utterance.partial = text;
  self.postMessage({ type: "partial", session: utterance.session, text });
}

/** Length of the pieces whose loudness tells speech from a pause. */
const FRAME_SECONDS = 0.1;
/** A pause at least this long splits an offline utterance. */
const PAUSE_SECONDS = 1.5;
/** Loudness below which nothing was said; models make words up when given silence. */
const SILENT_LEVEL = 0.002;
/** How long, all told, a loudness must be reached to count as speech, be it a few words, not a knock. */
const SPEECH_SECONDS = 0.5;
/** Quiet kept on both sides of the speech between two pauses. */
const PAUSE_MARGIN_SECONDS = 0.4;

/**
 * The stretches of speech between long pauses. Offline models tend to drop everything said after
 * a long silence, so each stretch is decoded on its own. A pause must be quiet both against the
 * room's own noise and against the loudest speech; a recording without one stays whole,
 * and one that is silent throughout has no stretches.
 */
function splitAtPauses(samples, sampleRate) {
  const size = Math.round(sampleRate * FRAME_SECONDS);
  const levels = [];
  for (let start = 0; start < samples.length; start += size) {
    const end = Math.min(samples.length, start + size);
    let squares = 0;
    for (let index = start; index < end; index += 1) squares += samples[index] * samples[index];
    levels.push(Math.sqrt(squares / (end - start)));
  }
  const sorted = levels.slice().sort((left, right) => left - right);
  if (!(sorted.at(-1) > SILENT_LEVEL)) return [];
  const floor = sorted[Math.floor(sorted.length * 0.1)] ?? 0;
  const loud = sorted[Math.max(0, sorted.length - Math.round(SPEECH_SECONDS / FRAME_SECONDS))] ?? 0;
  const quiet = Math.max(Math.min(floor * 2.5, loud * 0.1), SILENT_LEVEL);
  const longest = Math.round(PAUSE_SECONDS / FRAME_SECONDS);
  const margin = Math.round(PAUSE_MARGIN_SECONDS / FRAME_SECONDS);
  const parts = [];
  let first = -1;
  let last = -1;
  const close = () => {
    if (first < 0) return;
    parts.push(samples.subarray(Math.max(0, first - margin) * size, (last + 1 + margin) * size));
    first = -1;
  };
  levels.forEach((level, index) => {
    if (level <= quiet) return;
    if (index - last > longest) close();
    if (first < 0) first = index;
    last = index;
  });
  close();
  return parts.length > 0 ? parts : [samples];
}

/** Whisper hears only the first 30 s it is given; the rest would be lost without a word. */
const WHISPER_LONGEST_SECONDS = 29;
/** A longer stretch is cut before this point, so that what follows is not just a scrap. */
const WHISPER_WINDOW_SECONDS = 28;
/** How far back from a full window the quietest moment to cut at is looked for. */
const WINDOW_CUT_SECONDS = 8;

/** The middle of the quietest frame shortly before `limit`. */
function quietestPoint(samples, limit, sampleRate) {
  const size = Math.round(sampleRate * FRAME_SECONDS);
  let best = limit;
  let least = Infinity;
  for (let start = limit - Math.round(sampleRate * WINDOW_CUT_SECONDS); start + size <= limit; start += size) {
    let squares = 0;
    for (let index = start; index < start + size; index += 1) squares += samples[index] * samples[index];
    if (squares <= least) {
      least = squares;
      best = start + Math.round(size / 2);
    }
  }
  return best;
}

/** Cuts stretches of speech too long for Whisper to hear whole. */
function cutForWhisper(parts, sampleRate) {
  const limit = sampleRate * WHISPER_WINDOW_SECONDS;
  const pieces = [];
  for (let rest of parts) {
    while (rest.length > sampleRate * WHISPER_LONGEST_SECONDS) {
      const cut = quietestPoint(rest, limit, sampleRate);
      pieces.push(rest.subarray(0, cut));
      rest = rest.subarray(cut);
    }
    pieces.push(rest);
  }
  return pieces;
}

/** Scripts written without spaces between words. */
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\u3000-\u303f\uff00-\uffef]/u;
function joinText(left, right) {
  if (!left || !right) return left || right;
  return left + (UNSPACED.test(left.at(-1)) || UNSPACED.test(right[0]) ? "" : " ") + right;
}

function decodeOffline(utterance, samples) {
  const { offline } = recognizer;
  const stream = offline.createStream();
  try {
    if (samples.length > 0) stream.acceptWaveform(utterance.sampleRate, samples);
    offline.decode(stream);
    return heardText(utterance, offline.getResult(stream));
  } finally {
    stream.free();
  }
}

/** Decodes an offline utterance once it has ended. */
function finishOffline(utterance) {
  const samples = new Float32Array(utterance.length);
  let offset = 0;
  for (const chunk of utterance.samples) {
    samples.set(chunk.samples, offset);
    offset += chunk.samples.length;
  }
  const speech = splitAtPauses(samples, utterance.sampleRate);
  return (recognizer.whisper ? cutForWhisper(speech, utterance.sampleRate) : speech)
    .map((part) => decodeOffline(utterance, part))
    .reduce(joinText, "");
}

/** Feeds queued audio one chunk per task, so a cancel is never stuck behind a backlog. */
async function pump() {
  if (pumping || !recognizer) return;
  pumping = true;
  try {
    for (;;) {
      const utterance = active;
      if (!utterance) return;
      if (recognizer.kind === "offline") {
        const chunk = utterance.chunks.shift();
        if (chunk) {
          utterance.sampleRate = chunk.sampleRate;
          utterance.samples.push(chunk);
          utterance.length += chunk.samples.length;
        } else if (utterance.finishing) {
          const text = punctuate(utterance, finishOffline(utterance), true);
          release(utterance);
          self.postMessage({ type: "transcript", session: utterance.session, text });
          return;
        } else {
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, 0));
        continue;
      }
      utterance.stream ??= recognizer.online.createStream();
      const chunk = utterance.chunks.shift();
      if (chunk) {
        utterance.sampleRate = chunk.sampleRate;
        utterance.stream.acceptWaveform(chunk.sampleRate, chunk.samples);
        decodeOnline(utterance);
        publishPartial(utterance, chunk.samples.length / chunk.sampleRate, Date.now());
      } else if (utterance.finishing) {
        // A stream accepts one sample rate only, so the silence matches the microphone's.
        utterance.stream.acceptWaveform(
          utterance.sampleRate,
          new Float32Array(Math.round(utterance.sampleRate * TAIL_SECONDS)),
        );
        utterance.stream.inputFinished();
        decodeOnline(utterance);
        const text = punctuate(utterance, heardText(utterance, recognizer.online.getResult(utterance.stream)), true);
        release(utterance);
        self.postMessage({ type: "transcript", session: utterance.session, text });
        return;
      } else {
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  } catch (error) {
    const utterance = active;
    console.error("[voice-input] recognition failed", error);
    // A runtime that threw cannot be trusted with the next utterance; the page starts a new
    // recognizer after this message.
    active = null;
    self.postMessage({ type: "failed", session: utterance?.session ?? "" });
  } finally {
    pumping = false;
  }
}

self.onmessage = ({ data }) => {
  if (data.type === "load") {
    requestLoad(data);
    return;
  }
  if (data.type === "audio") {
    if (active?.session !== data.session) {
      if (active) release(active);
      active = newUtterance(data.session);
    }
    active.chunks.push({ sampleRate: data.sampleRate, samples: data.samples });
  } else if (data.type === "finish") {
    // A session that ends before its first audio chunk still owes the page an answer.
    if (active?.session !== data.session) {
      if (active) release(active);
      active = newUtterance(data.session);
    }
    active.finishing = true;
  } else if (data.type === "cancel") {
    if (active?.session === data.session) release(active);
    return;
  }
  if (recognizer) void pump();
};
