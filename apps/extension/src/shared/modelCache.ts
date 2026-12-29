import { NEUTTS_ENGINE_ID, type TtsEngineId } from "../../../workbench/src/tts/adapter.ts";

export const NEUTTS_CACHE_NAME = "domvox-neutts-mini-1-v1";
export const SUPERTONIC_CACHE_NAME = "domvox-supertonic-3-v1";
export const TRANSFORMERS_CACHE_NAME = "transformers-cache";

export interface LocalModelCacheStatus {
  ttsCached: boolean;
  studentCached: boolean;
  cachedStudentEntries: number;
}

function getTtsCacheName(engineId: TtsEngineId): string {
  return engineId === NEUTTS_ENGINE_ID ? NEUTTS_CACHE_NAME : SUPERTONIC_CACHE_NAME;
}

export async function inspectLocalModelCache(
  ttsEngineId: TtsEngineId,
  studentModelId: string,
): Promise<LocalModelCacheStatus> {
  if (typeof caches === "undefined") {
    return { ttsCached: false, studentCached: false, cachedStudentEntries: 0 };
  }

  let ttsCached = false;
  try {
    const ttsCache = await caches.open(getTtsCacheName(ttsEngineId));
    const ttsKeys = await ttsCache.keys();
    ttsCached = ttsKeys.length > 0;
  } catch {
    ttsCached = false;
  }

  const normalizedModel = studentModelId.trim().toLowerCase();
  let cachedStudentEntries = 0;
  if (normalizedModel) {
    try {
      const llmCache = await caches.open(TRANSFORMERS_CACHE_NAME);
      const llmKeys = await llmCache.keys();
      for (const req of llmKeys) {
        const url = req.url.toLowerCase();
        if (
          url.includes(normalizedModel) &&
          (url.includes(".onnx") || url.includes("onnx_data"))
        ) {
          cachedStudentEntries += 1;
        }
      }
    } catch {
      cachedStudentEntries = 0;
    }
  }

  return {
    ttsCached,
    studentCached: cachedStudentEntries > 0,
    cachedStudentEntries,
  };
}

export async function clearStudentModelCache(): Promise<boolean> {
  if (typeof caches === "undefined") return false;
  try {
    return await caches.delete(TRANSFORMERS_CACHE_NAME);
  } catch {
    return false;
  }
}
