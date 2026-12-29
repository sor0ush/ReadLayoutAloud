export type StatusPillTone = "idle" | "loading" | "ready" | "error";

export interface StatusPillSummary {
  text: string;
  title: string;
  tone: StatusPillTone;
}

/** Keep download pills short so changing filenames cannot reflow the popup header. */
export function compactPillText(detail: string): string {
  const trimmed = detail.trim();
  if (trimmed.startsWith("Loading") && trimmed.includes(" · ")) {
    return trimmed.slice(0, trimmed.indexOf(" · ")).trim();
  }
  return trimmed;
}

/** Collapse dual TTS + AI Rewriter status strings into one calm header status pill. */
export function summarizeStatusPill(
  ttsState: string,
  ttsDetail: string,
  studentState: string,
  studentDetail: string,
): StatusPillSummary {
  const ttsFull = ttsDetail.trim() || "TTS Idle";
  const studentFull = studentDetail.trim() || "AI Rewriter Idle";
  const title = `TTS: ${ttsFull} · AI Rewriter: ${studentFull}`;

  if (ttsState === "error") {
    return {
      text: compactPillText(ttsFull) || "TTS error",
      title,
      tone: "error",
    };
  }
  if (studentState === "error") {
    return {
      text: compactPillText(studentFull) || "AI error",
      title,
      tone: "error",
    };
  }
  if (ttsState === "loading") {
    return {
      text: compactPillText(ttsFull) || "Loading…",
      title,
      tone: "loading",
    };
  }
  if (studentState === "loading") {
    return {
      text: compactPillText(studentFull) || "Loading…",
      title,
      tone: "loading",
    };
  }
  if (ttsState === "ready" || studentState === "ready") {
    return {
      text: "Ready",
      title,
      tone: "ready",
    };
  }
  return {
    text: "Idle",
    title,
    tone: "idle",
  };
}
