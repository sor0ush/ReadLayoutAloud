import { PlaybackQueueController, type PlaybackState } from "../../../workbench/src/audio/player.ts";
import { isStructuredRewriteKind } from "../../../workbench/src/llm/prompt.ts";
import {
  StudentOnnxManager,
  computeStudentLookaheadIndices,
  type StudentLoadState,
} from "../../../workbench/src/llm/studentManager.ts";
import { TtsManager, type EngineLoadState } from "../../../workbench/src/tts/ttsManager.ts";
import { DownloadProgressTracker, PROGRESS_THROTTLE_MS } from "../shared/downloadProgress.ts";
import {
  AUTO_LANGUAGE_CODE,
  isEnglishLanguageCode,
  resolveSessionVoiceAndLanguage,
} from "../shared/languageDetect.ts";
import { clearStudentModelCache } from "../shared/modelCache.ts";
import { REWRITE_TICK_MS, formatRewriteProgress } from "../shared/rewriteStatus.ts";
import {
  createIdleSnapshot,
  type ExtractedDocument,
  type ExtensionSettings,
  type OffscreenCommand,
  type PlaybackSnapshot,
  type RewriteSource,
} from "../shared/protocol.ts";
import { createDefaultSettings } from "../shared/settings.ts";

const IDLE_STUDENT_UNLOAD_MS = 10 * 60 * 1000;

let settings: ExtensionSettings = createDefaultSettings();
let currentDoc: ExtractedDocument | null = null;
let sessionId: string | null = null;
let tabId: number | null = null;
let playbackState: PlaybackState = "idle";
let activeIndex = -1;
let activeSegmentId: string | null = null;
let activeSpokenText = "";
let activeRewriteSource: RewriteSource = "direct";
let activeStudentBackend: string | null = null;
let activeFallbackReason: string | null = null;
let activeRawStudentText: string | null = null;
let errorMessage: string | null = null;

let ttsState: EngineLoadState = "unloaded";
let ttsDetail = "TTS Idle";
let ttsProgress: number | null = null;
let studentState: StudentLoadState = "unloaded";
let studentDetail = "Student ONNX Idle";
let studentProgress: number | null = null;
let studentUnavailableReason: string | null = null;

let activeLanguage: string | null = null;
let sessionLanguage: string = settings.language === AUTO_LANGUAGE_CODE ? "en" : settings.language;
let sessionVoice: string = settings.voice;
let loadingTtsPromise: Promise<void> | null = null;
let loadingStudentPromise: Promise<void> | null = null;

let rewriteElapsedSec: number | null = null;
let rewriteSlow = false;
let rewriteHint: string | null = null;
let rewriteTimer: ReturnType<typeof globalThis.setInterval> | null = null;
let skipActiveRewriteResolve: (() => void) | null = null;
let activeRewriteToken = 0;

function clearActiveRewriteTracking(triggerSkip = false): void {
  if (rewriteTimer !== null) {
    globalThis.clearInterval(rewriteTimer);
    rewriteTimer = null;
  }
  rewriteElapsedSec = null;
  rewriteSlow = false;
  rewriteHint = null;
  const skipFn = skipActiveRewriteResolve;
  skipActiveRewriteResolve = null;
  if (triggerSkip && skipFn) {
    skipFn();
  }
}

let idleUnloadTimer: ReturnType<typeof globalThis.setTimeout> | null = null;

interface RewrittenEntryMeta {
  spoken: string;
  source: RewriteSource;
  rawStudentText: string | null;
  fallbackReason: string | null;
  backend: string | null;
}

const rewrittenBySegId = new Map<string, RewrittenEntryMeta>();

function clearIdleUnloadTimer(): void {
  if (idleUnloadTimer !== null) {
    globalThis.clearTimeout(idleUnloadTimer);
    idleUnloadTimer = null;
  }
}

function scheduleIdleUnload(): void {
  clearIdleUnloadTimer();
  idleUnloadTimer = globalThis.setTimeout(() => {
    if (playbackState === "idle" && studentManager.getState() === "ready") {
      studentManager.setModelId("");
      studentManager.setModelId(settings.studentModelId);
    }
  }, IDLE_STUDENT_UNLOAD_MS);
}

