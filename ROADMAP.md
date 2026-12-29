# ReadLayout Aloud Roadmap

## Core Product Principle: Eyes-Free Layout Narration

The local Hugging Face layout-to-speech model (currently `Sor0ush/domvox-qwen3.5-0.8b-onnx`, `q4` ONNX, running locally in Chrome via WebGPU/WASM) is ReadLayout Aloud's **core differentiator**.

Although the extension works without it by falling back to deterministic structural extraction, ReadLayout Aloud is designed to use the local layout model so HTML tables, math equations, and structured blocks are spoken as natural, human-friendly prose when listening eyes-off.

**Privacy invariant:** Page text, selections, and audio stay on-device. Network requests only fetch open model weights from Hugging Face (or remote PDFs that the user explicitly grants permission to load).

---

## Done (`v0.1.0` Foundation)

- Chrome Manifest V3 extension running 100% locally in the browser:
  - Local TTS via `NeuTTS Mini 1` (default, 24 kHz WASM) and `Supertonic 3` (ONNX).
  - Local layout rewriting via `Qwen3.5-0.8B` `q4` ONNX (WebGPU with WASM fallback).
  - Extraction for live articles, highlighted selections, single elements, Markdown, and PDFs (native PDF redirect + built-in PDF.js reader).
  - Cross-tab offscreen playback, toolbar badge, `0.5×–2×` pitch-preserved speed, rewind `-5s`, and floating Shadow-DOM mini-player.
- Editorial Paper & Ink theme unified with `readlayout.flexison.com`:
  - Defaults to system appearance (`prefers-color-scheme`) with user override (`Match system` / `Light` / `Dark`) synced across the popup, floating mini-player, and Document Reader.
  - Progressive disclosure (`Voice & Model Settings` drawer), single-line status pill, SVG transport icons, flowing `64ch` Document Reader, and flat Editorial Teal brand mark.

---

## `v0.1` — Current Release

### 1. First-Run Onboarding (Inline in Popup, Offscreen-Backed Downloads)

Goal: let first-time users understand the local setup immediately, predownload assets cleanly, and hear audio on the very first session.

- Inline Editorial Paper & Ink setup card shown inside the popup until `onboardingCompleted` is saved in `chrome.storage.local` (no intrusive install tab takeover).
- Downloads run in the offscreen document (`OFFSCREEN_LOAD_TTS` alongside `OFFSCREEN_LOAD_STUDENT`) with live progress bars so downloads continue even if the user closes and reopens the popup.
- **Recommended primary path:** **`Download Voice & Layout AI (~750 MB)`** — installs `NeuTTS Mini 1` (~85 MB) and the `Qwen3.5-0.8B` `q4` layout rewriter (~667 MB), clearly explaining that the Layout AI model is what turns tables and math into natural eyes-free prose.
- **Secondary options:** **`Voice Only (~85 MB)`** (uses basic deterministic fallback for tables/math) or **`Skip for now`** (downloads on first read).
- **Instant verification:** 1-click **`Test Voice & Table Sample`** button once downloaded so users can immediately hear a sample table spoken naturally — even on a blank or restricted tab.

### 2. Model Preset Selector, Custom HF Models & Cache Management

Goal: make it effortless to ship and test upcoming checkpoints (such as GRPO-trained or multilingual models) and let advanced users bring compatible checkpoints.

- Curated Model Registry (`apps/extension/src/shared/models.ts`) inside `Voice & Model Settings`:
  - Preset `<select>` starting with `Qwen3.5-0.8B SFT (Recommended · ~667 MB)` and structured so upcoming **GRPO** and multilingual checkpoints drop in cleanly.
  - **`Custom Hugging Face model…`** option revealing the repo ID input and `Preload` button, clearly labeled as *Qwen3.5 ONNX `q4` compatible*.
- Per-model browser Cache Storage status (`Cached` vs approximate download size) plus a **`Clear cached models`** action so switching between checkpoints (e.g., SFT and GRPO) does not silently accumulate gigabytes.

### 3. Optional Local Auto Language Detection

Goal: pick the right spoken language automatically with zero downloads, zero latency, and zero new manifest permissions.

- Primary signal: Chrome's built-in local CLD3 detector (`chrome.i18n.detectLanguage()`), running offline across webpages, highlighted selections, Markdown, and PDFs.
- Fallback tie-breaker when `isReliable === false`: page metadata (`<html lang>`, `<meta http-equiv="content-language">`, `og:locale`).
- Adds **`Auto (detect page)`** to the Language selector, mapping detected languages to the active TTS engine's supported locales and matching `NeuTTS Mini 1` voice presets via `getDefaultVoiceForEngine()`.
- Automatically bypasses the English-only `v1` Layout AI rewriter on non-English pages (falling back to native-language local extraction) until multilingual layout checkpoints are available.

---

## `v0.2` — Planned

### 1. GRPO & Multilingual Layout AI Models

- Add GRPO-trained `Qwen3.5-0.8B` `q4` ONNX checkpoints to the curated Model Registry (targeting stronger `table_summary` quality and out-of-distribution table layouts).
- Add multilingual layout-to-speech checkpoints so non-English tables and equations receive natural spoken narration without falling back to deterministic extraction.

### 2. Offline System Voice Engine (`localService === true` Only)

- Add **`System Voice (Local OS)`** as an optional 3rd TTS engine alongside `NeuTTS Mini 1` and `Supertonic 3` for users who prefer their installed OS voices or need extra OS languages at 0 MB download cost.
- **Privacy guardrail:** strictly filter `speechSynthesis.getVoices()` to `voice.localService === true` (never cloud/network browser voices such as remote Google voices) so the *"page text stays on your device"* promise remains intact. Hide or mark unavailable on OS environments with zero local voices.
- Keep `NeuTTS Mini 1` as the default neural voice engine; implement System Voice as a separate utterance-based playback adapter so the PCM pause/resume and `-5s` rewind path in `player.ts` stays clean.

### 3. Additional Polish

- Optional locally bundled subsetted `.woff2` typography (~30 KB, zero CDN calls).
- Richer Document Reader rendering for extracted HTML tables and math blocks.
- Detailed Cache Storage usage breakdown per downloaded voice and layout model.
