# ReadLayout Aloud Privacy Policy

**Last updated:** 2026-12-28

Canonical public policy: https://readlayout.flexison.com/privacy/

ReadLayout Aloud is a Chrome extension that reads page content aloud. It is designed to run locally in your browser.

## What the extension handles

When you ask it to read, the extension processes website content on the current page: article text, tables, math, highlighted selections, Markdown, and PDFs. Chrome treats website content as user data even when it never leaves the device.

## What we do not collect

- No account, login, or personal profile.
- No analytics, telemetry, advertising, or crash reporter.
- No sale or sharing of page content with the developer.
- No webpage content is sent to a ReadLayout Aloud server.

## Network requests

The extension contacts public Hugging Face hosts only to download open model weight files:

- `https://huggingface.co`
- `https://*.huggingface.co`
- `https://*.hf.co`

Those downloads are model data, such as ONNX or GGUF weights. Executable JavaScript and WebAssembly runtimes are bundled inside the extension package. After the first download, weights are stored in the browser Cache Storage for later local use.

If you open a remote PDF in the built-in reader and grant site permission, Chrome may fetch that PDF directly into local memory. The file is not sent to a ReadLayout Aloud server.

## Local storage

- `chrome.storage.local` stores playback preferences such as voice, speed, and reading mode.
- Browser Cache Storage stores downloaded model files. You can clear them by removing the extension or clearing extension site data.

## Permissions

- `activeTab` and `scripting`: read the page only after you click the toolbar icon, use a shortcut, or choose a context-menu action.
- `offscreen`: run local speech and audio playback across tab switches.
- `storage`: save local settings.
- `unlimitedStorage`: prevent Chrome from evicting locally cached model weights (~750 MB) under disk pressure.
- `contextMenus`: offer read actions on right-click.
- Host permissions for Hugging Face: download model weight files.
- Optional host permissions: requested only when you ask the reader to load a cross-origin PDF.

## Third-party software and model licenses

- Qwen3.5-0.8B fine-tuned weights: Apache License 2.0.
- NeuTTS Mini 1 (`brevitech/neutts-mini-1-web`): NeuTTS Open License 1.1.
- Supertonic-3 (`Supertone/supertonic-3`): weights fetched from Hugging Face Hub under their upstream license.
- ONNX Runtime Web, Transformers.js, and PDF.js: MIT / Apache License 2.0.

## Contact

For privacy questions, open an issue at https://github.com/sor0ush/ReadLayoutAloud/issues.