function buildSnapshot(): PlaybackSnapshot {
  const seg =
    currentDoc && activeIndex >= 0 && activeIndex < currentDoc.segments.length
      ? currentDoc.segments[activeIndex]
      : null;
  return {
    sessionId,
    tabId,
    tabUrl: currentDoc?.url ?? "",
    title: currentDoc?.title ?? "",
    sourceMode: currentDoc?.sourceMode ?? null,
    readingMode: settings.readingMode,
    playbackState,
    activeIndex,
    activeSegmentId,
    totalSegments: currentDoc?.segments.length ?? 0,
    activeKind: seg?.kind ?? null,
    activeSpokenText,
    activeRewriteSource,
    activeStudentBackend,
    activeFallbackReason,
    activeRawStudentText,
    ttsState,
    ttsDetail,
    ttsProgress,
    studentState,
    studentDetail,
    studentProgress,
    activeLanguage,
    activeVoice: currentDoc ? sessionVoice : null,
    rewriteElapsedSec,
    rewriteSlow,
    rewriteHint,
    errorMessage,
    theme: settings.theme,
  };
}

function broadcastSnapshot(): void {
  const snapshot = buildSnapshot();
  void chrome.runtime.sendMessage({
    type: "DOMVOX_OFFSCREEN_SNAPSHOT",
    snapshot,
  }).catch(() => {});

  if (typeof navigator !== "undefined" && "mediaSession" in navigator && currentDoc) {
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: currentDoc.title || "ReadLayout Aloud",
        artist: segLabelForMedia(snapshot),
      });
      navigator.mediaSession.playbackState =
        playbackState === "playing" ? "playing" : playbackState === "paused" ? "paused" : "none";
    } catch {
      // Ignore MediaSession errors in headless contexts.
    }
  }
}

function segLabelForMedia(snapshot: PlaybackSnapshot): string {
  if (snapshot.totalSegments <= 0) return "ReadLayout Aloud";
  return `Segment ${Math.max(1, snapshot.activeIndex + 1)} / ${snapshot.totalSegments} (${snapshot.activeKind ?? "text"})`;
}

function resolveActiveSessionSpeechConfig(doc: ExtractedDocument | null = currentDoc): void {
  const sourceLang =
    settings.language === AUTO_LANGUAGE_CODE
      ? (doc?.detectedLanguage ?? doc?.pageLang ?? "en")
      : settings.language;
  const resolved = resolveSessionVoiceAndLanguage(sourceLang, settings.ttsEngineId, settings.voice);
  sessionLanguage = resolved.language;
  sessionVoice = resolved.voice;
  activeLanguage = resolved.language;
}

function ensureTtsLoaded(): Promise<void> {
  if (ttsManager.getEngineState() === "ready") {
    ttsProgress = 100;
    return Promise.resolve();
  }
  if (!loadingTtsPromise) {
    loadingTtsPromise = ttsManager
      .init()
      .catch((err) => {
        ttsProgress = null;
        throw err;
      })
      .finally(() => {
        loadingTtsPromise = null;
      });
  }
  return loadingTtsPromise;
}

function ensureStudentLoaded(modelId: string): Promise<void> {
  const cleaned = modelId.trim();
  studentManager.setModelId(cleaned);
  if (studentManager.getState() === "ready") {
    studentProgress = 100;
    return Promise.resolve();
  }
  if (!loadingStudentPromise) {
    loadingStudentPromise = studentManager
      .init(cleaned)
      .catch((err) => {
        studentProgress = null;
        throw err;
      })
      .finally(() => {
        loadingStudentPromise = null;
      });
  }
  return loadingStudentPromise;
}

const ttsProgressTracker = new DownloadProgressTracker(PROGRESS_THROTTLE_MS);
const studentProgressTracker = new DownloadProgressTracker(PROGRESS_THROTTLE_MS);

