import {
  NEUTTS_ENGINE_ID,
  NEUTTS_LANGUAGES,
  NEUTTS_LANGUAGE_LABELS,
  NEUTTS_VOICE_PRESETS,
  SUPERTONIC_LANGUAGES,
  SUPERTONIC_LANGUAGE_LABELS,
  SUPERTONIC_VOICES,
  getDefaultVoiceForEngine,
  type TtsEngineId,
} from "../../../workbench/src/tts/adapter.ts";
import {
  AUTO_LANGUAGE_CODE,
  resolveSessionVoiceAndLanguage,
} from "../shared/languageDetect.ts";
import {
  inspectLocalModelCache,
  type LocalModelCacheStatus,
} from "../shared/modelCache.ts";
import {
  CUSTOM_MODEL_PRESET_ID,
  STUDENT_MODEL_PRESETS,
  findStudentModelPresetByRepoId,
  getStudentModelPresetById,
} from "../shared/models.ts";
import type {
  BackgroundRequest,
  ExtensionSettings,
  PlaybackSnapshot,
  TabInspectionInfo,
  ThemePreference,
} from "../shared/protocol.ts";
import {
  SPEED_SNAP_STOPS,
  clampExtensionSpeed,
  createDefaultSettings,
  findNearestSpeedStopIndex,
  loadSettings,
  normalizeThemePreference,
  saveSettings,
} from "../shared/settings.ts";
import { applyThemeToDocument } from "../shared/theme.ts";
import { summarizeStatusPill } from "./pillText.ts";
import { createOnboardingSampleDocument } from "./sampleDoc.ts";

const SOURCE_LABELS: Record<PlaybackSnapshot["activeRewriteSource"], string> = {
  student_onnx: "AI Rewrite",
  fallback_js: "Fallback · JS",
  baseline_js: "Standard",
  rewriting: "Rewriting…",
  direct: "Direct",
};

const KIND_LABELS: Record<string, string> = {
  heading: "Heading",
  prose: "Paragraph",
  table: "Table",
  math: "Equation",
  code: "Code",
  list: "List",
  caption: "Caption",
};

const PLAY_ICON_SVG = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m7 4 12 8-12 8V4Z" /></svg>`;
const PAUSE_ICON_SVG = `<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="5" width="4" height="14" rx="1" /><rect x="14" y="5" width="4" height="14" rx="1" /></svg>`;

const popupRoot = document.querySelector(".popup") as HTMLElement;
const pillStatus = document.getElementById("pill-status") as HTMLSpanElement;
const pillStatusText = document.getElementById("pill-status-text") as HTMLSpanElement;
const onboardingCard = document.getElementById("onboarding-card") as HTMLElement;
const obTtsStatus = document.getElementById("ob-tts-status") as HTMLSpanElement;
const obTtsBar = document.getElementById("ob-tts-bar") as HTMLDivElement;
const obStudentStatus = document.getElementById("ob-student-status") as HTMLSpanElement;
const obStudentBar = document.getElementById("ob-student-bar") as HTMLDivElement;
const obError = document.getElementById("ob-error") as HTMLParagraphElement;
const btnObDownloadAll = document.getElementById("btn-ob-download-all") as HTMLButtonElement;
const btnObDownloadTts = document.getElementById("btn-ob-download-tts") as HTMLButtonElement;
const btnObSkip = document.getElementById("btn-ob-skip") as HTMLButtonElement;
const obReadyRow = document.getElementById("ob-ready-row") as HTMLDivElement;
const btnObTest = document.getElementById("btn-ob-test") as HTMLButtonElement;
const btnObDone = document.getElementById("btn-ob-done") as HTMLButtonElement;

