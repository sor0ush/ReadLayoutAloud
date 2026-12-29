import type { BlockKind } from "../../../../contracts/schema.ts";

export const SLOW_REWRITE_THRESHOLD_MS = 2000;
export const REWRITE_TICK_MS = 2000;

export interface RewriteStatusInput {
  kind: BlockKind | null;
  rowCount: number | null;
  elapsedMs: number;
  studentLoading: boolean;
  studentProgress: number | null;
}

export interface RewriteStatusInfo {
  headline: string;
  hint: string | null;
  isSlow: boolean;
  elapsedSec: number;
}

export function formatRewriteProgress(input: RewriteStatusInput): RewriteStatusInfo {
  const blockLabel =
    input.kind === "math"
      ? "equation"
      : input.kind === "table" && input.rowCount && input.rowCount > 0
        ? `${input.rowCount}-row table`
        : "table";

  const elapsedSec = Math.floor(Math.max(0, input.elapsedMs) / 1000);
  const isSlow = input.elapsedMs >= SLOW_REWRITE_THRESHOLD_MS;

  if (input.studentLoading) {
    const pct = input.studentProgress !== null ? ` (${input.studentProgress}%)` : "";
    return {
      headline: isSlow
        ? `Loading local Layout AI${pct} · ${elapsedSec}s`
        : `Loading local Layout AI${pct}…`,
      hint: isSlow ? "Initializing the local model — or read the basic version now." : null,
      isSlow,
      elapsedSec,
    };
  }

  if (!isSlow) {
    return {
      headline: `Turning ${blockLabel} into natural speech…`,
      hint: null,
      isSlow: false,
      elapsedSec,
    };
  }

  if (elapsedSec < 6) {
    return {
      headline: `Rewriting ${blockLabel} locally · ${elapsedSec}s`,
      hint: "Running locally in Chrome — wait for natural narration or read basic now.",
      isSlow: true,
      elapsedSec,
    };
  }

  return {
    headline: `Still rewriting ${blockLabel} locally · ${elapsedSec}s`,
    hint: "Complex blocks take a few seconds locally, or read the basic version now.",
    isSlow: true,
    elapsedSec,
  };
}
