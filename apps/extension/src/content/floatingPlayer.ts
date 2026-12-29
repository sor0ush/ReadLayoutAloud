import type { PlaybackSnapshot } from "../shared/protocol.ts";

export interface FloatingPlayerCallbacks {
  onPlayPause: () => void;
  onRewind: () => void;
  onPrev: () => void;
  onNext: () => void;
  onStop: () => void;
  onToggleMode: () => void;
  onSkipRewrite?: () => void;
}

const HOST_ID = "domvox-shadow-host";

const SOURCE_BADGE_LABELS: Record<PlaybackSnapshot["activeRewriteSource"], string> = {
  student_onnx: "AI Rewrite",
  fallback_js: "Fallback · JS",
  baseline_js: "Standard",
  rewriting: "Rewriting…",
  direct: "Direct",
};

const BRAND_MARK_SVG = `<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="7" width="4" height="10" rx="1.6" fill="currentColor"/><rect x="10" y="3.5" width="4" height="17" rx="1.6" fill="currentColor"/><rect x="17" y="5.5" width="4" height="13" rx="1.6" fill="currentColor"/></svg>`;
const PLAY_ICON_SVG = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m7 4 12 8-12 8V4Z"/></svg>`;
const PAUSE_ICON_SVG = `<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/></svg>`;

export class FloatingPlayerOverlay {
  private host: HTMLDivElement | null = null;
  private els: {
    bar: HTMLDivElement;
    progress: HTMLSpanElement;
    source: HTMLSpanElement;
    modeBtn: HTMLButtonElement;
    playBtn: HTMLButtonElement;
    skipBtn: HTMLButtonElement;
    status: HTMLDivElement;
    hint: HTMLDivElement;
  } | null = null;
  private readonly callbacks: FloatingPlayerCallbacks;

  constructor(callbacks: FloatingPlayerCallbacks) {
    this.callbacks = callbacks;
  }