const pdfBanner = document.getElementById("pdf-banner") as HTMLElement;
const btnOpenPdf = document.getElementById("btn-open-pdf") as HTMLButtonElement;
const readingTabBar = document.getElementById("reading-tab-bar") as HTMLElement;
const rtDot = document.getElementById("rt-dot") as HTMLSpanElement;
const rtLabel = document.getElementById("rt-label") as HTMLSpanElement;
const rtTitle = document.getElementById("rt-title") as HTMLSpanElement;
const btnGotoTab = document.getElementById("btn-goto-tab") as HTMLButtonElement;
const btnRead = document.getElementById("btn-read") as HTMLButtonElement;
const btnPrev = document.getElementById("btn-prev") as HTMLButtonElement;
const btnRewind = document.getElementById("btn-rewind") as HTMLButtonElement;
const btnPlayPause = document.getElementById("btn-play-pause") as HTMLButtonElement;
const btnNext = document.getElementById("btn-next") as HTMLButtonElement;
const btnStop = document.getElementById("btn-stop") as HTMLButtonElement;
const npProgress = document.getElementById("np-progress") as HTMLSpanElement;
const npSource = document.getElementById("np-source") as HTMLSpanElement;
const npRewriteRail = document.getElementById("np-rewrite-rail") as HTMLDivElement;
const npText = document.getElementById("np-text") as HTMLParagraphElement;
const rewriteSlowBox = document.getElementById("rewrite-slow-box") as HTMLDivElement;
const rewriteSlowHint = document.getElementById("rewrite-slow-hint") as HTMLSpanElement;
const btnSkipRewrite = document.getElementById("btn-skip-rewrite") as HTMLButtonElement;
const fallbackBox = document.getElementById("fallback-box") as HTMLDivElement;
const fallbackReasonEl = document.getElementById("fallback-reason") as HTMLSpanElement;
const btnOverrideStudent = document.getElementById("btn-override-student") as HTMLButtonElement;
const btnRetryStudent = document.getElementById("btn-retry-student") as HTMLButtonElement;
const npError = document.getElementById("np-error") as HTMLParagraphElement;
const segMode = document.getElementById("seg-mode") as HTMLDivElement;
const selEngine = document.getElementById("sel-engine") as HTMLSelectElement;
const lblVoice = document.getElementById("lbl-voice") as HTMLSpanElement;
const selVoice = document.getElementById("sel-voice") as HTMLSelectElement;
const selLanguage = document.getElementById("sel-language") as HTMLSelectElement;
const inpPause = document.getElementById("inp-pause") as HTMLInputElement;
const selTheme = document.getElementById("sel-theme") as HTMLSelectElement;
const rngSpeed = document.getElementById("rng-speed") as HTMLInputElement;
const inpSpeed = document.getElementById("inp-speed") as HTMLInputElement;
const chkStudent = document.getElementById("chk-student") as HTMLInputElement;
const selStudentPreset = document.getElementById("sel-student-preset") as HTMLSelectElement;
const customModelWrap = document.getElementById("custom-model-wrap") as HTMLDivElement;
const inpStudentModel = document.getElementById("inp-student-model") as HTMLInputElement;
const cacheStatusEl = document.getElementById("cache-status") as HTMLSpanElement;
const btnLoadStudent = document.getElementById("btn-load-student") as HTMLButtonElement;
const btnClearCache = document.getElementById("btn-clear-cache") as HTMLButtonElement;
const btnShowOnboarding = document.getElementById("btn-show-onboarding") as HTMLButtonElement;
const btnReader = document.getElementById("btn-reader") as HTMLButtonElement;

let currentSettings: ExtensionSettings = createDefaultSettings();
let currentTab: TabInspectionInfo | null = null;
let latestSnapshot: PlaybackSnapshot | null = null;
let cacheStatus: LocalModelCacheStatus = {
  ttsCached: false,
  studentCached: false,
  cachedStudentEntries: 0,
};

function sendBg(msg: BackgroundRequest): Promise<Record<string, unknown>> {
  return chrome.runtime.sendMessage(msg) as Promise<Record<string, unknown>>;
}

function populateStudentPresetOptions(modelId: string): void {
  selStudentPreset.innerHTML = "";
  for (const preset of STUDENT_MODEL_PRESETS) {
    const opt = document.createElement("option");
    opt.value = preset.id;
    opt.textContent = preset.label;
    selStudentPreset.appendChild(opt);
  }
  const customOpt = document.createElement("option");
  customOpt.value = CUSTOM_MODEL_PRESET_ID;
  customOpt.textContent = "Custom Hugging Face model…";
  selStudentPreset.appendChild(customOpt);

  const matched = findStudentModelPresetByRepoId(modelId);
  selStudentPreset.value = matched ? matched.id : CUSTOM_MODEL_PRESET_ID;
  customModelWrap.classList.toggle("hidden", Boolean(matched));
}

