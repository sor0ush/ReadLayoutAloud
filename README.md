# ReadLayout Aloud

Free, private, layout-aware read-aloud Chrome extension for articles, HTML tables, math formulas, Markdown, and PDFs.

Everything runs locally in Chrome. ReadLayout Aloud pairs a fine-tuned local **Qwen3.5-0.8B** (`q4` ONNX) layout model with local neural voices — **NeuTTS Mini 1** (default, ~85 MB, 20 voices) and **Supertonic 3** (31 languages + auto) — so structured content is spoken naturally without uploading page text anywhere.

## Links

- **Website:** https://readlayout.flexison.com/
- **Guide, videos & system requirements:** https://readlayout.flexison.com/guide/
- **Privacy policy:** https://readlayout.flexison.com/privacy/
- **Support & bug reports:** https://github.com/sor0ush/ReadLayoutAloud/issues
- **Open layout model (Hugging Face):** https://huggingface.co/Sor0ush/domvox-qwen3.5-0.8b-onnx

## Install from GitHub Releases

Prebuilt extension ZIPs are published automatically whenever extension code changes on `main`.

1. Download the latest ZIP from [**GitHub Releases**](https://github.com/sor0ush/ReadLayoutAloud/releases/latest) and unzip it into a permanent folder.
2. Open `chrome://extensions` in Chrome.
3. Turn on **Developer mode** (top-right toggle).
4. Click **Load unpacked** and select the unzipped folder containing `manifest.json`.

## How to Use

- **First run:** Click the toolbar icon and choose **Download Voice & Layout AI (~750 MB)** (recommended) or **Voice Only (~85 MB)**. The voice engine unlocks first so you can click **Test Voice & Table Sample** while the layout model finishes downloading.
- **Read a page:** Click **Read Article** or press `Alt+Shift+R`. Press `Alt+Shift+P` to pause or resume.
- **Selection & context menu:** Highlight text or right-click for *Read article*, *Read selection*, *Read from here*, or *Read this element only*.
- **Controls:** Previous/next block, rewind `-5s`, **Detailed / Summary** reading mode, `0.5×–2×` pitch-preserved speed, **Auto (detect page)** language detection, Light / Dark / System appearance, and a floating mini-player across tabs.
- **Markdown & PDFs:** Click **Open Document Reader** in the popup footer to read local Markdown, TXT, HTML, or PDF files (powered locally by PDF.js).

## Build from Source

```bash
cd apps/extension
bun install
bun run typecheck
bun test
bun run build
```

Load `apps/extension/dist/` in Chrome via **Load unpacked**.

## Privacy & Roadmap

- **Privacy:** Page text, selections, Markdown, PDFs, and synthesized audio stay on your device. See [`apps/extension/PRIVACY.md`](apps/extension/PRIVACY.md) and https://readlayout.flexison.com/privacy/.
- **Roadmap:** See [`ROADMAP.md`](ROADMAP.md) for current and planned features.