  private ensureMounted(): void {
    if (this.host && this.host.isConnected && this.els) return;
    const existing = document.getElementById(HOST_ID);
    if (existing) existing.remove();

    const host = document.createElement("div");
    host.id = HOST_ID;
    host.setAttribute("data-domvox-ui", "true");
    host.style.cssText =
      "position:fixed;right:20px;bottom:20px;z-index:2147483647;font-family:system-ui,-apple-system,Segoe UI,sans-serif;";
    const shadow = host.attachShadow({ mode: "open" });

    shadow.innerHTML = `
      <style>
        *, *::before, *::after { box-sizing: border-box; }
        .bar {
          --bg: #f6f1e8;
          --surface: #fffdf8;
          --fill: #ede5d8;
          --ink: #1c1915;
          --muted: #5c564c;
          --accent: #0f766e;
          --hi: rgba(255, 255, 255, 0.7);
          --sh: rgba(48, 36, 18, 0.24);
          --line: color-mix(in oklab, var(--ink) 11%, transparent);
          --line-strong: color-mix(in oklab, var(--ink) 18%, transparent);
          --hover-fill: color-mix(in oklab, var(--ink) 6%, var(--surface));
          --accent-soft: color-mix(in oklab, var(--accent) 13%, var(--surface));
          --accent-text: color-mix(in oklab, var(--accent) 82%, var(--ink));
          --ease: cubic-bezier(0.2, 0.8, 0.2, 1);

          display: flex;
          flex-direction: column;
          gap: 7px;
          min-width: 296px;
          max-width: 348px;
          padding: 11px 12px;
          border-radius: 12px;
          background: var(--surface);
          color: var(--ink);
          border: 1px solid var(--line-strong);
          box-shadow:
            inset 0 1px 0 var(--hi),
            0 2px 4px rgba(0, 0, 0, 0.08),
            0 18px 40px -12px var(--sh);
          font-family: system-ui, -apple-system, "Segoe UI", Roboto, "Noto Sans", sans-serif;
          font-size: 12px;
          line-height: 1.35;
        }
        @media (prefers-color-scheme: dark) {
          .bar[data-theme="system"] {
            --bg: #151412;
            --surface: #1d1b18;
            --fill: #272420;
            --ink: #f2ede4;
            --muted: #a39b8f;
            --accent: #2da497;
            --hi: rgba(255, 250, 240, 0.06);
            --sh: rgba(0, 0, 0, 0.6);
          }
        }
        .bar[data-theme="dark"] {
          --bg: #151412;
          --surface: #1d1b18;
          --fill: #272420;
          --ink: #f2ede4;
          --muted: #a39b8f;
          --accent: #2da497;
          --hi: rgba(255, 250, 240, 0.06);
          --sh: rgba(0, 0, 0, 0.6);
        }
        .top {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 8px;
        }
        .brand {
          display: flex;
          align-items: center;
          gap: 6px;
          min-width: 0;
        }
        .mark {
          display: inline-grid;
          place-items: center;
          flex: none;
          width: 16px;
          height: 16px;
          border-radius: 4px;
          background: var(--ink);
          color: var(--bg);
        }
        .mark svg {
          width: 10px;
          height: 10px;
          display: block;
        }
        .wordmark {
          font-family: "Iowan Old Style", "Palatino Linotype", Palatino, Georgia, "Liberation Serif", serif;
          font-size: 13px;
          font-weight: 600;
          letter-spacing: -0.015em;
          white-space: nowrap;
        }
        .progress {
          font-size: 11px;
          font-weight: 500;
          font-variant-numeric: tabular-nums;
          color: var(--muted);
          white-space: nowrap;
        }
        .badge {
          display: inline-flex;
          align-items: center;
          flex: none;
          height: 20px;
          padding: 0 7px;
          border-radius: 6px;
          background: var(--fill);
          color: var(--muted);
          font-size: 11px;
          font-weight: 500;
          white-space: nowrap;
        }
        .badge.is-accent {
          background: var(--accent-soft);
          color: var(--accent-text);
        }
        .status {
          font-size: 12px;
          color: var(--muted);
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
        }
        .rewrite-rail {
          display: none;
          height: 2px;
          border-radius: 999px;
          background: var(--fill);
          overflow: hidden;
        }
        .bar.is-rewriting .rewrite-rail {
          display: block;
        }
        .rewrite-bar {
          width: 38%;
          height: 100%;
          border-radius: 999px;
          background: var(--accent);
          animation: rl-indeterminate 2.4s ease-in-out infinite;
        }
        @keyframes rl-indeterminate {
          0% { transform: translateX(-110%); }
          100% { transform: translateX(280%); }
        }
        .hint {
          display: none;
          font-size: 11px;
          color: var(--muted);
          line-height: 1.3;
        }
        .hint.is-visible {
          display: block;
        }
        .hidden {
          display: none !important;
        }
        .controls {
          display: flex;
          align-items: center;
          gap: 5px;
        }
        button {
          appearance: none;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          gap: 3px;
          height: 28px;
          padding: 0 8px;
          border-radius: 7px;
          border: 1px solid var(--line-strong);
          background: var(--surface);
          color: var(--ink);
          font: 500 11.5px/1 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
          font-variant-numeric: tabular-nums;
          cursor: pointer;
          transition:
            background-color 150ms var(--ease),
            border-color 150ms var(--ease),
            transform 90ms var(--ease);
        }
        button:hover {
          background: var(--hover-fill);
          border-color: color-mix(in oklab, var(--ink) 28%, transparent);
        }
        button:active {
          transform: scale(0.985) translateY(0.5px);
        }
        button:focus-visible {
          outline: 2px solid var(--accent);
          outline-offset: 2px;
        }
        button svg {
          width: 14px;
          height: 14px;
          flex: none;
          stroke: currentColor;
          fill: none;
          stroke-width: 1.7;
          stroke-linecap: round;
          stroke-linejoin: round;
        }
        button.icon-only {
          width: 30px;
          padding: 0;
        }
        button.is-accent-soft {
          background: var(--accent-soft);
          border-color: color-mix(in oklab, var(--accent) 32%, transparent);
          color: var(--accent-text);
        }
        button.spacer {
          margin-left: auto;
        }
        @media (prefers-reduced-motion: reduce) {
          button { transition: none; }
          .rewrite-bar { animation: none; width: 100%; transform: none; }
        }
      </style>
      <div class="bar" data-theme="system" role="region" aria-label="ReadLayout Aloud player">
        <div class="top">
          <div class="brand">
            <span class="mark">${BRAND_MARK_SVG}</span>
            <span class="wordmark">ReadLayout Aloud</span>
            <span class="progress" data-el="progress">0 / 0</span>
          </div>
          <span class="badge" data-el="source">Direct</span>
        </div>
        <div class="rewrite-rail" aria-hidden="true"><div class="rewrite-bar"></div></div>
        <div class="status" data-el="status">Ready</div>
        <div class="hint" data-el="hint"></div>
        <div class="controls">
          <button type="button" class="icon-only" data-action="prev" title="Previous segment" aria-label="Previous segment">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19 20 9 12l10-8v16Z"/><path d="M5 19V5"/></svg>
          </button>
          <button type="button" data-action="rewind" title="Rewind 5 seconds" aria-label="Rewind 5 seconds">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/></svg>
            <span>5s</span>
          </button>
          <button type="button" class="icon-only is-accent-soft" data-el="play" data-action="play" title="Pause" aria-label="Pause">
            ${PAUSE_ICON_SVG}
          </button>
          <button type="button" class="icon-only" data-action="next" title="Next segment" aria-label="Next segment">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 4 10 8-10 8V4Z"/><path d="M19 5v14"/></svg>
          </button>
          <button type="button" class="is-accent-soft hidden" data-el="skip" data-action="skip-rewrite" title="Read basic version now">Read basic</button>
          <button type="button" class="spacer" data-el="mode" data-action="mode" title="Toggle detailed / summary mode">Detailed</button>
          <button type="button" class="icon-only" data-action="stop" title="Stop and close" aria-label="Stop and close">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>
          </button>
        </div>
      </div>
    `;

    shadow.querySelector('[data-action="prev"]')?.addEventListener("click", () => this.callbacks.onPrev());
    shadow.querySelector('[data-action="rewind"]')?.addEventListener("click", () => this.callbacks.onRewind());
    shadow.querySelector('[data-action="play"]')?.addEventListener("click", () => this.callbacks.onPlayPause());
    shadow.querySelector('[data-action="next"]')?.addEventListener("click", () => this.callbacks.onNext());
    shadow.querySelector('[data-action="mode"]')?.addEventListener("click", () => this.callbacks.onToggleMode());
    shadow.querySelector('[data-action="skip-rewrite"]')?.addEventListener("click", () => this.callbacks.onSkipRewrite?.());
    shadow.querySelector('[data-action="stop"]')?.addEventListener("click", () => this.callbacks.onStop());

    (document.documentElement ?? document.body).appendChild(host);
    this.host = host;
    this.els = {
      bar: shadow.querySelector(".bar") as HTMLDivElement,
      progress: shadow.querySelector('[data-el="progress"]') as HTMLSpanElement,
      source: shadow.querySelector('[data-el="source"]') as HTMLSpanElement,
      modeBtn: shadow.querySelector('[data-el="mode"]') as HTMLButtonElement,
      playBtn: shadow.querySelector('[data-el="play"]') as HTMLButtonElement,
      skipBtn: shadow.querySelector('[data-el="skip"]') as HTMLButtonElement,
      status: shadow.querySelector('[data-el="status"]') as HTMLDivElement,
      hint: shadow.querySelector('[data-el="hint"]') as HTMLDivElement,
    };
  }