const ttsManager = new TtsManager({
  onProgress: (event) => {
    const update = ttsProgressTracker.recordProgress(event);
    if (update.shouldEmit && ttsState === "loading") {
      ttsProgress = update.percent;
      ttsDetail = update.percent !== null ? `Loading model ${update.percent}%` : "Initializing voice…";
      broadcastSnapshot();
    }
  },
  onEngineState: (state, detail) => {
    if (state === "loading") {
      ttsState = "loading";
      if (ttsProgressTracker.shouldEmitLoadingState()) {
        ttsDetail = ttsProgress !== null ? `Loading model ${ttsProgress}%` : detail;
        broadcastSnapshot();
      }
      return;
    }
    ttsProgressTracker.reset();
    ttsState = state;
    ttsDetail = detail;
    ttsProgress = state === "ready" ? 100 : null;
    broadcastSnapshot();
  },
});

const studentManager = new StudentOnnxManager({
  onProgress: (event) => {
    const update = studentProgressTracker.recordProgress(event);
    if (update.shouldEmit && studentState === "loading") {
      studentProgress = update.percent;
      studentDetail =
        update.percent !== null ? `Loading q4 ${update.percent}%` : "Initializing Layout AI…";
      broadcastSnapshot();
    }
  },
  onModelState: (state, detail) => {
    if (state === "loading") {
      studentState = "loading";
      if (studentProgressTracker.shouldEmitLoadingState()) {
        studentDetail = studentProgress !== null ? `Loading q4 ${studentProgress}%` : detail;
        broadcastSnapshot();
      }
      return;
    }
    studentProgressTracker.reset();
    studentState = state;
    studentDetail = detail;
    if (state === "ready") {
      studentProgress = 100;
      studentUnavailableReason = null;
    } else {
      studentProgress = null;
    }
    broadcastSnapshot();
  },
});

function getEffectiveSpokenText(segId: string): string {
  const rewritten = rewrittenBySegId.get(segId);
  if (rewritten) return rewritten.spoken;
  return currentDoc?.baselineSpokenBySegId[segId] ?? "";
}

function triggerStudentLookahead(index: number): void {
  if (!currentDoc || !settings.useStudentOnnx || studentUnavailableReason) return;
  if (!isEnglishLanguageCode(sessionLanguage)) return;
  if (studentManager.getState() !== "ready") return;

  const lookahead = computeStudentLookaheadIndices(index, currentDoc.segments, 2, 6);
  for (const idx of lookahead) {
    const seg = currentDoc.segments[idx];
    if (!seg || rewrittenBySegId.has(seg.segment_id)) continue;
    const baseline = currentDoc.baselineSpokenBySegId[seg.segment_id] ?? seg.plain_text;
    void studentManager
      .rewriteSegment(seg, settings.readingMode, baseline, "prefetch")
      .then((entry) => {
        rewrittenBySegId.set(seg.segment_id, {
          spoken: entry.spokenText,
          source: entry.usedFallback ? "fallback_js" : "student_onnx",
          rawStudentText: entry.rawStudentText,
          fallbackReason: entry.usedFallback ? entry.guardrail.reason : null,
          backend: entry.backend,
        });
      })
      .catch(() => {
        // Keep baseline fallback silently for prefetch.
      });
  }
}

