import {
  NEUTTS_ENGINE_ID,
  NEUTTS_LANGUAGES,
  NEUTTS_VOICE_PRESETS,
  SUPERTONIC_LANGUAGES,
  getDefaultVoiceForEngine,
  type TtsEngineId,
} from "../../../workbench/src/tts/adapter.ts";

export const AUTO_LANGUAGE_CODE = "auto" as const;

export type LanguageDetectionSource = "cld3" | "metadata" | "url" | "script" | "default";

export interface DetectedLanguageResult {
  language: string;
  source: LanguageDetectionSource;
  reliable: boolean;
}

export type ChromeDetectLanguageResult = {
  isReliable: boolean;
  languages: Array<{ language: string; percentage: number }>;
};

export type DetectLanguageFn = (text: string) => Promise<ChromeDetectLanguageResult>;

const URL_PATH_LANG_CODES = new Set([
  "de",
  "it",
  "fr",
  "es",
  "pt",
  "ko",
  "zh",
  "ja",
  "nl",
  "pl",
  "tr",
  "ru",
  "ar",
  "en",
]);

const CCTLD_LANG_MAP: Readonly<Record<string, string>> = {
  it: "it",
  de: "de",
  fr: "fr",
  es: "es",
  pt: "pt",
  jp: "ja",
  kr: "ko",
  nl: "nl",
  pl: "pl",
  tr: "tr",
  ru: "ru",
};

export function normalizeLanguageTag(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const firstEntry = raw.split(",")[0] ?? "";
  const cleaned = firstEntry.trim().replace(/_/g, "-").toLowerCase();
  if (!cleaned || cleaned === "und" || cleaned === "auto" || cleaned === "unknown") {
    return null;
  }
  if (cleaned === "en-gb" || cleaned.startsWith("en-gb-")) return "en-GB";
  if (cleaned.startsWith("en-") || cleaned === "en") return "en";
  if (cleaned.startsWith("zh-") || cleaned === "zh") return "zh";
  if (cleaned.startsWith("pt-") || cleaned === "pt") return "pt";
  const primary = cleaned.split("-")[0];
  return /^[a-z]{2,3}$/.test(primary) ? primary : null;
}

export function extractPageLanguageHint(doc: Document | null | undefined): string | null {
  if (!doc) return null;
  const htmlLang = normalizeLanguageTag(doc.documentElement?.getAttribute("lang"));
  if (htmlLang) return htmlLang;

  const contentLang = normalizeLanguageTag(
    doc.querySelector('meta[http-equiv="content-language" i]')?.getAttribute("content"),
  );
  if (contentLang) return contentLang;

  const ogLocale = normalizeLanguageTag(
    doc.querySelector('meta[property="og:locale" i]')?.getAttribute("content"),
  );
  if (ogLocale) return ogLocale;

  return null;
}

export function extractUrlLanguageHint(url: string | null | undefined): string | null {
  if (!url) return null;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }

  const segments = parsed.pathname
    .split("/")
    .map((s) => s.trim())
    .filter(Boolean);
  if (segments.length > 0) {
    const first = segments[0].toLowerCase().replace(/_/g, "-");
    if (first === "en-gb") return "en-GB";
    const norm = normalizeLanguageTag(first);
    if (norm && (norm === first || first.startsWith(`${norm}-`)) && URL_PATH_LANG_CODES.has(norm)) {
      return norm;
    }
  }

  const hostParts = parsed.hostname.toLowerCase().split(".").filter(Boolean);
  if (hostParts.length >= 2) {
    const tld = hostParts[hostParts.length - 1];
    if (tld in CCTLD_LANG_MAP) {
      return CCTLD_LANG_MAP[tld];
    }
  }

  return null;
}

export function detectScriptLanguage(text: string): string | null {
  const sample = text.slice(0, 1200);
  if (!sample.trim()) return null;

  const counts: Array<[string, number]> = [
    ["ko", (sample.match(/[\uac00-\ud7af\u1100-\u11ff]/g) ?? []).length],
    ["ja", (sample.match(/[\u3040-\u309f\u30a0-\u30ff]/g) ?? []).length],
    ["zh", (sample.match(/[\u4e00-\u9fff]/g) ?? []).length],
    ["ar", (sample.match(/[\u0600-\u06ff]/g) ?? []).length],
    ["ru", (sample.match(/[\u0400-\u04ff]/g) ?? []).length],
    ["el", (sample.match(/[\u0370-\u03ff]/g) ?? []).length],
    ["hi", (sample.match(/[\u0900-\u097f]/g) ?? []).length],
  ];

  // Japanese mixes Kanji with Kana; prefer Japanese when Kana is present.
  const jaCount = counts.find(([code]) => code === "ja")?.[1] ?? 0;
  if (jaCount >= 2) return "ja";

  counts.sort((a, b) => b[1] - a[1]);
  const [bestCode, bestCount] = counts[0];
  return bestCount >= 3 ? bestCode : null;
}

export function isEnglishLanguageCode(lang: string | null | undefined): boolean {
  const normalized = normalizeLanguageTag(lang);
  return normalized === "en" || normalized === "en-GB";
}

