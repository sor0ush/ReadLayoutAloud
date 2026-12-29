export const PROGRESS_THROTTLE_MS = 1200;

export interface ProgressInput {
  file?: string;
  progress?: number;
  loaded?: number;
  total?: number;
}

interface TrackedFileProgress {
  loaded: number;
  total: number;
  progress: number;
}

export interface ProgressUpdate {
  percent: number | null;
  shouldEmit: boolean;
}

function clampPct(value: number): number {
  return Math.max(0, Math.min(100, value));
}

/**
 * Smooths concurrent file download progress events:
 * - Aggregates bytes across parallel files so percentages never ping-pong backward.
 * - Caps loading progress at 99% so 100% is reserved for the ready state.
 * - Emits at most once every `throttleMs` (default 1200 ms) after the initial loading tick.
 */
export class DownloadProgressTracker {
  private readonly throttleMs: number;
  private readonly now: () => number;
  private readonly files = new Map<string, TrackedFileProgress>();
  private maxReportedPct = 0;
  private lastEmitAt = -Infinity;
  private lastEmittedPct: number | null = null;
  private hasEmittedLoading = false;

  constructor(throttleMs = PROGRESS_THROTTLE_MS, now: () => number = () => Date.now()) {
    this.throttleMs = throttleMs;
    this.now = now;
  }

  reset(): void {
    this.files.clear();
    this.maxReportedPct = 0;
    this.lastEmitAt = -Infinity;
    this.lastEmittedPct = null;
    this.hasEmittedLoading = false;
  }

  shouldEmitLoadingState(): boolean {
    if (this.hasEmittedLoading) {
      return false;
    }
    this.hasEmittedLoading = true;
    this.lastEmitAt = this.now();
    return true;
  }

  recordProgress(input: ProgressInput): ProgressUpdate {
    const key = input.file?.trim() || "__single__";
    if (
      typeof input.loaded === "number" &&
      Number.isFinite(input.loaded) &&
      input.loaded >= 0 &&
      typeof input.total === "number" &&
      Number.isFinite(input.total) &&
      input.total > 0
    ) {
      const clampedLoaded = Math.min(input.loaded, input.total);
      this.files.set(key, {
        loaded: clampedLoaded,
        total: input.total,
        progress: (clampedLoaded / input.total) * 100,
      });
    } else if (typeof input.progress === "number" && Number.isFinite(input.progress)) {
      this.files.set(key, {
        loaded: 0,
        total: 0,
        progress: clampPct(input.progress),
      });
    }

    let rawPct: number | null = null;
    let sumLoaded = 0;
    let sumTotal = 0;
    let hasByteTotals = false;
    let sumProgress = 0;

    for (const entry of this.files.values()) {
      sumProgress += entry.progress;
      if (entry.total > 0) {
        hasByteTotals = true;
        sumLoaded += entry.loaded;
        sumTotal += entry.total;
      }
    }

    if (hasByteTotals && sumTotal > 0) {
      rawPct = Math.round((sumLoaded / sumTotal) * 100);
    } else if (this.files.size > 0) {
      rawPct = Math.round(sumProgress / this.files.size);
    }

    const percent =
      rawPct === null
        ? this.lastEmittedPct
        : Math.max(this.maxReportedPct, Math.min(99, rawPct));
    if (percent !== null) {
      this.maxReportedPct = Math.max(this.maxReportedPct, percent);
    }

    const ts = this.now();
    if (!this.hasEmittedLoading) {
      this.hasEmittedLoading = true;
      this.lastEmitAt = ts;
      this.lastEmittedPct = percent;
      return { percent, shouldEmit: true };
    }

    if (ts - this.lastEmitAt >= this.throttleMs && percent !== null && percent !== this.lastEmittedPct) {
      this.lastEmitAt = ts;
      this.lastEmittedPct = percent;
      return { percent, shouldEmit: true };
    }

    return {
      percent: this.lastEmittedPct ?? percent,
      shouldEmit: false,
    };
  }
}