const player = new PlaybackQueueController(ttsManager, {
  getItems: () =>
    (currentDoc?.segments ?? []).map((seg) => ({
      segmentId: seg.segment_id,
      text: getEffectiveSpokenText(seg.segment_id),
      kind: seg.kind,
    })),
  getSettings: () => ({
    engineId: settings.ttsEngineId,
    language: sessionLanguage,
    voice: sessionVoice,
    steps: settings.steps,
    speed: settings.speed,
    pauseMs: settings.pauseMs,
  }),
  canPrefetchItem: (_idx, segId) => {
    if (!currentDoc) return false;
    const seg = currentDoc.segments.find((s) => s.segment_id === segId);
    if (!seg) return false;
    if (
      settings.useStudentOnnx &&
      isEnglishLanguageCode(sessionLanguage) &&
      !studentUnavailableReason &&
      isStructuredRewriteKind(seg.kind) &&
      !rewrittenBySegId.has(segId) &&
      studentManager.getState() === "ready"
    ) {
      return false;
    }
    return true;
  },
  prepareSegment: async (idx, segId) => {
    if (!currentDoc) return null;
    const seg = currentDoc.segments[idx];
    if (!seg) return null;
    const baseline = currentDoc.baselineSpokenBySegId[segId] ?? seg.plain_text;

    if (!isStructuredRewriteKind(seg.kind)) {
      activeSpokenText = baseline;
      activeRewriteSource = "direct";
      activeStudentBackend = null;
      activeFallbackReason = null;
      activeRawStudentText = null;
      broadcastSnapshot();
      triggerStudentLookahead(idx);
      return baseline;
    }

    const existing = rewrittenBySegId.get(segId);
    if (existing) {
      activeSpokenText = existing.spoken;
      activeRewriteSource = existing.source;
      activeStudentBackend = existing.backend;
      activeFallbackReason = existing.fallbackReason;
      activeRawStudentText = existing.rawStudentText;
      broadcastSnapshot();
      triggerStudentLookahead(idx);
      return existing.spoken;
    }

    if (!settings.useStudentOnnx || studentUnavailableReason || !isEnglishLanguageCode(sessionLanguage)) {
      activeSpokenText = baseline;
      activeRewriteSource =
        studentUnavailableReason && isEnglishLanguageCode(sessionLanguage)
          ? "fallback_js"
          : "baseline_js";
      activeStudentBackend = null;
      activeFallbackReason = isEnglishLanguageCode(sessionLanguage)
        ? studentUnavailableReason
        : null;
      activeRawStudentText = null;
      broadcastSnapshot();
      return baseline;
    }

    const myToken = ++activeRewriteToken;
    const startedAt = Date.now();
    activeRewriteSource = "rewriting";
    activeStudentBackend = null;
    activeFallbackReason = null;
    activeRawStudentText = null;

    const publishRewriteStatus = (elapsedMs: number): void => {
      const info = formatRewriteProgress({
        kind: seg.kind,
        rowCount: seg.row_count ?? null,
        elapsedMs,
        studentLoading: studentState === "loading",
        studentProgress,
      });
      activeSpokenText = info.headline;
      rewriteElapsedSec = info.isSlow ? info.elapsedSec : null;
      rewriteSlow = info.isSlow;
      rewriteHint = info.hint;
      broadcastSnapshot();
    };

    clearActiveRewriteTracking(false);
    publishRewriteStatus(0);
    rewriteTimer = globalThis.setInterval(() => {
      if (myToken !== activeRewriteToken || activeRewriteSource !== "rewriting") {
        clearActiveRewriteTracking(false);
        return;
      }
      publishRewriteStatus(Date.now() - startedAt);
    }, REWRITE_TICK_MS);

    const skipPromise = new Promise<"skipped">((resolve) => {
      skipActiveRewriteResolve = () => resolve("skipped");
    });

    const rewriteWork = (async () => {
      await ensureStudentLoaded(settings.studentModelId);
      return studentManager.rewriteSegment(seg, settings.readingMode, baseline, "high");
    })();

    try {
      const outcome = await Promise.race([
        rewriteWork.then((entry) => ({ status: "done" as const, entry })),
        skipPromise.then(() => ({ status: "skipped" as const })),
      ]);

      if (outcome.status === "skipped" || myToken !== activeRewriteToken) {
        clearActiveRewriteTracking(false);
        // Cache quietly if the background rewrite still finishes later.
        void rewriteWork
          .then((entry) => {
            const source: RewriteSource = entry.usedFallback ? "fallback_js" : "student_onnx";
            rewrittenBySegId.set(segId, {
              spoken: entry.spokenText,
              source,
              rawStudentText: entry.rawStudentText,
              fallbackReason: entry.usedFallback ? entry.guardrail.reason : null,
              backend: entry.backend,
            });
          })
          .catch(() => {});

        if (myToken === activeRewriteToken) {
          activeSpokenText = baseline;
          activeRewriteSource = "baseline_js";
          activeStudentBackend = null;
          activeFallbackReason = null;
          activeRawStudentText = null;
          broadcastSnapshot();
        }
        return baseline;
      }

      clearActiveRewriteTracking(false);
      const entry = outcome.entry;
      const source: RewriteSource = entry.usedFallback ? "fallback_js" : "student_onnx";
      const fallbackReason = entry.usedFallback ? entry.guardrail.reason : null;
      rewrittenBySegId.set(segId, {
        spoken: entry.spokenText,
        source,
        rawStudentText: entry.rawStudentText,
        fallbackReason,
        backend: entry.backend,
      });
      activeSpokenText = entry.spokenText;
      activeRewriteSource = source;
      activeStudentBackend = entry.backend;
      activeFallbackReason = fallbackReason;
      activeRawStudentText = entry.rawStudentText;
      broadcastSnapshot();
      triggerStudentLookahead(idx);
      return entry.spokenText;
    } catch (err) {
      if (myToken !== activeRewriteToken) {
        return baseline;
      }
      clearActiveRewriteTracking(false);
      const msg = err instanceof Error ? err.message : String(err);
      studentUnavailableReason = msg;
      studentState = "error";
      studentDetail = `Fallback · JS (${msg.slice(0, 180)})`;
      rewrittenBySegId.set(segId, {
        spoken: baseline,
        source: "fallback_js",
        rawStudentText: null,
        fallbackReason: msg,
        backend: null,
      });
      activeSpokenText = baseline;
      activeRewriteSource = "fallback_js";
      activeStudentBackend = null;
      activeFallbackReason = msg;
      activeRawStudentText = null;
      broadcastSnapshot();
      return baseline;
    }
  },
  onStateChange: (state, idx, err) => {
    playbackState = state;
    activeIndex = idx;
    if (err) {
      errorMessage = err;
    } else if (state === "playing" || state === "loading") {
      errorMessage = null;
    }
    if (state === "idle") {
      scheduleIdleUnload();
    } else {
      clearIdleUnloadTimer();
    }
    broadcastSnapshot();
  },
  onActiveSegmentChange: (idx, segId) => {
    activeIndex = idx;
    activeSegmentId = segId;
    if (segId && currentDoc) {
      const existing = rewrittenBySegId.get(segId);
      activeSpokenText = existing?.spoken ?? currentDoc.baselineSpokenBySegId[segId] ?? "";
      const seg = currentDoc.segments[idx];
      activeRewriteSource = existing?.source ?? (seg && isStructuredRewriteKind(seg.kind) ? "baseline_js" : "direct");
      activeStudentBackend = existing?.backend ?? null;
      activeFallbackReason = existing?.fallbackReason ?? null;
      activeRawStudentText = existing?.rawStudentText ?? null;
    } else {
      activeSpokenText = "";
      activeRewriteSource = "direct";
      activeStudentBackend = null;
      activeFallbackReason = null;
      activeRawStudentText = null;
    }
    broadcastSnapshot();
  },
});