function populateEngineOptions(engineId: TtsEngineId, voice: string, language: string): void {
  selVoice.innerHTML = "";
  selLanguage.innerHTML = "";

  const autoOpt = document.createElement("option");
  autoOpt.value = AUTO_LANGUAGE_CODE;
  autoOpt.textContent = "Auto (detect page)";
  selLanguage.appendChild(autoOpt);

  if (engineId === NEUTTS_ENGINE_ID) {
    for (const preset of NEUTTS_VOICE_PRESETS) {
      const opt = document.createElement("option");
      opt.value = preset.id;
      opt.textContent = preset.label;
      selVoice.appendChild(opt);
    }
    for (const lang of NEUTTS_LANGUAGES) {
      const opt = document.createElement("option");
      opt.value = lang;
      opt.textContent = NEUTTS_LANGUAGE_LABELS[lang];
      selLanguage.appendChild(opt);
    }
  } else {
    for (const v of SUPERTONIC_VOICES) {
      const opt = document.createElement("option");
      opt.value = v;
      opt.textContent = v;
      selVoice.appendChild(opt);
    }
    for (const lang of SUPERTONIC_LANGUAGES) {
      const opt = document.createElement("option");
      opt.value = lang;
      opt.textContent = SUPERTONIC_LANGUAGE_LABELS[lang];
      selLanguage.appendChild(opt);
    }
  }

  const validVoice = Array.from(selVoice.options).some((o) => o.value === voice)
    ? voice
    : getDefaultVoiceForEngine(engineId, language === AUTO_LANGUAGE_CODE ? "en" : language);
  const validLang = Array.from(selLanguage.options).some((o) => o.value === language)
    ? language
    : "en";
  selVoice.value = validVoice;
  selLanguage.value = validLang;
}

function syncModeUi(mode: ExtensionSettings["readingMode"]): void {
  for (const btn of Array.from(segMode.querySelectorAll("button[data-mode]"))) {
    const selected = btn.getAttribute("data-mode") === mode;
    btn.classList.toggle("is-selected", selected);
    btn.setAttribute("aria-pressed", selected ? "true" : "false");
  }
}

function syncSpeedUi(speed: number): void {
  const clamped = clampExtensionSpeed(speed);
  const stopIdx = findNearestSpeedStopIndex(clamped);
  inpSpeed.value = String(clamped);
  rngSpeed.value = String(stopIdx);
  const pct = (stopIdx / Math.max(1, SPEED_SNAP_STOPS.length - 1)) * 100;
  rngSpeed.style.setProperty("--pct", `${pct}%`);
}

function renderCacheStatus(): void {
  if (cacheStatus.studentCached) {
    cacheStatusEl.textContent = "Layout AI cached locally";
    btnClearCache.disabled = false;
  } else {
    const preset = findStudentModelPresetByRepoId(currentSettings.studentModelId);
    cacheStatusEl.textContent = preset
      ? `Not cached (~${preset.approxSizeMb} MB)`
      : "Custom model not cached";
    btnClearCache.disabled = true;
  }
}

function renderOnboardingState(snapshot: PlaybackSnapshot | null): void {
  const ttsState = snapshot?.ttsState ?? "unloaded";
  const studentState = snapshot?.studentState ?? "unloaded";
  const ttsReady = ttsState === "ready" || cacheStatus.ttsCached;
  const studentReady = studentState === "ready" || cacheStatus.studentCached;
  const ttsPct = ttsReady ? 100 : (snapshot?.ttsProgress ?? (ttsState === "loading" ? 8 : 0));
  const studentPct = studentReady
    ? 100
    : (snapshot?.studentProgress ?? (studentState === "loading" ? 8 : 0));

  obTtsBar.style.width = `${ttsPct}%`;
  obStudentBar.style.width = `${studentPct}%`;

  obTtsStatus.classList.remove("is-ready", "is-error");
  if (ttsState === "error") {
    obTtsStatus.textContent = "Error";
    obTtsStatus.classList.add("is-error");
  } else if (ttsState === "loading") {
    obTtsStatus.textContent = snapshot?.ttsProgress !== null && snapshot?.ttsProgress !== undefined
      ? `Downloading ${snapshot.ttsProgress}%`
      : "Initializing…";
  } else if (ttsReady) {
    obTtsStatus.textContent = ttsState === "ready" ? "Ready" : "Cached";
    obTtsStatus.classList.add("is-ready");
  } else {
    obTtsStatus.textContent = "~85 MB";
  }

  obStudentStatus.classList.remove("is-ready", "is-error");
  if (studentState === "error") {
    obStudentStatus.textContent = "Error";
    obStudentStatus.classList.add("is-error");
  } else if (studentState === "loading") {
    obStudentStatus.textContent =
      snapshot?.studentProgress !== null && snapshot?.studentProgress !== undefined
        ? `Downloading ${snapshot.studentProgress}%`
        : "Initializing…";
  } else if (studentReady) {
    obStudentStatus.textContent = studentState === "ready" ? "Ready" : "Cached";
    obStudentStatus.classList.add("is-ready");
  } else {
    const preset = findStudentModelPresetByRepoId(currentSettings.studentModelId);
    obStudentStatus.textContent = preset ? `~${preset.approxSizeMb} MB` : "Custom";
  }

  const anyLoading = ttsState === "loading" || studentState === "loading";
  btnObDownloadAll.disabled = anyLoading || (ttsReady && studentReady);
  btnObDownloadTts.disabled = anyLoading || ttsReady;
  if (ttsReady && studentReady) {
    btnObDownloadAll.textContent = "Voice & Layout AI ready";
  } else if (anyLoading) {
    btnObDownloadAll.textContent = "Downloading locally…";
  } else {
    btnObDownloadAll.textContent = "Download Voice & Layout AI (~750 MB)";
  }

  obReadyRow.classList.toggle("hidden", !ttsReady);

  const errMsg =
    ttsState === "error"
      ? snapshot?.ttsDetail
      : studentState === "error"
        ? snapshot?.studentDetail
        : null;
  if (errMsg) {
    obError.textContent = errMsg;
    obError.classList.remove("hidden");
  } else {
    obError.textContent = "";
    obError.classList.add("hidden");
  }
}

