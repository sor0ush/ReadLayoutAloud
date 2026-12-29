import { DEFAULT_STUDENT_MODEL_ID } from "../../../workbench/src/llm/prompt.ts";

export interface StudentModelPreset {
  id: string;
  label: string;
  repoId: string;
  approxSizeMb: number;
  note: string;
  englishOnly: boolean;
}

export const CUSTOM_MODEL_PRESET_ID = "custom" as const;

export const STUDENT_MODEL_PRESETS: readonly StudentModelPreset[] = [
  {
    id: "qwen35-0.8b-sft",
    label: "Qwen3.5-0.8B SFT (Recommended · ~667 MB)",
    repoId: DEFAULT_STUDENT_MODEL_ID,
    approxSizeMb: 667,
    note: "Natural spoken narration for tables & math (English)",
    englishOnly: true,
  },
];

export function findStudentModelPresetByRepoId(repoId: string): StudentModelPreset | null {
  const normalized = repoId.trim();
  if (!normalized) return null;
  return STUDENT_MODEL_PRESETS.find((preset) => preset.repoId === normalized) ?? null;
}

export function getStudentModelPresetById(id: string): StudentModelPreset | null {
  return STUDENT_MODEL_PRESETS.find((preset) => preset.id === id) ?? null;
}