if (typeof navigator !== "undefined" && "mediaSession" in navigator) {
  try {
    navigator.mediaSession.setActionHandler("play", () => void player.play());
    navigator.mediaSession.setActionHandler("pause", () => player.pause());
    navigator.mediaSession.setActionHandler("seekbackward", () => player.rewind(5));
    navigator.mediaSession.setActionHandler("previoustrack", () => void player.prev());
    navigator.mediaSession.setActionHandler("nexttrack", () => void player.next());
  } catch {
    // Ignore unsupported MediaSession actions.
  }
}

function applySettings(next: ExtensionSettings): void {
  const prevEngine = settings.ttsEngineId;
  const prevModel = settings.studentModelId;
  const prevMode = settings.readingMode;
  const prevSpeed = settings.speed;
  const prevSessionLang = sessionLanguage;
  const prevSessionVoice = sessionVoice;
  settings = next;
  if (next.ttsEngineId !== prevEngine) {
    ttsManager.setEngine(next.ttsEngineId);
  }
  if (next.studentModelId !== prevModel) {
    studentUnavailableReason = null;
    rewrittenBySegId.clear();
    studentManager.setModelId(next.studentModelId);
  } else if (next.readingMode !== prevMode) {
    rewrittenBySegId.clear();
  }
  resolveActiveSessionSpeechConfig(currentDoc);
  const voiceOrLangChanged =
    sessionLanguage !== prevSessionLang || sessionVoice !== prevSessionVoice;
  if (voiceOrLangChanged) {
    ttsManager.clearCache();
    if (
      currentDoc &&
      activeIndex >= 0 &&
      (playbackState === "playing" || playbackState === "loading")
    ) {
      void player.play(activeIndex);
    }
  } else if (next.speed !== prevSpeed) {
    player.applyLivePlaybackRate();
  }
}