async function runDefaultChromeDetect(sample: string): Promise<ChromeDetectLanguageResult | null> {
  if (typeof chrome === "undefined" || typeof chrome.i18n?.detectLanguage !== "function") {
    return null;
  }
  return new Promise((resolve) => {
    try {
      chrome.i18n.detectLanguage(sample, (result) => {
        resolve(result ?? null);
      });
    } catch {
      resolve(null);
    }
  });
}

export async function detectLanguageLocally(
  sampleText: string,
  pageLangHint?: string | null,
  detectFn?: DetectLanguageFn,
  urlHint?: string | null,
): Promise<DetectedLanguageResult> {
  const sample = sampleText.trim().slice(0, 1200);
  let cldTop: { language: string; percentage: number; isReliable: boolean } | null = null;

  if (sample) {
    const cld = detectFn ? await detectFn(sample) : await runDefaultChromeDetect(sample);
    if (cld?.languages?.length) {
      const sorted = [...cld.languages].sort((a, b) => b.percentage - a.percentage);
      const top = sorted[0];
      const normalized = normalizeLanguageTag(top.language);
      if (normalized) {
        cldTop = {
          language: normalized,
          percentage: top.percentage,
          isReliable: Boolean(cld.isReliable),
        };
      }
    }
  }

  // 1. Reliable CLD3 detection wins (handles foreign articles inside English shells and PDFs).
  if (cldTop && cldTop.isReliable && cldTop.percentage >= 60) {
    return {
      language: cldTop.language,
      source: "cld3",
      reliable: true,
    };
  }

  // 2. Explicit page metadata beats uncertain CLD3 on short headlines / news homepages.
  const metaLang = normalizeLanguageTag(pageLangHint);
  if (metaLang) {
    return {
      language: metaLang,
      source: "metadata",
      reliable: false,
    };
  }

  // 3. Secondary CLD3 guess when no page metadata exists.
  if (cldTop && cldTop.percentage >= 50) {
    return {
      language: cldTop.language,
      source: "cld3",
      reliable: cldTop.isReliable,
    };
  }

  // 4. URL path segment (/de/, /it/) or unambiguous single-language ccTLD (.it, .de).
  const urlLang = extractUrlLanguageHint(urlHint);
  if (urlLang) {
    return {
      language: urlLang,
      source: "url",
      reliable: false,
    };
  }

  // 5. Unicode script heuristic fallback.
  const scriptLang = detectScriptLanguage(sample);
  if (scriptLang) {
    return {
      language: scriptLang,
      source: "script",
      reliable: false,
    };
  }

  return {
    language: "en",
    source: "default",
    reliable: false,
  };
}

export interface ResolvedSessionSpeechConfig {
  language: string;
  voice: string;
  supported: boolean;
  note: string | null;
}

export function resolveSessionVoiceAndLanguage(
  detectedLang: string,
  engineId: TtsEngineId,
  preferredVoice: string,
): ResolvedSessionSpeechConfig {
  const normalized = normalizeLanguageTag(detectedLang) ?? "en";

  if (engineId === NEUTTS_ENGINE_ID) {
    const matched = (NEUTTS_LANGUAGES as readonly string[]).find((code) => code === normalized);
    if (matched) {
      const currentPreset = NEUTTS_VOICE_PRESETS.find((preset) => preset.id === preferredVoice);
      const matchesVoice =
        currentPreset &&
        (currentPreset.language === matched ||
          (matched === "en-GB" && currentPreset.language === "en"));
      if (matchesVoice) {
        return {
          language: matched,
          voice: preferredVoice,
          supported: true,
          note: null,
        };
      }

      const targetVoiceLang = matched === "en-GB" ? "en" : matched;
      const sameGenderPreset = currentPreset
        ? NEUTTS_VOICE_PRESETS.find(
            (preset) =>
              preset.language === targetVoiceLang && preset.gender === currentPreset.gender,
          )
        : undefined;
      return {
        language: matched,
        voice: sameGenderPreset?.id ?? getDefaultVoiceForEngine(NEUTTS_ENGINE_ID, matched),
        supported: true,
        note: null,
      };
    }

    const fallbackVoice = NEUTTS_VOICE_PRESETS.some((preset) => preset.id === preferredVoice)
      ? preferredVoice
      : getDefaultVoiceForEngine(NEUTTS_ENGINE_ID, "en");
    return {
      language: "en",
      voice: fallbackVoice,
      supported: false,
      note: `Detected ${normalized}; NeuTTS uses English (switch to Supertonic 3 for more languages)`,
    };
  }

  const supertonicCode = normalized === "en-GB" ? "en" : normalized;
  const supported = (SUPERTONIC_LANGUAGES as readonly string[]).includes(supertonicCode);
  return {
    language: supported ? supertonicCode : "na",
    voice: preferredVoice || getDefaultVoiceForEngine("supertonic-3-onnx", supertonicCode),
    supported,
    note: supported
      ? null
      : `Detected ${normalized}; using Supertonic auto language mode`,
  };
}