async function refreshCacheStatus(): Promise<void> {
  cacheStatus = await inspectLocalModelCache(
    currentSettings.ttsEngineId,
    currentSettings.studentModelId,
  );
  renderCacheStatus();
  renderOnboardingState(latestSnapshot);
}

function syncSettingsUi(settings: ExtensionSettings): void {
  applyThemeToDocument(settings.theme);
  syncModeUi(settings.readingMode);
  selEngine.value = settings.ttsEngineId;
  populateEngineOptions(settings.ttsEngineId, settings.voice, settings.language);
  inpPause.value = String(settings.pauseMs);
  selTheme.value = settings.theme;
  syncSpeedUi(settings.speed);
  chkStudent.checked = settings.useStudentOnnx;
  inpStudentModel.value = settings.studentModelId;
  populateStudentPresetOptions(settings.studentModelId);
  renderCacheStatus();
}

function formatHost(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./i, "");
  } catch {
    return "";
  }
}

function renderSnapshot(snapshot: PlaybackSnapshot): void {
  const prevTtsState = latestSnapshot?.ttsState;
  const prevStudentState = latestSnapshot?.studentState;
  latestSnapshot = snapshot;

  const status = summarizeStatusPill(
    snapshot.ttsState,
    snapshot.ttsDetail,
    snapshot.studentState,
    snapshot.studentDetail,
  );
  pillStatus.classList.remove("is-idle", "is-loading", "is-ready", "is-error");
  pillStatus.classList.add(`is-${status.tone}`);
  pillStatusText.textContent = status.text;
  pillStatus.title = status.title;

  syncModeUi(snapshot.readingMode);

  const hasSession = snapshot.totalSegments > 0;
  lblVoice.textContent =
    hasSession && currentSettings.language === AUTO_LANGUAGE_CODE && snapshot.activeVoice
      ? `Voice · Auto (${snapshot.activeVoice})`
      : "Voice";
  if (hasSession) {
    const num = snapshot.activeIndex >= 0 ? snapshot.activeIndex + 1 : 0;
    const kindLabel = snapshot.activeKind ? (KIND_LABELS[snapshot.activeKind] ?? snapshot.activeKind) : "";
    const langSuffix =
      currentSettings.language === AUTO_LANGUAGE_CODE && snapshot.activeLanguage
        ? ` · ${snapshot.activeLanguage.toUpperCase()}`
        : "";
    const stateSuffix =
      snapshot.playbackState === "loading"
        ? " · Loading…"
        : snapshot.playbackState === "paused"
          ? " · Paused"
          : "";
    npProgress.textContent = kindLabel
      ? `${num} / ${snapshot.totalSegments} · ${kindLabel}${langSuffix}${stateSuffix}`
      : `${num} / ${snapshot.totalSegments}${langSuffix}${stateSuffix}`;

    const host = formatHost(snapshot.tabUrl);
    const titleLabel = snapshot.title || host || "Active page";
    rtTitle.textContent = host && !titleLabel.includes(host) ? `${titleLabel} · ${host}` : titleLabel;
    rtTitle.title = snapshot.tabUrl ? `${titleLabel}\n${snapshot.tabUrl}` : titleLabel;

    rtDot.className = `p-tabdot ${snapshot.playbackState}`;
    readingTabBar.classList.remove("hidden");
    if (snapshot.playbackState === "paused") {
      rtLabel.textContent = "Paused tab";
    } else if (snapshot.playbackState === "playing") {
      rtLabel.textContent = "Reading tab";
    } else if (snapshot.playbackState === "loading") {
      rtLabel.textContent = "Loading audio";
    } else {
      rtLabel.textContent = "Loaded tab";
    }

    const onSameTab = currentTab?.tabId !== null && currentTab?.tabId === snapshot.tabId;
    if (snapshot.tabId === null) {
      btnGotoTab.disabled = true;
      btnGotoTab.textContent = "No Tab";
    } else if (onSameTab) {
      btnGotoTab.disabled = true;
      btnGotoTab.textContent = "This Tab";
    } else {
      btnGotoTab.disabled = false;
      btnGotoTab.textContent = "Go to Tab ↗";
    }

    if (!currentTab?.isNativePdf && !currentTab?.hasSelection && !currentTab?.isRestricted) {
      btnRead.textContent = onSameTab ? "Restart Page" : "Read This Tab";
    }
  } else {
    readingTabBar.classList.add("hidden");
    npProgress.textContent = "Ready";
    if (!currentTab?.isNativePdf && !currentTab?.hasSelection && !currentTab?.isRestricted) {
      btnRead.textContent = "Read Article";
    }
  }

  btnPrev.disabled = !hasSession;
  btnRewind.disabled = !hasSession;
  btnPlayPause.disabled = !hasSession;
  btnNext.disabled = !hasSession;
  btnStop.disabled = !hasSession;

  npSource.textContent = SOURCE_LABELS[snapshot.activeRewriteSource] ?? "Direct";
  npSource.classList.toggle(
    "is-accent",
    snapshot.activeRewriteSource === "student_onnx" ||
      snapshot.activeRewriteSource === "rewriting",
  );
  npSource.title =
    snapshot.activeRewriteSource === "student_onnx" && snapshot.activeStudentBackend
      ? `Local Student ONNX · ${snapshot.activeStudentBackend}`
      : snapshot.activeRewriteSource === "fallback_js"
        ? (snapshot.activeFallbackReason ?? "Guardrail fell back to standard JS reader")
        : npSource.textContent;

  if (snapshot.activeSpokenText) {
    npText.textContent = snapshot.activeSpokenText;
  } else if (snapshot.title) {
    npText.textContent = snapshot.title;
  }

  const isRewriting = snapshot.activeRewriteSource === "rewriting";
  npRewriteRail.classList.toggle("hidden", !isRewriting);
  if (isRewriting && snapshot.rewriteSlow) {
    rewriteSlowHint.textContent =
      snapshot.rewriteHint ?? "Running locally in Chrome — wait or read basic now.";
    rewriteSlowBox.classList.remove("hidden");
  } else {
    rewriteSlowHint.textContent = "";
    rewriteSlowBox.classList.add("hidden");
  }

  if (snapshot.activeRewriteSource === "fallback_js" && snapshot.activeFallbackReason) {
    fallbackReasonEl.textContent = snapshot.activeFallbackReason;
    btnOverrideStudent.disabled = !(snapshot.activeRawStudentText && snapshot.activeRawStudentText.trim());
    fallbackBox.classList.remove("hidden");
  } else {
    fallbackReasonEl.textContent = "";
    fallbackBox.classList.add("hidden");
  }

  if (snapshot.playbackState === "playing" || snapshot.playbackState === "loading") {
    btnPlayPause.innerHTML = PAUSE_ICON_SVG;
    btnPlayPause.title = "Pause";
    btnPlayPause.setAttribute("aria-label", "Pause");
    btnPlayPause.classList.add("is-accent-soft");
  } else if (snapshot.playbackState === "paused") {
    btnPlayPause.innerHTML = PLAY_ICON_SVG;
    btnPlayPause.title = "Resume";
    btnPlayPause.setAttribute("aria-label", "Resume");
    btnPlayPause.classList.add("is-accent-soft");
  } else {
    btnPlayPause.innerHTML = PLAY_ICON_SVG;
    btnPlayPause.title = "Play";
    btnPlayPause.setAttribute("aria-label", "Play");
    btnPlayPause.classList.remove("is-accent-soft");
  }

  if (snapshot.errorMessage) {
    npError.textContent = snapshot.errorMessage;
    npError.classList.remove("hidden");
  } else {
    npError.textContent = "";
    npError.classList.add("hidden");
  }

  renderOnboardingState(snapshot);

  if (
    (snapshot.ttsState === "ready" && prevTtsState !== "ready") ||
    (snapshot.studentState === "ready" && prevStudentState !== "ready") ||
    (snapshot.studentState === "unloaded" && prevStudentState !== "unloaded")
  ) {
    void refreshCacheStatus();
  }
}