async function handleCommand(cmd: OffscreenCommand): Promise<PlaybackSnapshot> {
  switch (cmd.type) {
    case "OFFSCREEN_START": {
      clearActiveRewriteTracking(true);
      clearIdleUnloadTimer();
      applySettings(cmd.settings);
      sessionId = cmd.sessionId;
      tabId = cmd.tabId;
      currentDoc = cmd.doc;
      resolveActiveSessionSpeechConfig(cmd.doc);
      rewrittenBySegId.clear();
      errorMessage = null;
      ttsManager.setEngine(settings.ttsEngineId);
      if (settings.studentModelId) {
        studentManager.setModelId(settings.studentModelId);
      }
      if (
        settings.useStudentOnnx &&
        isEnglishLanguageCode(sessionLanguage) &&
        cmd.doc.stats.structuredBlocks > 0 &&
        !studentUnavailableReason &&
        studentManager.getState() === "unloaded"
      ) {
        // Warm up q4 Student ONNX in the background while early prose segments play.
        void ensureStudentLoaded(settings.studentModelId).catch((err) => {
          const msg = err instanceof Error ? err.message : String(err);
          studentUnavailableReason = msg;
          studentState = "error";
          studentDetail = `Fallback · JS (${msg.slice(0, 180)})`;
          broadcastSnapshot();
        });
      }
      void player.play(cmd.doc.startIndex ?? 0);
      return buildSnapshot();
    }
    case "OFFSCREEN_PLAY_PAUSE": {
      if (playbackState === "playing" || playbackState === "loading") {
        player.pause();
      } else {
        void player.play();
      }
      return buildSnapshot();
    }
    case "OFFSCREEN_REWIND": {
      player.rewind(cmd.seconds ?? 5);
      return buildSnapshot();
    }
    case "OFFSCREEN_STOP": {
      clearActiveRewriteTracking(true);
      player.resetTracking();
      currentDoc = null;
      sessionId = null;
      tabId = null;
      activeIndex = -1;
      activeSegmentId = null;
      activeSpokenText = "";
      activeRewriteSource = "direct";
      activeStudentBackend = null;
      activeFallbackReason = null;
      activeRawStudentText = null;
      activeLanguage = null;
      errorMessage = null;
      rewrittenBySegId.clear();
      scheduleIdleUnload();
      broadcastSnapshot();
      return buildSnapshot();
    }
    case "OFFSCREEN_NEXT": {
      clearActiveRewriteTracking(true);
      void player.next();
      return buildSnapshot();
    }
    case "OFFSCREEN_PREV": {
      clearActiveRewriteTracking(true);
      void player.prev();
      return buildSnapshot();
    }
    case "OFFSCREEN_JUMP_TO": {
      clearActiveRewriteTracking(true);
      if (currentDoc) {
        const idx = currentDoc.segments.findIndex((s) => s.segment_id === cmd.segmentId);
        if (idx >= 0) {
          void player.play(idx);
        }
      }
      return buildSnapshot();
    }
    case "OFFSCREEN_SKIP_REWRITE": {
      clearActiveRewriteTracking(true);
      return buildSnapshot();
    }
    case "OFFSCREEN_OVERRIDE_STUDENT": {
      if (currentDoc && activeSegmentId) {
        const meta = rewrittenBySegId.get(activeSegmentId);
        const rawText = meta?.rawStudentText?.trim() ?? activeRawStudentText?.trim() ?? "";
        if (rawText) {
          rewrittenBySegId.set(activeSegmentId, {
            spoken: rawText,
            source: "student_onnx",
            rawStudentText: rawText,
            fallbackReason: null,
            backend: meta?.backend ?? activeStudentBackend,
          });
          activeSpokenText = rawText;
          activeRewriteSource = "student_onnx";
          activeFallbackReason = null;
          activeRawStudentText = rawText;
          ttsManager.invalidateSegment(activeSegmentId);
          broadcastSnapshot();
          if (activeIndex >= 0 && (playbackState === "playing" || playbackState === "paused")) {
            void player.play(activeIndex);
          }
        }
      }
      return buildSnapshot();
    }
    case "OFFSCREEN_RETRY_STUDENT": {
      if (currentDoc && activeSegmentId && activeIndex >= 0) {
        const seg = currentDoc.segments[activeIndex];
        if (seg && isStructuredRewriteKind(seg.kind)) {
          const baseline = currentDoc.baselineSpokenBySegId[activeSegmentId] ?? seg.plain_text;
          studentUnavailableReason = null;
          activeRewriteSource = "rewriting";
          activeFallbackReason = null;
          activeSpokenText = `Rewriting ${seg.kind} with Student ONNX…`;
          broadcastSnapshot();
          try {
            await ensureStudentLoaded(settings.studentModelId);
            const entry = await studentManager.rewriteSegment(
              seg,
              settings.readingMode,
              baseline,
              "high",
              true,
            );
            const source: RewriteSource = entry.usedFallback ? "fallback_js" : "student_onnx";
            const fallbackReason = entry.usedFallback ? entry.guardrail.reason : null;
            rewrittenBySegId.set(activeSegmentId, {
              spoken: entry.spokenText,
              source,
              rawStudentText: entry.rawStudentText,
              fallbackReason,
              backend: entry.backend,
            });
            activeSpokenText = entry.spokenText;
            activeRewriteSource = source;
            activeStudentBackend = entry.backend;
            activeFallbackReason = fallbackReason;
            activeRawStudentText = entry.rawStudentText;
            ttsManager.invalidateSegment(activeSegmentId);
            broadcastSnapshot();
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            studentUnavailableReason = msg;
            studentState = "error";
            studentDetail = `Fallback · JS (${msg.slice(0, 180)})`;
            activeSpokenText = baseline;
            activeRewriteSource = "fallback_js";
            activeStudentBackend = null;
            activeFallbackReason = msg;
            activeRawStudentText = null;
            broadcastSnapshot();
          }
        }
      }
      return buildSnapshot();
    }
    case "OFFSCREEN_UPDATE_SETTINGS": {
      applySettings(cmd.settings);
      broadcastSnapshot();
      return buildSnapshot();
    }
    case "OFFSCREEN_LOAD_TTS": {
      applySettings(cmd.settings);
      ttsManager.setEngine(settings.ttsEngineId);
      try {
        await ensureTtsLoaded();
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        ttsState = "error";
        ttsProgress = null;
        ttsDetail = msg.slice(0, 180);
        broadcastSnapshot();
      }
      return buildSnapshot();
    }
    case "OFFSCREEN_LOAD_STUDENT": {
      applySettings(cmd.settings);
      studentUnavailableReason = null;
      try {
        await ensureStudentLoaded(cmd.modelId);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        studentUnavailableReason = msg;
        studentState = "error";
        studentProgress = null;
        studentDetail = `Fallback · JS (${msg.slice(0, 180)})`;
        broadcastSnapshot();
      }
      return buildSnapshot();
    }
    case "OFFSCREEN_CLEAR_MODEL_CACHE": {
      const currentModelId = settings.studentModelId;
      studentUnavailableReason = null;
      rewrittenBySegId.clear();
      studentProgressTracker.reset();
      studentManager.setModelId("");
      await clearStudentModelCache();
      studentManager.setModelId(currentModelId);
      studentState = "unloaded";
      studentProgress = null;
      studentDetail = "Student ONNX Idle";
      broadcastSnapshot();
      return buildSnapshot();
    }
    case "OFFSCREEN_GET_STATE": {
      return buildSnapshot();
    }
  }
}

chrome.runtime.onMessage.addListener((msg: unknown, _sender, sendResponse) => {
  if (!msg || typeof msg !== "object" || (msg as { target?: string }).target !== "offscreen") {
    return;
  }
  handleCommand(msg as OffscreenCommand)
    .then((snapshot) => sendResponse({ ok: true, snapshot }))
    .catch((err) => {
      sendResponse({
        ok: false,
        snapshot: createIdleSnapshot(settings.readingMode, settings.theme),
        error: err instanceof Error ? err.message : String(err),
      });
    });
  return true;
});