  update(snapshot: PlaybackSnapshot): void {
    this.ensureMounted();
    if (!this.els) return;

    this.els.bar.dataset.theme = snapshot.theme ?? "system";

    const currentNum = snapshot.activeIndex >= 0 ? snapshot.activeIndex + 1 : 0;
    this.els.progress.textContent = `${currentNum} / ${snapshot.totalSegments}`;

    const sourceLabel = SOURCE_BADGE_LABELS[snapshot.activeRewriteSource] ?? "Direct";
    this.els.source.textContent = sourceLabel;
    this.els.source.classList.toggle(
      "is-accent",
      snapshot.activeRewriteSource === "student_onnx" ||
        snapshot.activeRewriteSource === "rewriting",
    );
    this.els.source.title =
      snapshot.activeRewriteSource === "student_onnx" && snapshot.activeStudentBackend
        ? `Local Student ONNX · ${snapshot.activeStudentBackend}`
        : sourceLabel;

    this.els.modeBtn.textContent = snapshot.readingMode === "summary" ? "Summary" : "Detailed";

    if (snapshot.playbackState === "playing" || snapshot.playbackState === "loading") {
      this.els.playBtn.innerHTML = PAUSE_ICON_SVG;
      this.els.playBtn.title = "Pause";
      this.els.playBtn.setAttribute("aria-label", "Pause");
      this.els.playBtn.classList.add("is-accent-soft");
    } else if (snapshot.playbackState === "paused") {
      this.els.playBtn.innerHTML = PLAY_ICON_SVG;
      this.els.playBtn.title = "Resume";
      this.els.playBtn.setAttribute("aria-label", "Resume");
      this.els.playBtn.classList.add("is-accent-soft");
    } else {
      this.els.playBtn.innerHTML = PLAY_ICON_SVG;
      this.els.playBtn.title = "Play";
      this.els.playBtn.setAttribute("aria-label", "Play");
      this.els.playBtn.classList.remove("is-accent-soft");
    }

    const isRewriting = snapshot.activeRewriteSource === "rewriting";
    this.els.bar.classList.toggle("is-rewriting", isRewriting);
    this.els.skipBtn.classList.toggle("hidden", !(isRewriting && snapshot.rewriteSlow));
    if (isRewriting && snapshot.rewriteSlow && snapshot.rewriteHint) {
      this.els.hint.textContent = snapshot.rewriteHint;
      this.els.hint.classList.add("is-visible");
    } else {
      this.els.hint.textContent = "";
      this.els.hint.classList.remove("is-visible");
    }

    if (snapshot.errorMessage) {
      this.els.status.textContent = snapshot.errorMessage;
    } else if (isRewriting) {
      this.els.status.textContent = snapshot.activeSpokenText;
    } else if (snapshot.ttsState === "loading") {
      this.els.status.textContent = snapshot.ttsDetail;
    } else if (snapshot.playbackState === "loading") {
      this.els.status.textContent = snapshot.activeSpokenText
        ? `Loading… ${snapshot.activeSpokenText.slice(0, 100)}`
        : "Loading audio…";
    } else if (snapshot.activeSpokenText) {
      this.els.status.textContent = snapshot.activeSpokenText.slice(0, 120);
    } else {
      this.els.status.textContent = snapshot.studentDetail || snapshot.ttsDetail;
    }
    this.els.status.title = this.els.status.textContent ?? "";
  }

  destroy(): void {
    this.host?.remove();
    this.host = null;
    this.els = null;
  }
}