async function persistSettingsPatch(patch: Partial<ExtensionSettings>): Promise<void> {
  currentSettings = await saveSettings({ ...currentSettings, ...patch });
  if (patch.theme !== undefined) {
    applyThemeToDocument(currentSettings.theme);
  }
  const res = await sendBg({ type: "DOMVOX_UPDATE_SETTINGS", settings: currentSettings });
  if (res.snapshot) {
    renderSnapshot(res.snapshot as PlaybackSnapshot);
  }
}

async function finishOnboarding(): Promise<void> {
  onboardingCard.classList.add("hidden");
  popupRoot.classList.remove("is-onboarding");
  if (!currentSettings.onboardingCompleted) {
    await persistSettingsPatch({ onboardingCompleted: true });
  }
}

async function init(): Promise<void> {
  currentSettings = await loadSettings();
  syncSettingsUi(currentSettings);

  const [stateRes, tabRes, detectedCache] = await Promise.all([
    sendBg({ type: "DOMVOX_GET_STATE" }),
    sendBg({ type: "DOMVOX_CHECK_TAB" }),
    inspectLocalModelCache(currentSettings.ttsEngineId, currentSettings.studentModelId),
  ]);
  cacheStatus = detectedCache;
  renderCacheStatus();

  if (tabRes.tabInfo) {
    currentTab = tabRes.tabInfo as TabInspectionInfo;
    if (currentTab.isNativePdf) {
      pdfBanner.classList.remove("hidden");
      btnRead.textContent = "Open PDF in Reader";
    } else if (currentTab.hasSelection) {
      btnRead.textContent = "Read Selection";
    } else if (currentTab.isRestricted) {
      btnRead.disabled = true;
      btnRead.textContent = "Restricted Page";
    }
  }
  if (stateRes.snapshot) {
    renderSnapshot(stateRes.snapshot as PlaybackSnapshot);
  } else {
    renderOnboardingState(null);
  }

  const bothReady =
    (cacheStatus.ttsCached || latestSnapshot?.ttsState === "ready") &&
    (cacheStatus.studentCached || latestSnapshot?.studentState === "ready");
  if (!currentSettings.onboardingCompleted) {
    if (bothReady) {
      await finishOnboarding();
    } else {
      onboardingCard.classList.remove("hidden");
      popupRoot.classList.add("is-onboarding");
    }
  }

  btnObDownloadAll.addEventListener("click", () => {
    obError.classList.add("hidden");
    const modelId = inpStudentModel.value.trim() || currentSettings.studentModelId;
    btnObDownloadAll.disabled = true;
    btnObDownloadTts.disabled = true;
    void Promise.allSettled([
      sendBg({ type: "DOMVOX_LOAD_TTS" }),
      sendBg({ type: "DOMVOX_LOAD_STUDENT", modelId }),
    ]).then(() => {
      void refreshCacheStatus();
    });
  });

  btnObDownloadTts.addEventListener("click", () => {
    obError.classList.add("hidden");
    btnObDownloadTts.disabled = true;
    void sendBg({ type: "DOMVOX_LOAD_TTS" }).finally(() => {
      void refreshCacheStatus();
    });
  });

  btnObSkip.addEventListener("click", () => {
    void finishOnboarding();
  });

  btnObDone.addEventListener("click", () => {
    void finishOnboarding();
  });

  btnObTest.addEventListener("click", async () => {
    const sampleDoc = createOnboardingSampleDocument(currentSettings.readingMode);
    const res = await sendBg({ type: "DOMVOX_START_DOC", doc: sampleDoc, tabId: null });
    if (res.snapshot) renderSnapshot(res.snapshot as PlaybackSnapshot);
  });

  btnShowOnboarding.addEventListener("click", () => {
    onboardingCard.classList.remove("hidden");
    popupRoot.classList.add("is-onboarding");
    void refreshCacheStatus();
  });

  btnGotoTab.addEventListener("click", () => {
    void sendBg({ type: "DOMVOX_FOCUS_READING_TAB" });
  });

  btnRead.addEventListener("click", async () => {
    npError.classList.add("hidden");
    if (currentTab?.isNativePdf && currentTab.url) {
      await sendBg({ type: "DOMVOX_OPEN_READER", pdfUrl: currentTab.url });
      return;
    }
    const res = await sendBg({ type: "DOMVOX_START_TAB_READ", mode: "auto" });
    if (res.ok === false && typeof res.error === "string") {
      npError.textContent = res.error;
      npError.classList.remove("hidden");
    } else if (res.snapshot) {
      renderSnapshot(res.snapshot as PlaybackSnapshot);
    }
  });

  btnOpenPdf.addEventListener("click", () => {
    void sendBg({ type: "DOMVOX_OPEN_READER", pdfUrl: currentTab?.url });
  });

  btnReader.addEventListener("click", () => {
    void sendBg({ type: "DOMVOX_OPEN_READER" });
  });

  btnPlayPause.addEventListener("click", async () => {
    const res = await sendBg({ type: "DOMVOX_PLAY_PAUSE" });
    if (res.snapshot) renderSnapshot(res.snapshot as PlaybackSnapshot);
  });

  btnPrev.addEventListener("click", async () => {
    const res = await sendBg({ type: "DOMVOX_PREV" });
    if (res.snapshot) renderSnapshot(res.snapshot as PlaybackSnapshot);
  });

  btnRewind.addEventListener("click", async () => {
    const res = await sendBg({ type: "DOMVOX_REWIND", seconds: 5 });
    if (res.snapshot) renderSnapshot(res.snapshot as PlaybackSnapshot);
  });

  btnNext.addEventListener("click", async () => {
    const res = await sendBg({ type: "DOMVOX_NEXT" });
    if (res.snapshot) renderSnapshot(res.snapshot as PlaybackSnapshot);
  });

  btnStop.addEventListener("click", async () => {
    const res = await sendBg({ type: "DOMVOX_STOP" });
    if (res.snapshot) renderSnapshot(res.snapshot as PlaybackSnapshot);
  });

  btnOverrideStudent.addEventListener("click", async () => {
    const res = await sendBg({ type: "DOMVOX_OVERRIDE_STUDENT" });
    if (res.snapshot) renderSnapshot(res.snapshot as PlaybackSnapshot);
  });

  btnRetryStudent.addEventListener("click", async () => {
    btnRetryStudent.disabled = true;
    try {
      const res = await sendBg({ type: "DOMVOX_RETRY_STUDENT" });
      if (res.snapshot) renderSnapshot(res.snapshot as PlaybackSnapshot);
    } finally {
      btnRetryStudent.disabled = false;
    }
  });

  btnSkipRewrite.addEventListener("click", async () => {
    btnSkipRewrite.disabled = true;
    try {
      const res = await sendBg({ type: "DOMVOX_SKIP_REWRITE" });
      if (res.snapshot) renderSnapshot(res.snapshot as PlaybackSnapshot);
    } finally {
      btnSkipRewrite.disabled = false;
    }
  });

  segMode.addEventListener("click", (event) => {
    const target = event.target instanceof Element ? event.target.closest("button[data-mode]") : null;
    if (!target) return;
    const mode = target.getAttribute("data-mode") === "summary" ? "summary" : "detailed";
    syncModeUi(mode);
    void persistSettingsPatch({ readingMode: mode });
  });

  selEngine.addEventListener("change", () => {
    const nextEngine: TtsEngineId =
      selEngine.value === "supertonic-3-onnx" ? "supertonic-3-onnx" : "neutts-mini-1-wasm";
    const nextVoice = getDefaultVoiceForEngine(nextEngine, "en");
    const nextLang = currentSettings.language === AUTO_LANGUAGE_CODE ? AUTO_LANGUAGE_CODE : "en";
    populateEngineOptions(nextEngine, nextVoice, nextLang);
    void persistSettingsPatch({
      ttsEngineId: nextEngine,
      voice: nextVoice,
      language: nextLang,
    }).then(() => refreshCacheStatus());
  });

  selVoice.addEventListener("change", () => {
    void persistSettingsPatch({ voice: selVoice.value });
  });

  selLanguage.addEventListener("change", () => {
    const nextLang = selLanguage.value;
    if (nextLang !== AUTO_LANGUAGE_CODE) {
      const resolved = resolveSessionVoiceAndLanguage(
        nextLang,
        currentSettings.ttsEngineId,
        currentSettings.voice,
      );
      selVoice.value = resolved.voice;
      void persistSettingsPatch({
        language: nextLang,
        voice: resolved.voice,
        languageUserSelected: true,
      });
      return;
    }
    void persistSettingsPatch({
      language: AUTO_LANGUAGE_CODE,
      languageUserSelected: true,
    });
  });

  inpPause.addEventListener("change", () => {
    const parsed = Number.parseInt(inpPause.value, 10);
    void persistSettingsPatch({ pauseMs: Number.isFinite(parsed) ? parsed : 260 });
  });

  selTheme.addEventListener("change", () => {
    const nextTheme: ThemePreference = normalizeThemePreference(selTheme.value);
    void persistSettingsPatch({ theme: nextTheme });
  });

  rngSpeed.addEventListener("input", () => {
    const parsedIdx = Number.parseInt(rngSpeed.value, 10);
    const idx = Math.max(
      0,
      Math.min(SPEED_SNAP_STOPS.length - 1, Number.isFinite(parsedIdx) ? parsedIdx : 2),
    );
    const nextSpeed = SPEED_SNAP_STOPS[idx];
    syncSpeedUi(nextSpeed);
    void persistSettingsPatch({ speed: nextSpeed });
  });

  inpSpeed.addEventListener("change", () => {
    const raw = Number.parseFloat(inpSpeed.value);
    const nextSpeed = clampExtensionSpeed(Number.isFinite(raw) ? raw : currentSettings.speed);
    syncSpeedUi(nextSpeed);
    void persistSettingsPatch({ speed: nextSpeed });
  });

  chkStudent.addEventListener("change", () => {
    void persistSettingsPatch({ useStudentOnnx: chkStudent.checked });
  });

  selStudentPreset.addEventListener("change", () => {
    const selectedId = selStudentPreset.value;
    if (selectedId === CUSTOM_MODEL_PRESET_ID) {
      customModelWrap.classList.remove("hidden");
      inpStudentModel.focus();
      void refreshCacheStatus();
      return;
    }
    const preset = getStudentModelPresetById(selectedId);
    if (!preset) return;
    customModelWrap.classList.add("hidden");
    inpStudentModel.value = preset.repoId;
    void persistSettingsPatch({ studentModelId: preset.repoId }).then(() => refreshCacheStatus());
  });

  inpStudentModel.addEventListener("change", () => {
    const customId = inpStudentModel.value.trim();
    if (!customId) return;
    void persistSettingsPatch({ studentModelId: customId }).then(() => refreshCacheStatus());
  });

  btnLoadStudent.addEventListener("click", async () => {
    const modelId = inpStudentModel.value.trim();
    if (!modelId) return;
    btnLoadStudent.disabled = true;
    try {
      const res = await sendBg({ type: "DOMVOX_LOAD_STUDENT", modelId });
      if (res.snapshot) {
        const snap = res.snapshot as PlaybackSnapshot;
        renderSnapshot(snap);
        if (snap.studentState === "error") {
          npError.textContent = snap.studentDetail || "Student ONNX failed to load.";
          npError.classList.remove("hidden");
        }
      }
    } finally {
      btnLoadStudent.disabled = false;
      void refreshCacheStatus();
    }
  });

  btnClearCache.addEventListener("click", async () => {
    btnClearCache.disabled = true;
    try {
      const res = await sendBg({ type: "DOMVOX_CLEAR_MODEL_CACHE" });
      if (res.snapshot) renderSnapshot(res.snapshot as PlaybackSnapshot);
    } finally {
      await refreshCacheStatus();
    }
  });

  chrome.runtime.onMessage.addListener((msg: unknown) => {
    if (
      msg &&
      typeof msg === "object" &&
      (msg as { type?: string }).type === "DOMVOX_OFFSCREEN_SNAPSHOT"
    ) {
      const snap = (msg as { snapshot?: PlaybackSnapshot }).snapshot;
      if (snap) renderSnapshot(snap);
    }
  });
}

void init();
